import { z } from "zod";
import { logger } from "../lib/logger";
import { checkVendor } from "../lib/vendors";
import type { Extension } from "../service";

interface LinkFilterSettings {
  goal: string;
  threshold: number;
}

declare module "../service/request" {
  interface CrawlRequestFields {
    linkFilter?: LinkFilterSettings;
  }
}

declare module "../service/request-context" {
  interface RequestContext {
    linkFilter?: LinkFilterSettings;
  }
}

const ENDPOINT = "https://console.nace.ai/v1/systemone";
const DREX_CLIENT = "firecrawl-drex/0.1.0";
const BATCH_SIZE = 512;
const PAGE_TIMEOUT_MS = 5000;
const RETRYABLE = new Set([429, 503, 529]);
// HTTP-date includes IMF-fixdate and the two obsolete recipient formats.
const HTTP_DATE =
  /^(?:(?:[A-Za-z]{3}, (\d{2}) [A-Za-z]{3} \d{4}|[A-Za-z]+, (\d{2})-[A-Za-z]{3}-\d{2}) \d{2}:\d{2}:\d{2} GMT|[A-Za-z]{3} [A-Za-z]{3} ( \d|\d{2}) \d{2}:\d{2}:\d{2} \d{4})$/;
const answerSchema = z.object({
  type: z.literal("noul"),
  noul: z.number().finite().min(0).max(1),
});
const responseSchema = z.object({
  answers: z.record(z.string(), answerSchema),
});

type BatchResult =
  | { scores: Array<number> }
  | { reason: "http"; status: number }
  | { reason: "transport" | "timeout" | "invalid_response" };

function retryAfterDelay(value: string | null): number | undefined {
  if (value === null) {
    return undefined;
  }
  if (/^[0-9]+$/.test(value)) {
    return Number(value) * 1000;
  }
  const match = HTTP_DATE.exec(value);
  if (!match) {
    return undefined;
  }
  // asctime has no zone suffix but HTTP dates are always UTC.
  const date = new Date(value.endsWith("GMT") ? value : value + " GMT");
  // Date can normalize an out-of-range day, such as February 31.
  const dayOfMonth = Number(match[1] ?? match[2] ?? match[3]);
  return date.getUTCDate() === dayOfMonth
    ? Math.max(0, date.getTime() - Date.now())
    : undefined;
}

async function scoreBatch(
  fetcher: typeof fetch,
  apiKey: string,
  goal: string,
  urls: Array<string>,
  signal: AbortSignal,
  deadline: number,
): Promise<BatchResult> {
  const questions = Object.fromEntries(
    urls.map((url, index) => [
      `link_${index}`,
      {
        type: "noul",
        instructions: `Would following the candidate URL help reach the crawl goal, directly or through a likely navigation page? Candidate URL: ${url}`,
      },
    ]),
  );
  const request: RequestInit = {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      "x-nace-client": DREX_CLIENT,
      "user-agent": DREX_CLIENT,
    },
    body: JSON.stringify({ state: { goal }, questions }),
    redirect: "error",
    signal,
  };

  for (let retries = 0; ; retries++) {
    if (signal.aborted) {
      return { reason: "timeout" };
    }
    let response: Response;
    try {
      response = await fetcher(ENDPOINT, request);
    } catch {
      return { reason: signal.aborted ? "timeout" : "transport" };
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (retries === 2 || !RETRYABLE.has(response.status)) {
        return { reason: "http", status: response.status };
      }
      const retryAfter = retryAfterDelay(response.headers.get("retry-after"));
      if (
        retryAfter !== undefined &&
        retryAfter >= deadline - performance.now()
      ) {
        return { reason: "timeout" };
      }
      if (retryAfter === 0) {
        continue;
      }
      await new Promise<void>(resolve => {
        const done = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, retryAfter ?? 100 * (retries + 1));
        signal.addEventListener("abort", done, { once: true });
        if (signal.aborted) {
          done();
        }
      });
      continue;
    }

    try {
      const body: unknown = await response.json();
      if (signal.aborted) {
        return { reason: "timeout" };
      }
      const parsed = responseSchema.safeParse(body);
      if (!parsed.success) {
        return { reason: "invalid_response" };
      }
      const { answers } = parsed.data;
      const ids = Object.keys(questions);
      if (
        Object.keys(answers).length !== ids.length ||
        ids.some(id => !Object.hasOwn(answers, id))
      ) {
        return { reason: "invalid_response" };
      }
      return { scores: ids.map(id => answers[id].noul) };
    } catch {
      return { reason: signal.aborted ? "timeout" : "invalid_response" };
    }
  }
}

/** Register explicitly in createService when evaluating this extension locally. */
export function drexLinkFilter({
  apiKey,
  fetcher = fetch,
}: { apiKey?: string; fetcher?: typeof fetch } = {}): Extension {
  return {
    name: "drex-link-filter",
    request: {
      crawl: {
        linkFilter: z
          .strictObject({
            goal: z.string().min(1).max(2000),
            threshold: z.number().finite().min(0).max(1).default(0.1),
          })
          .optional(),
      },
    },
    hooks: {
      "request.accepted": ({ kind, body, ctx }) => {
        if (
          kind === "crawl" &&
          body.linkFilter &&
          !ctx.zeroDataRetention &&
          !ctx.lockdown &&
          !checkVendor(ctx, "nace").wouldDeny
        ) {
          ctx.linkFilter = { ...body.linkFilter };
        }
      },
      "crawl.links": async (links, { ctx, id }) => {
        const filter = ctx.linkFilter;
        if (
          !filter ||
          ctx.zeroDataRetention ||
          ctx.lockdown ||
          links.length === 0 ||
          !apiKey?.trim() ||
          checkVendor(ctx, "nace").wouldDeny
        ) {
          return links;
        }

        const controller = new AbortController();
        const deadline = performance.now() + PAGE_TIMEOUT_MS;
        const timeout = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
        const kept: Array<string> = [];
        try {
          for (let start = 0; start < links.length; start += BATCH_SIZE) {
            const batch = links.slice(start, start + BATCH_SIZE);
            const result = await scoreBatch(
              fetcher,
              apiKey,
              filter.goal,
              batch,
              controller.signal,
              deadline,
            );
            if ("reason" in result) {
              logger.warn(
                "Drex link filtering failed, keeping all candidates",
                {
                  module: "drex-link-filter",
                  crawlId: id,
                  batch: start / BATCH_SIZE + 1,
                  ...result,
                },
              );
              return links;
            }
            kept.push(
              ...batch.filter(
                (_, index) => result.scores[index] >= filter.threshold,
              ),
            );
          }
          return kept;
        } finally {
          clearTimeout(timeout);
        }
      },
    },
  };
}
