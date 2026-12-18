import { z } from "zod";
import { config } from "../../../../config";
import type { EngineScrapeResult } from "..";
import type { Meta } from "../..";
import { robustFetch } from "../../lib/fetch";
import { InsecureConnectionError } from "../utils/safeFetch";
import { getInnerJson } from "@mendable/firecrawl-rs";
import {
  isDirectMarkdownContentType,
  withMarkdownNegotiationHeaders,
} from "../../lib/markdownOptions";

export async function scrapeURLWithPlaywright(
  meta: Meta,
): Promise<EngineScrapeResult> {
  const microserviceUrl = config.PLAYWRIGHT_MICROSERVICE_URL;
  if (!microserviceUrl) {
    throw new Error("PLAYWRIGHT_MICROSERVICE_URL is not configured");
  }

  const waitAfterLoad =
    typeof meta.options.waitFor === "number" ? meta.options.waitFor : 0;
  const checkSelector =
    typeof meta.options.waitFor === "string" ? meta.options.waitFor : undefined;

  const response = await robustFetch({
    url: microserviceUrl,
    headers: {
      "Content-Type": "application/json",
    },
    body: {
      url: meta.rewrittenUrl ?? meta.url,
      wait_after_load: waitAfterLoad,
      check_selector: checkSelector,
      timeout: meta.abort.scrapeTimeout(),
      headers: withMarkdownNegotiationHeaders(
        meta.options.headers,
        meta.options.formats,
      ),
      skip_tls_verification: meta.options.skipTlsVerification,
    },
    method: "POST",
    logger: meta.logger.child("scrapeURLWithPlaywright/robustFetch"),
    schema: z.object({
      content: z.string(),
      pageStatusCode: z.number(),
      pageError: z.string().optional(),
      contentType: z.string().optional(),
      etag: z.string().optional(),
      // Optional: older playwright-service builds don't send it.
      url: z.string().optional(),
    }),
    mock: meta.mock,
    abort: meta.abort.asSignal(),
  });

  // The playwright-service refuses private/internal targets, but older
  // service builds answer the refusal as a successful page fetch: HTTP 200
  // with pageStatusCode 403 and pageError "Blocked insecure target URL ...".
  // A non-2xx status satisfies the engine success-factor check on its own,
  // so without this the refusal came back as a successful scrape
  // (success: true, metadata.statusCode 403). Fail the engine instead, the
  // same way the fetch engine fails it by throwing InsecureConnectionError,
  // so the scrape fails the same for every engine. Genuine target 403s are
  // unaffected: those come back with pageError "Forbidden".
  if (response.pageError?.startsWith("Blocked insecure target URL")) {
    throw new InsecureConnectionError();
  }

  const isDirectMarkdown = isDirectMarkdownContentType(response.contentType);
  if (response.contentType?.includes("application/json")) {
    response.content = await getInnerJson(response.content);
  } else if (
    isDirectMarkdown &&
    looksLikeChromiumPreWrapper(response.content)
  ) {
    response.content = await getInnerJson(response.content);
  }

  return {
    // The landed URL reported by the service. Redirect threat and blocklist
    // re-checks compare it against the requested URL. Falls back to the
    // requested URL for older services or a non-http(s) value (about:blank).
    url: landedHttpUrl(response.url) ?? meta.rewrittenUrl ?? meta.url,
    html: response.content,
    markdown: isDirectMarkdown ? response.content : undefined,
    statusCode: response.pageStatusCode,
    error: response.pageError,
    contentType: response.contentType,
    etag: response.etag?.trim() || undefined,

    proxyUsed: "basic",
  };
}

function looksLikeChromiumPreWrapper(content: string): boolean {
  const trimmed = content.trim();
  const head = trimmed.slice(0, 512).toLowerCase();
  const tail = trimmed.slice(-256).toLowerCase();
  return (
    head.startsWith("<html") &&
    head.includes('<meta name="color-scheme" content="light dark">') &&
    head.includes("<body") &&
    head.includes("<pre") &&
    tail.includes("</pre>") &&
    tail.endsWith("</html>")
  );
}

function landedHttpUrl(url: string | undefined): string | undefined {
  if (!url) {
    return undefined;
  }
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? url : undefined;
  } catch {
    return undefined;
  }
}

export function playwrightMaxReasonableTime(meta: Meta): number {
  const waitMs =
    typeof meta.options.waitFor === "string"
      ? 10_000
      : (meta.options.waitFor ?? 0);
  return waitMs + 30_000;
}
