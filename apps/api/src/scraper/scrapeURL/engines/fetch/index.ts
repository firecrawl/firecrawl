import { fetch as undiciFetch } from "undici";
import { z } from "zod";
import type { EngineScrapeResult } from "..";
import type { Meta } from "../..";
import { SSLError, UnsupportedFileError } from "../../error";
import { TLS_CERT_ERROR_CODES } from "../utils/safeFetch";
import {
  BINARY_SNIFF_BYTES,
  specialtyScrapeCheck,
} from "../utils/specialtyHandler";
import { fileSizeLimitReason } from "../utils/downloadFile";
import { PDF_DOWNLOAD_MAX_FILE_SIZE } from "../pdf/types";
import { hasFormatOfType } from "../../../../lib/format-utils";
import {
  isDirectMarkdownContentType,
  isRawBase64Only,
  withMarkdownNegotiationHeaders,
} from "../../lib/markdownOptions";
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
  bodyBase64: z.string().optional(),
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
const HEADER_CHARSET_RE = /(?:^|[;\s])charset\s*=\s*["']?([^;"'\s]+)/i;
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

function isAsciiAlpha(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isAsciiWhitespace(code: number): boolean {
  return (
    code === 0x20 ||
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0c ||
    code === 0x0d
  );
}

function isTagNameTerminator(code: number): boolean {
  return (
    isAsciiWhitespace(code) ||
    code === 0x2f /* / */ ||
    code === 0x3e /* > */ ||
    code === 0x3c /* < */
  );
}

function extractCharsetFromMetaAttrs(attrs: string): string | undefined {
  let httpEquiv: string | undefined;
  let content: string | undefined;

  for (const attrMatch of attrs.matchAll(HTML_ATTR_RE)) {
    const name = attrMatch[1].toLowerCase();
    const value = (attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? "").trim();

    if (name === "charset" && value) {
      return normalizeMetaCharset(value);
    }
    if (name === "http-equiv" && httpEquiv === undefined) {
      httpEquiv = value;
    } else if (name === "content" && content === undefined) {
      content = value;
    }
  }

  if (httpEquiv?.toLowerCase() === "content-type" && content) {
    const contentCharset = (content.match(HEADER_CHARSET_RE) ?? [])[1]?.trim();
    if (contentCharset) {
      return normalizeMetaCharset(contentCharset);
    }
  }

  return undefined;
}

function extractMetaCharset(buf: Buffer): string | undefined {
  const prescan = buf
    .subarray(0, META_CHARSET_PRESCAN_BYTES)
    .toString("latin1");
  const len = prescan.length;
  let i = 0;

  while (i < len) {
    const lt = prescan.indexOf("<", i);
    if (lt === -1) {
      break;
    }

    if (prescan.startsWith("<!--", lt)) {
      const commentEnd = prescan.indexOf("-->", lt + 2);
      if (commentEnd === -1) {
        break;
      }
      i = commentEnd + 3;
      continue;
    }

    const next = prescan.charCodeAt(lt + 1);
    if (
      next === 0x2f /* / */ ||
      next === 0x21 /* ! */ ||
      next === 0x3f /* ? */
    ) {
      const gt = prescan.indexOf(">", lt + 2);
      if (gt === -1) {
        break;
      }
      i = gt + 1;
      continue;
    }

    if (!isAsciiAlpha(next)) {
      i = lt + 1;
      continue;
    }

    let nameEnd = lt + 2;
    while (nameEnd < len && !isTagNameTerminator(prescan.charCodeAt(nameEnd))) {
      nameEnd += 1;
    }
    const tagName = prescan.slice(lt + 1, nameEnd).toLowerCase();

    let pos = nameEnd;
    let closed = false;
    let abortedAtLt = false;
    let inQuote = 0;
    let expectAttrValue = false;

    while (pos < len) {
      const ch = prescan.charCodeAt(pos);
      if (inQuote !== 0) {
        if (ch === inQuote) {
          inQuote = 0;
        }
      } else if (
        expectAttrValue &&
        (ch === 0x22 /* " */ || ch === 0x27) /* ' */
      ) {
        inQuote = ch;
        expectAttrValue = false;
      } else if (ch === 0x3e /* > */) {
        closed = true;
        break;
      } else if (ch === 0x3c /* < */) {
        abortedAtLt = true;
        break;
      } else if (ch === 0x3d /* = */) {
        expectAttrValue = true;
      } else if (!isAsciiWhitespace(ch)) {
        expectAttrValue = false;
      }
      pos += 1;
    }

    if (abortedAtLt) {
      i = pos;
      continue;
    }
    if (!closed) {
      break;
    }

    if (tagName === "meta") {
      const rawAttrs = prescan.slice(nameEnd, pos).trimEnd();
      const attrs = rawAttrs.endsWith("/") ? rawAttrs.slice(0, -1) : rawAttrs;
      const charset = extractCharsetFromMetaAttrs(attrs);
      if (charset) {
        return charset;
      }
    }

    i = pos + 1;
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

  const wantsRawBase64 =
    hasFormatOfType(meta.options.formats, "rawBase64") !== undefined;
  const rawBase64Only = isRawBase64Only(meta.options.formats);

  let response: FetchResponseData;
  let rawBuffer: Buffer | undefined;
  let checkedFileType = rawBase64Only;

  if (meta.fetchPrefetch !== undefined && meta.fetchPrefetch !== null) {
    rawBuffer = meta.fetchPrefetch.bodyBuffer;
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
    if (wantsRawBase64) {
      rawBuffer =
        response.bodyBase64 !== undefined
          ? Buffer.from(response.bodyBase64, "base64")
          : Buffer.from(response.body, "utf8");
    }
  } else {
    try {
      const requestHeaders = withMarkdownNegotiationHeaders(
        meta.options.headers,
        meta.options.formats,
      );
      const x = await undiciFetch(meta.rewrittenUrl ?? meta.url, {
        dispatcher: getSecureDispatcher(meta.options.skipTlsVerification),
        redirect: "follow",
        headers: requestHeaders,
        signal: meta.abort.asSignal(),
      });

      const declaredLengthHeader = x.headers.get("content-length");
      const contentEncoding = x.headers
        .get("content-encoding")
        ?.trim()
        .toLowerCase();
      if (
        wantsRawBase64 &&
        declaredLengthHeader &&
        (!contentEncoding || contentEncoding === "identity")
      ) {
        const declaredLength = Number(declaredLengthHeader);
        if (
          Number.isFinite(declaredLength) &&
          declaredLength > PDF_DOWNLOAD_MAX_FILE_SIZE
        ) {
          await x.body?.cancel().catch(() => {});
          throw new UnsupportedFileError(
            fileSizeLimitReason(PDF_DOWNLOAD_MAX_FILE_SIZE),
          );
        }
      }

      const buf = await readResponseBuffer(
        x,
        wantsRawBase64 ? PDF_DOWNLOAD_MAX_FILE_SIZE : Infinity,
        async head => {
          if (checkedFileType) {
            return;
          }
          checkedFileType = true;
          const responseHeaders = Object.fromEntries(x.headers);
          await specialtyScrapeCheck(
            meta.logger.child({
              method: "scrapeURLWithFetch/specialtyScrapeCheck",
            }),
            responseHeaders,
            {
              url: x.url,
              content: head.toString("latin1"),
              pageStatusCode: x.status,
              responseHeaders,
            },
          );
        },
      );
      rawBuffer = buf;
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
        bodyBase64: wantsRawBase64 ? buf.toString("base64") : undefined,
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

  if (
    wantsRawBase64 &&
    rawBuffer !== undefined &&
    rawBuffer.length > PDF_DOWNLOAD_MAX_FILE_SIZE
  ) {
    throw new UnsupportedFileError(
      fileSizeLimitReason(PDF_DOWNLOAD_MAX_FILE_SIZE),
    );
  }

  if (!checkedFileType) {
    await specialtyScrapeCheck(
      meta.logger.child({ method: "scrapeURLWithFetch/specialtyScrapeCheck" }),
      Object.fromEntries(response.headers),
    );
  }

  const contentType =
    (
      response.headers.find(x => x[0].toLowerCase() === "content-type") ?? []
    )[1] ?? undefined;

  const rawEtag = (
    response.headers.find(x => x[0].toLowerCase() === "etag") ?? []
  )[1]?.trim();

  return {
    url: response.url,
    html: rawBase64Only ? "" : response.body,
    rawBase64:
      wantsRawBase64 && rawBuffer !== undefined
        ? rawBuffer.toString("base64")
        : undefined,
    markdown:
      !rawBase64Only && isDirectMarkdownContentType(contentType)
        ? response.body
        : undefined,
    statusCode: response.status,
    contentType,
    etag: rawEtag || undefined,

    proxyUsed: "basic",
  };
}

export function fetchMaxReasonableTime(meta: Meta): number {
  return 15_000;
}

/**
 * Reads a response body up to `maxBytes`. `checkHead` gets the leading bytes
 * before the rest is downloaded, and throws to refuse the response.
 */
async function readResponseBuffer(
  response: Awaited<ReturnType<typeof undiciFetch>>,
  maxBytes: number,
  checkHead: (head: Buffer) => Promise<void>,
): Promise<Buffer> {
  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > maxBytes) {
      throw new UnsupportedFileError(fileSizeLimitReason(maxBytes));
    }
    await checkHead(buf.subarray(0, BINARY_SNIFF_BYTES));
    return buf;
  }

  const reader = response.body.getReader();
  const chunks: Array<Uint8Array> = [];
  let totalBytes = 0;
  let headChecked = false;
  try {
    for (;;) {
      const step: { done: boolean; value?: unknown } = await reader.read();
      if (!step.done && step.value instanceof Uint8Array) {
        totalBytes += step.value.byteLength;
        if (totalBytes > maxBytes) {
          throw new UnsupportedFileError(fileSizeLimitReason(maxBytes));
        }
        chunks.push(step.value);
      }
      if (!headChecked && (step.done || totalBytes >= BINARY_SNIFF_BYTES)) {
        headChecked = true;
        await checkHead(
          Buffer.concat(chunks, Math.min(totalBytes, BINARY_SNIFF_BYTES)),
        );
      }
      if (step.done) {
        break;
      }
    }
  } catch (error: unknown) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, totalBytes);
}
