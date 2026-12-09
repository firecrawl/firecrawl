import { fetch as undiciFetch } from "undici";
import { z } from "zod";
import type { EngineScrapeResult } from "..";
import type { Meta } from "../..";
import { SSLError } from "../../error";
import { TLS_CERT_ERROR_CODES } from "../utils/safeFetch";
import { specialtyScrapeCheck } from "../utils/specialtyHandler";
import {
  getSecureDispatcher,
  InsecureConnectionError,
} from "../utils/safeFetch";
import type { MockState } from "../../lib/mock";
import { saveMock } from "../../lib/mock";
import { TextDecoder } from "node:util";

interface DecodedHtmlResult {
  text: string;
  charset?: string;
  charsetSource?: "header" | "meta";
  decodeError?: unknown;
}

const fetchResponseDataSchema = z.object({
  url: z.string(),
  body: z.string(),
  status: z.number(),
  headers: z.array(z.tuple([z.string(), z.string()])),
});

type FetchResponseData = z.infer<typeof fetchResponseDataSchema>;

function makeRequestTypeId(
  request: MockState["requests"][number]["options"],
): string {
  return request.url + ";" + request.method;
}

const errorWithCodeSchema = z.object({ code: z.string() });

function getErrorCode(value: unknown): string | undefined {
  const parsed = errorWithCodeSchema.safeParse(value);
  return parsed.success ? parsed.data.code : undefined;
}

export const META_CHARSET_PRESCAN_BYTES = 1024;
const HEADER_CHARSET_RE = /charset\s*=\s*["']?([^;"'\s]+)/i;
const META_TAG_RE = /<meta\b((?:"[^"]*"|'[^']*'|[^<>'"])*)>/gi;
const HTML_ATTR_RE =
  /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const UTF16_META_CHARSET_LABELS = new Set([
  "utf-16",
  "utf-16le",
  "utf-16be",
  "ucs-2",
  "unicode",
  "csunicode",
  "iso-10646-ucs-2",
  "unicodefffe",
  "unicodefeff",
]);

function normalizeMetaCharset(charset: string): string {
  return UTF16_META_CHARSET_LABELS.has(charset.toLowerCase())
    ? "utf8"
    : charset;
}

function extractMetaCharset(buf: Buffer): string | undefined {
  const prescan = buf
    .subarray(0, META_CHARSET_PRESCAN_BYTES)
    .toString("latin1");

  for (const tagMatch of prescan.matchAll(META_TAG_RE)) {
    const rawAttrs = tagMatch[1].trimEnd();
    const attrs = rawAttrs.endsWith("/") ? rawAttrs.slice(0, -1) : rawAttrs;

    let httpEquiv: string | undefined;
    let content: string | undefined;

    for (const attrMatch of attrs.matchAll(HTML_ATTR_RE)) {
      const name = attrMatch[1].toLowerCase();
      const value = (attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? "").trim();

      if (name === "charset" && value) {
        return normalizeMetaCharset(value);
      }
      if (name === "http-equiv") {
        httpEquiv = value;
      } else if (name === "content") {
        content = value;
      }
    }

    if (httpEquiv?.toLowerCase() === "content-type" && content) {
      const contentCharset = (
        content.match(HEADER_CHARSET_RE) ?? []
      )[1]?.trim();
      if (contentCharset) {
        return normalizeMetaCharset(contentCharset);
      }
    }
  }

  return undefined;
}

export function decodeHtmlBuffer(
  buf: Buffer,
  contentType?: string,
): DecodedHtmlResult {
  const headerCharsetRaw = (contentType?.match(HEADER_CHARSET_RE) ?? [])[1];
  const headerCharset = headerCharsetRaw?.trim();

  if (headerCharset) {
    try {
      return {
        text: new TextDecoder(headerCharset).decode(buf),
        charset: headerCharset,
        charsetSource: "header",
      };
    } catch (headerDecodeError: unknown) {
      // If header charset is invalid/unsupported, fall back to meta charset.
      const metaCharset = extractMetaCharset(buf);
      if (
        metaCharset &&
        metaCharset.toLowerCase() !== headerCharset.toLowerCase()
      ) {
        try {
          return {
            text: new TextDecoder(metaCharset).decode(buf),
            charset: metaCharset,
            charsetSource: "meta",
          };
        } catch {
          // Keep original header decode error for logging and utf8 fallback.
        }
      }
      return {
        text: buf.toString("utf8"),
        charset: headerCharset,
        charsetSource: "header",
        decodeError: headerDecodeError,
      };
    }
  }

  const metaCharset = extractMetaCharset(buf);
  if (metaCharset) {
    try {
      return {
        text: new TextDecoder(metaCharset).decode(buf),
        charset: metaCharset,
        charsetSource: "meta",
      };
    } catch (decodeError: unknown) {
      return {
        text: buf.toString("utf8"),
        charset: metaCharset,
        charsetSource: "meta",
        decodeError,
      };
    }
  }

  return { text: buf.toString("utf8") };
}

export async function scrapeURLWithFetch(
  meta: Meta,
): Promise<EngineScrapeResult> {
  const mockOptions = {
    url: meta.rewrittenUrl ?? meta.url,

    // irrelevant
    method: "GET",
    ignoreResponse: false,
    ignoreFailure: false,
    tryCount: 1,
  };

  let response: FetchResponseData;

  if (meta.fetchPrefetch !== undefined && meta.fetchPrefetch !== null) {
    const { text, charset, charsetSource, decodeError } = decodeHtmlBuffer(
      meta.fetchPrefetch.bodyBuffer,
      meta.fetchPrefetch.contentType,
    );
    if (decodeError) {
      meta.logger.warn(
        "Failed to re-parse uploaded HTML with detected charset",
        {
          charset,
          charsetSource,
          error: decodeError,
        },
      );
    } else if (charset) {
      meta.logger.debug("Decoded uploaded HTML using detected charset", {
        charset,
        charsetSource,
      });
    }

    response = {
      url: meta.fetchPrefetch.url ?? meta.rewrittenUrl ?? meta.url,
      body: text,
      status: meta.fetchPrefetch.status,
      headers: meta.fetchPrefetch.contentType
        ? [["content-type", meta.fetchPrefetch.contentType]]
        : [],
    };
  } else if (meta.mock !== null) {
    const thisId = makeRequestTypeId(mockOptions);
    const matchingMocks = meta.mock.requests
      .filter(x => makeRequestTypeId(x.options) === thisId)
      .sort((a, b) => a.time - b.time);
    const nextI = meta.mock.tracker[thisId] ?? 0;
    meta.mock.tracker[thisId] = nextI + 1;

    if (!matchingMocks[nextI]) {
      throw new Error("Failed to mock request -- no mock targets found.");
    }

    response = fetchResponseDataSchema.parse({
      ...matchingMocks[nextI].result,
      url: matchingMocks[nextI].result.url ?? meta.rewrittenUrl ?? meta.url,
    });
  } else {
    try {
      const x = await undiciFetch(meta.rewrittenUrl ?? meta.url, {
        dispatcher: getSecureDispatcher(meta.options.skipTlsVerification),
        redirect: "follow",
        headers: meta.options.headers,
        signal: meta.abort.asSignal(),
      });

      const buf = Buffer.from(await x.arrayBuffer());
      const contentType = x.headers.get("content-type") ?? undefined;
      const { text, charset, charsetSource, decodeError } = decodeHtmlBuffer(
        buf,
        contentType,
      );
      if (decodeError) {
        meta.logger.warn(
          "Failed to re-parse fetched HTML with detected charset",
          {
            charset,
            charsetSource,
            error: decodeError,
          },
        );
      } else if (charset) {
        meta.logger.debug("Decoded fetched HTML using detected charset", {
          charset,
          charsetSource,
        });
      }

      response = {
        url: x.url,
        body: text,
        status: x.status,
        headers: [...x.headers],
      };

      if (meta.mock === null) {
        await saveMock(mockOptions, response);
      }
    } catch (error: unknown) {
      const causeCode =
        error instanceof Error ? getErrorCode(error.cause) : undefined;
      if (
        error instanceof TypeError &&
        error.cause instanceof InsecureConnectionError
      ) {
        throw error.cause;
      } else if (
        error instanceof Error &&
        error.message === "fetch failed" &&
        causeCode !== undefined &&
        TLS_CERT_ERROR_CODES.has(causeCode)
      ) {
        throw new SSLError(meta.options.skipTlsVerification);
      } else {
        throw error;
      }
    }
  }

  await specialtyScrapeCheck(
    meta.logger.child({ method: "scrapeURLWithFetch/specialtyScrapeCheck" }),
    Object.fromEntries(response.headers),
  );

  return {
    url: response.url,
    html: response.body,
    statusCode: response.status,
    contentType:
      (
        response.headers.find(x => x[0].toLowerCase() === "content-type") ?? []
      )[1] ?? undefined,

    proxyUsed: "basic",
  };
}

export function fetchMaxReasonableTime(meta: Meta): number {
  return 15_000;
}
