import type { Meta } from "../..";
import type { EngineScrapeResult } from "..";
import type { Response as UndiciResponse } from "undici";
import {
  fetchFileGuardingProxyFailure,
  fetchFileToBuffer,
  fileSizeLimitReason,
} from "../utils/downloadFile";
import { convertDocumentToMarkdown } from "@mendable/firecrawl-rs";
import { safeMarkdownToHtml } from "../pdf/markdownToHtml";
import {
  DocumentAntibotError,
  DocumentFetchProxyError,
  EngineUnsuccessfulError,
  UnsupportedFileError,
} from "../../error";
import { hasFormatOfType } from "../../../../lib/format-utils";
import {
  documentContentTypeFromExtension,
  documentExtensionFromContentType,
  documentExtensionFromUrlPath,
} from "../../../../lib/document-formats";
import { readFile, stat, unlink } from "node:fs/promises";
import {
  hasFilePrefetchEngine,
  isDisallowedDocumentResponse,
} from "../utils/specialtyHandler";
import { MAX_GUNZIPPED_FILE_SIZE } from "../utils/gunzip";

export const DOCUMENT_MAX_FILE_BYTES = MAX_GUNZIPPED_FILE_SIZE;

interface DocumentResponseMeta {
  url: string;
  status: number;
  headers: Pick<Headers, "get">;
}

export async function scrapeDocument(meta: Meta): Promise<EngineScrapeResult> {
  // When an enabled engine prefetches files via browser handoff, this engine
  // parses prefetched files instead of downloading directly (except under an
  // explicit forceEngine pin).
  if (
    hasFilePrefetchEngine() &&
    meta.internalOptions.forceEngine === undefined &&
    (meta.documentPrefetch === undefined || meta.documentPrefetch === null)
  ) {
    // A cross-type handoff (a .docx URL serving a PDF or an image) lands in
    // pdfPrefetch/imagePrefetch: the file is in hand, just not for this
    // engine, so decline so the waterfall reaches the engine that can parse it.
    if (
      (meta.pdfPrefetch !== undefined && meta.pdfPrefetch !== null) ||
      (meta.imagePrefetch !== undefined && meta.imagePrefetch !== null) ||
      !meta.featureFlags.has("document")
    ) {
      throw new EngineUnsuccessfulError("document");
    }
    throw new DocumentAntibotError();
  }

  let response: DocumentResponseMeta;
  let buffer: Buffer;
  let proxyUsed: "basic" | "stealth" = "basic";
  let tempFilePath: string | null = null;
  const wantsRawBase64 =
    hasFormatOfType(meta.options.formats, "rawBase64") !== undefined;

  try {
    if (meta.documentPrefetch !== undefined && meta.documentPrefetch !== null) {
      // Use prefetched document
      tempFilePath = meta.documentPrefetch.filePath;
      const prefetchedStat = await stat(tempFilePath);
      if (prefetchedStat.size > DOCUMENT_MAX_FILE_BYTES) {
        throw new UnsupportedFileError(
          fileSizeLimitReason(DOCUMENT_MAX_FILE_BYTES),
        );
      }
      buffer = await readFile(tempFilePath);

      // Create a mock response object with content-type from prefetch
      const headers = new Headers();
      if (meta.documentPrefetch.contentType) {
        headers.set("Content-Type", meta.documentPrefetch.contentType);
      }

      response = {
        url: meta.documentPrefetch.url ?? meta.rewrittenUrl ?? meta.url,
        status: meta.documentPrefetch.status,
        headers,
      };

      proxyUsed = meta.documentPrefetch.proxyUsed;
    } else {
      const validateDirectResponse = (res: UndiciResponse) => {
        if (
          isDisallowedDocumentResponse(
            res.url || (meta.rewrittenUrl ?? meta.url),
            Object.fromEntries(res.headers),
          )
        ) {
          throw new UnsupportedFileError(
            res.headers.get("Content-Type") ?? "application/octet-stream",
          );
        }
        // Validate content type before reading the response body so non-document
        // payloads are rejected without buffering up to DOCUMENT_MAX_FILE_BYTES.
        const ct = res.headers.get("Content-Type");
        if (ct && documentExtensionFromContentType(ct) === null) {
          // The server declared a non-document type and nothing asked for a
          // document (no `document` flag means neither a document URL extension nor
          // a caller-requested format), so this engine is just the tail of the
          // stealth fallback list running against an ordinary HTML page.
          //
          // Escalating here is unrecoverable: DocumentAntibotError's remedy is to
          // clear the `document` flag and re-run the waterfall, which is a no-op
          // when the flag was never set, so the next attempt fetches the same page,
          // raises the same error, and burns attempts until SCRAPE_MAX_ATTEMPTS.
          // Fail this engine instead and let the waterfall move on. Mirrors the pdf
          // engine's guard, which is why pdf never developed this loop.
          if (!meta.featureFlags.has("document")) {
            throw new EngineUnsuccessfulError("document");
          }

          // if downloaded file wasn't a valid document, throw antibot error
          throw new DocumentAntibotError();
        }
      };

      // Fetch the document normally
      const result = await fetchDocumentFileGuardingProxyFailure(meta, () =>
        fetchFileToBuffer(
          meta.rewrittenUrl ?? meta.url,
          meta.options.skipTlsVerification,
          {
            headers: meta.options.headers,
            signal: meta.abort.asSignal(),
          },
          DOCUMENT_MAX_FILE_BYTES,
          validateDirectResponse,
        ),
      );
      validateDirectResponse(result.response);
      response = result.response;
      buffer = result.buffer;
    }

    const extension =
      documentExtensionFromContentType(response.headers.get("content-type")) ??
      documentExtensionFromUrlPath(new URL(response.url).pathname);

    const rawBase64 = wantsRawBase64 ? buffer.toString("base64") : undefined;

    const markdown = await convertDocument(
      buffer,
      extension,
      response.headers.get("content-type"),
      meta.featureFlags.has("document"),
    );
    const html = await safeMarkdownToHtml(markdown, meta.logger, meta.id);

    return {
      url: response.url,
      statusCode: response.status,
      html,
      markdown,
      rawBase64,
      contentType:
        response.headers.get("content-type") ??
        (extension ? documentContentTypeFromExtension(extension) : null) ??
        "application/octet-stream",
      proxyUsed,
    };
  } finally {
    // Clean up temporary file if it was created by prefetch
    if (tempFilePath) {
      try {
        await unlink(tempFilePath);
      } catch (error: unknown) {
        // Ignore errors when cleaning up temp files
        meta.logger?.warn("Failed to clean up temporary document file", {
          error,
          tempFilePath,
        });
      }
    }
  }
}

const UNSUPPORTED_DOCUMENT_PREFIX = "unsupported input:";

/**
 * Converts a document to markdown. When the file is known to be a document but
 * the converter cannot identify its format (e.g. HWPX), throws
 * UnsupportedFileError instead of a generic engine failure.
 */
export async function convertDocument(
  buffer: Buffer,
  extension: string | null,
  contentType: string | null,
  isKnownDocument: boolean,
): Promise<string> {
  try {
    return await convertDocumentToMarkdown(
      new Uint8Array(buffer),
      extension ?? undefined,
    );
  } catch (error) {
    if (
      isKnownDocument &&
      error instanceof Error &&
      error.message.startsWith(UNSUPPORTED_DOCUMENT_PREFIX)
    ) {
      throw new UnsupportedFileError(
        `unrecognized document format (content type: ${contentType ?? "none"})`,
      );
    }
    throw error;
  }
}

export function documentMaxReasonableTime(meta: Meta): number {
  return 15_000;
}

/**
 * Guards the document engine's direct undici download: a proxy tunneling
 * failure converts into DocumentFetchProxyError, which the scrapeURL retry
 * loop handles exactly like DocumentAntibotError (clear the "document" flag,
 * re-run the waterfall, browser engine fetches the file). See
 * fetchFileGuardingProxyFailure for the conversion eligibility rules.
 */
function fetchDocumentFileGuardingProxyFailure<T>(
  meta: Meta,
  fetch: () => Promise<T>,
): Promise<T> {
  return fetchFileGuardingProxyFailure(
    {
      prefetch: meta.documentPrefetch,
      // Same conversion-eligibility rules as the pdf engine: only when
      // forceEngine is unset (retry loop recovers via browser fallback) or
      // scalar-pinned to this engine (clean error surfaces); arrays keep the
      // raw error so the waterfall continues through remaining forced
      // engines.
      flagMandated:
        (meta.internalOptions.forceEngine === undefined &&
          meta.featureFlags.has("document")) ||
        meta.internalOptions.forceEngine === "document",
      makeError: () => new DocumentFetchProxyError(),
    },
    fetch,
  );
}
