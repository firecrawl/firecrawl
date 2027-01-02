import { fetch as undiciFetch } from "undici";
import type { Response as UndiciResponse } from "undici";
import { z } from "zod";
import type { EngineScrapeResult } from "..";
import type { Meta } from "../..";
import { SSLError, UnsupportedFileError } from "../../error";
import {
  getSecureDispatcher,
  InsecureConnectionError,
  TLS_CERT_ERROR_CODES,
} from "../utils/safeFetch";
import { specialtyScrapeCheck } from "../utils/specialtyHandler";
import { fileSizeLimitReason } from "../utils/downloadFile";
import { MAX_GUNZIPPED_FILE_SIZE } from "../utils/gunzip";
import { hasFormatOfType } from "../../../../lib/format-utils";
import {
  isDirectMarkdownContentType,
  isRawBase64Only,
  withMarkdownNegotiationHeaders,
} from "../../lib/markdownOptions";
import type { MockState } from "../../lib/mock";
import { saveMock } from "../../lib/mock";
import { TextDecoder } from "node:util";

export const FETCH_MAX_RESPONSE_BYTES = MAX_GUNZIPPED_FILE_SIZE;
const FETCH_SNIFF_PREFIX_BYTES = 512;

interface StreamReadStep {
  done: boolean;
  value?: unknown;
}

function hasDeclaredOversizedIdentityBody(
  headers: UndiciResponse["headers"],
  maxBytes: number,
): boolean {
  const contentEncoding = headers.get("content-encoding")?.trim().toLowerCase();
  if (contentEncoding && contentEncoding !== "identity") {
    return false;
  }
  const contentLengthHeader = headers.get("content-length");
  if (contentLengthHeader === null) {
    return false;
  }
  const declared = Number(contentLengthHeader);
  return Number.isFinite(declared) && declared > maxBytes;
}

async function readFetchResponseBounded(
  x: UndiciResponse,
  meta: Meta,
  maxBytes: number = FETCH_MAX_RESPONSE_BYTES,
  options?: { skipSpecialtyCheck?: boolean },
): Promise<{ buf: Buffer; headers: Array<[string, string]> }> {
  const headers: Array<[string, string]> = [...x.headers];
  const headersRecord = Object.fromEntries(headers);
  const skipSpecialtyCheck = options?.skipSpecialtyCheck ?? false;

  if (
    skipSpecialtyCheck &&
    hasDeclaredOversizedIdentityBody(x.headers, maxBytes)
  ) {
    await x.body?.cancel().catch(() => {});
    throw new UnsupportedFileError(fileSizeLimitReason(maxBytes));
  }

  if (x.body === null) {
    if (!skipSpecialtyCheck && x.status !== 204) {
      await specialtyScrapeCheck(
        meta.logger.child({
          method: "scrapeURLWithFetch/specialtyScrapeCheck",
        }),
        headersRecord,
        {
          url: x.url,
          content: "",
          pageStatusCode: x.status,
          responseHeaders: headersRecord,
        },
        meta.abort.asSignal(),
      );
    }
    return { buf: Buffer.alloc(0), headers };
  }

  const reader = x.body.getReader();
  const chunks: Array<Uint8Array> = [];
  let bytesRead = 0;
  let streamDone = false;

  try {
    if (!skipSpecialtyCheck) {
      // Read only enough leading bytes to sniff magic signatures before buffering
      // the full response, so binary downloads (installers, archives, PDFs, Office
      // files) are rejected or handed off without loading hundreds of MB into RAM.
      while (bytesRead < FETCH_SNIFF_PREFIX_BYTES) {
        const next: StreamReadStep = await reader.read();
        if (next.done) {
          streamDone = true;
          break;
        }
        const value = next.value;
        if (value instanceof Uint8Array && value.byteLength > 0) {
          bytesRead += value.byteLength;
          if (bytesRead > maxBytes) {
            throw new UnsupportedFileError(fileSizeLimitReason(maxBytes));
          }
          chunks.push(value);
        }
      }

      const isEmptyNoContent =
        x.status === 204 && streamDone && bytesRead === 0;
      if (!isEmptyNoContent) {
        const prefixLen = Math.min(bytesRead, FETCH_SNIFF_PREFIX_BYTES);
        const prefixSlice =
          prefixLen === 0
            ? Buffer.alloc(0)
            : chunks.length === 1
              ? Buffer.from(chunks[0].buffer, chunks[0].byteOffset, prefixLen)
              : Buffer.concat(chunks, prefixLen);

        await specialtyScrapeCheck(
          meta.logger.child({
            method: "scrapeURLWithFetch/specialtyScrapeCheck",
          }),
          headersRecord,
          {
            url: x.url,
            content: prefixSlice.toString("latin1"),
            pageStatusCode: x.status,
            responseHeaders: headersRecord,
          },
          meta.abort.asSignal(),
        );
      }
    }

    if (hasDeclaredOversizedIdentityBody(x.headers, maxBytes)) {
      throw new UnsupportedFileError(fileSizeLimitReason(maxBytes));
    }

    while (!streamDone) {
      const next: StreamReadStep = await reader.read();
      if (next.done) {
        streamDone = true;
        break;
      }
      const value = next.value;
      if (value instanceof Uint8Array && value.byteLength > 0) {
        bytesRead += value.byteLength;
        if (bytesRead > maxBytes) {
          throw new UnsupportedFileError(fileSizeLimitReason(maxBytes));
        }
        chunks.push(value);
      }
    }

    return { buf: Buffer.concat(chunks, bytesRead), headers };
  } catch (error: unknown) {
    if (!streamDone) {
      await reader.cancel().catch(() => {});
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
}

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
  let checkedSpecialty = rawBase64Only;
  let sniffContent = "";

  if (meta.fetchPrefetch !== undefined && meta.fetchPrefetch !== null) {
    if (meta.fetchPrefetch.bodyBuffer.byteLength > FETCH_MAX_RESPONSE_BYTES) {
      throw new UnsupportedFileError(
        fileSizeLimitReason(FETCH_MAX_RESPONSE_BYTES),
      );
    }
    rawBuffer = meta.fetchPrefetch.bodyBuffer;
    sniffContent = meta.fetchPrefetch.bodyBuffer
      .subarray(0, FETCH_SNIFF_PREFIX_BYTES)
      .toString("latin1");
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
    const decodedMockBase64 =
      response.bodyBase64 !== undefined
        ? Buffer.from(response.bodyBase64, "base64")
        : undefined;
    if (wantsRawBase64) {
      rawBuffer = decodedMockBase64 ?? Buffer.from(response.body, "utf8");
    }
    const mockSizeBytes =
      decodedMockBase64 !== undefined
        ? decodedMockBase64.byteLength
        : rawBuffer !== undefined
          ? rawBuffer.byteLength
          : Buffer.byteLength(response.body, "utf8");
    if (mockSizeBytes > FETCH_MAX_RESPONSE_BYTES) {
      throw new UnsupportedFileError(
        fileSizeLimitReason(FETCH_MAX_RESPONSE_BYTES),
      );
    }
    sniffContent =
      decodedMockBase64 !== undefined
        ? decodedMockBase64
            .subarray(0, FETCH_SNIFF_PREFIX_BYTES)
            .toString("latin1")
        : response.body.slice(0, FETCH_SNIFF_PREFIX_BYTES);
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

      const { buf, headers } = await readFetchResponseBounded(
        x,
        meta,
        FETCH_MAX_RESPONSE_BYTES,
        { skipSpecialtyCheck: rawBase64Only },
      );
      checkedSpecialty = true;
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
        headers,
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

  const isEmptyNoContent =
    response.status === 204 &&
    sniffContent.length === 0 &&
    (rawBuffer === undefined || rawBuffer.byteLength === 0);
  if (!checkedSpecialty && !isEmptyNoContent) {
    const headersRecord = Object.fromEntries(response.headers);
    await specialtyScrapeCheck(
      meta.logger.child({ method: "scrapeURLWithFetch/specialtyScrapeCheck" }),
      headersRecord,
      {
        url: response.url,
        content: sniffContent,
        pageStatusCode: response.status,
        responseHeaders: headersRecord,
      },
      meta.abort.asSignal(),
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
