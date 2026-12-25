/* Optional goal-directed link filtering for crawls. */
import { setTimeout } from "node:timers/promises";
import { z } from "zod";
import { logger } from "../lib/logger";
import { contextAllowedVendors, contextUsOnly } from "../lib/request-context";
import { defineEnv } from "../service/env";
import type { Extension } from "../service";

export const VERSION = "0.1.0";
export const CLIENT = `firecrawl-drex/${VERSION}`;
const VENDOR = "nace";
const MAX_QUESTIONS = 512;
const DEFAULT_THRESHOLD = 0.1;
const RETRIES = 2;
const RETRY_DELAY_MS = 500;
const RETRYABLE = new Set([429, 503, 529]);

declare module "../service/request" {
  interface CrawlRequestFields {
    linkFilter?: { goal: string; threshold?: number };
  }
}

declare module "../service/request-context" {
  interface RequestContext {
    linkFilter?: { goal: string; threshold: number; site: string };
  }
}

export interface DrexLinkFilterOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

const drexResponseSchema = z.object({
  answers: z.record(z.string(), z.object({ noul: z.number() })),
});

export function drexLinkFilter(options: DrexLinkFilterOptions): Extension {
  const endpoint = `${options.baseUrl ?? "https://console.nace.ai"}/v1/systemone`;
  const doFetch = options.fetch ?? fetch;

  async function scores(
    goal: string,
    site: string,
    links: Array<string>,
  ): Promise<Array<number>> {
    const questions = Object.fromEntries(
      links.map((url, i) => [
        `l${i}`,
        {
          type: "noul",
          instructions: `Link: ${url}\nShould the crawler follow this link to reach the crawl goal?`,
          criteria: {
            true: "The page at this URL could contain what the crawl goal asks for, or is a section, listing or navigation page that likely links to it.",
            false: "The page is unrelated to the crawl goal.",
          },
        },
      ]),
    );
    const init: RequestInit = {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
        "X-Nace-Client": CLIENT,
        "User-Agent": CLIENT,
      },
      body: JSON.stringify({
        model: options.model ?? "drex-latest",
        state: { crawl_goal: goal, website: site },
        questions,
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
    };

    let response = await doFetch(endpoint, init);
    for (
      let retry = 1;
      retry <= RETRIES && RETRYABLE.has(response.status);
      retry++
    ) {
      await setTimeout(RETRY_DELAY_MS * retry);
      response = await doFetch(endpoint, init);
    }
    if (!response.ok) {
      throw new Error(`Drex returned ${response.status}`);
    }

    const { answers } = drexResponseSchema.parse(await response.json());
    return links.map((_, i) => {
      const answer = answers[`l${i}`];
      if (!answer) {
        throw new Error("Drex response is missing an answer");
      }
      return answer.noul;
    });
  }

  return {
    name: "drex-link-filter",
    request: {
      crawl: {
        linkFilter: z
          .strictObject({
            goal: z.string().trim().min(1).max(2000),
            threshold: z.number().min(0).max(1).optional(),
          })
          .optional(),
      },
    },
    hooks: {
      "request.accepted": event => {
        if (event.kind !== "crawl" || !event.body.linkFilter) {
          return;
        }
        event.ctx.linkFilter = {
          goal: event.body.linkFilter.goal,
          threshold: event.body.linkFilter.threshold ?? DEFAULT_THRESHOLD,
          site: event.body.url,
        };
      },
      "crawl.links": async (links, info) => {
        const filter = info.ctx.linkFilter;
        if (!filter) {
          return links;
        }
        const allowed = contextAllowedVendors(info.ctx);
        if ((allowed && !allowed.includes(VENDOR)) || contextUsOnly(info.ctx)) {
          return links;
        }

        const kept: Array<string> = [];
        for (let start = 0; start < links.length; start += MAX_QUESTIONS) {
          const batch = links.slice(start, start + MAX_QUESTIONS);
          let probabilities: Array<number>;
          try {
            probabilities = await scores(filter.goal, filter.site, batch);
          } catch (error) {
            logger.warn("Drex link filter failed, keeping every link", {
              module: "drex-link-filter",
              crawlId: info.id,
              error: error instanceof Error ? error.message : String(error),
            });
            return links;
          }
          batch.forEach((url, index) => {
            if (probabilities[index] >= filter.threshold) {
              kept.push(url);
            }
          });
        }
        return kept;
      },
    },
  };
}

const env = defineEnv(
  "drex-link-filter",
  z.object({ NACE_API_KEY: z.string().trim().min(1).optional() }),
);

export function drexLinkFilterFromEnv(): Extension | undefined {
  return env.NACE_API_KEY
    ? drexLinkFilter({ apiKey: env.NACE_API_KEY })
    : undefined;
}
