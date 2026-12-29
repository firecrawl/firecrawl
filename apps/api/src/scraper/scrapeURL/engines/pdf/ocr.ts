import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import { Counter, Histogram } from "prom-client";
import { config } from "../../../../config";
import { safeMarkdownToHtml } from "./markdownToHtml";
import type { PDFProcessorResult } from "./types";

/**
 * Opt-in self-hosted PDF OCR.
 *
 * The self-hosted PDF pipeline reads the text layer only: the Rust detector
 * classifies the document and `pdf-parse` extracts the embedded text. A
 * scanned or image-based PDF has no text layer, so it comes back empty. This
 * module lets an operator point the API at their own OCR service through
 * `PDF_OCR_URL`; when the variable is unset nothing here runs and the
 * pipeline behaves exactly as before.
 *
 * Request:  POST <PDF_OCR_URL>, `content-type: application/json`
 *           { "pdf": "<base64>", "max_pages": <int> }
 *           `authorization: Bearer <PDF_OCR_API_KEY>` when that variable is set.
 * Response: 2xx with `{ "markdown": "...", "html": "...", "pages": <int> }`,
 *           or a `text/markdown` / `text/plain` body used as the markdown.
 *
 * Every failure — unset, file too large, rejected, timed out, unreadable
 * response — returns null so the caller keeps its existing `pdf-parse`
 * fallback. Neither the PDF bytes nor the OCR text are logged: the log lines
 * carry the status, sizes and a bounded error message from the response.
 */

/** Largest PDF sent to the OCR endpoint. Base64 holds about 1.33x the file. */
export const PDF_OCR_MAX_FILE_SIZE = 20 * 1024 * 1024;

/** Largest response body accepted from the OCR endpoint. */
export const PDF_OCR_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

/** Largest error body read from a rejected request, for the error message. */
export const PDF_OCR_ERROR_BODY_MAX_BYTES = 1024;

/** Page cap sent when the request sets no `maxPages` of its own. */
export const PDF_OCR_MAX_PAGES = 1000;

/** Below this much remaining scrape time an OCR request cannot finish. */
export const PDF_OCR_MIN_TIMEOUT_MS = 1000;

const ERROR_MESSAGE_MAX_LENGTH = 200;

export type PdfOcrOutcome =
  | "ok"
  | "file_too_large"
  | "rejected"
  | "timeout"
  | "invalid_response"
  | "failed";

const requests = new Counter({
  name: "pdf_ocr_requests_total",
  help: "PDF OCR endpoint requests by outcome",
  labelNames: ["outcome"],
});

const requestSeconds = new Histogram({
  name: "pdf_ocr_request_seconds",
  help: "Time spent on a PDF OCR endpoint request by outcome",
  labelNames: ["outcome"],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120],
});

/** The logging calls the OCR client makes. */
export type PdfOcrLogger = {
  child: (bindings?: unknown) => PdfOcrLogger;
  info: (message: string, ...meta: Array<unknown>) => void;
  warn: (message: string, ...meta: Array<unknown>) => void;
};

/** The parts of a scrape the OCR client reads. */
export type PdfOcrMeta = {
  id: string;
  logger: PdfOcrLogger;
  abort: {
    asSignal: () => AbortSignal;
    scrapeTimeout: () => number | undefined;
  };
};

export type PdfOcrPayload = {
  markdown: string;
  html?: string;
  pagesProcessed?: number;
};

export type PdfOcrRequest = {
  url: string;
  init: {
    method: "POST";
    headers: Headers;
    body: string;
  };
};

/** The PDF modes this revision accepts. */
export type PdfOcrMode = "fast" | "auto";

/**
 * Whether the OCR endpoint runs for a PDF. Only when the deployment configured
 * one, the request did not ask for fast mode (which never OCRs), and native
 * extraction produced nothing usable.
 */
export function shouldUsePdfOcr(input: {
  configured: boolean;
  mode: PdfOcrMode;
  hasResult: boolean;
}): boolean {
  return input.configured && input.mode !== "fast" && !input.hasResult;
}

/** Whether the deployment configured an OCR endpoint. Read at call time. */
export function isPdfOcrConfigured(): boolean {
  const url = config.PDF_OCR_URL;
  return typeof url === "string" && url.length > 0;
}

const ocrResponseSchema = z.object({
  markdown: z.string(),
  html: z.string().optional(),
  pages: z.number().int().positive().optional(),
  pages_processed: z.number().int().positive().optional(),
  page_count: z.number().int().positive().optional(),
});

const errorResponseSchema = z.object({
  error: z.string().optional(),
  message: z.string().optional(),
  detail: z.string().optional(),
});

/** Builds the request the OCR endpoint receives. */
export function buildPdfOcrRequest(
  url: string,
  pdfBase64: string,
  maxPages: number | undefined,
): PdfOcrRequest {
  const headers = new Headers({
    "content-type": "application/json",
    accept: "application/json, text/markdown, text/plain",
  });
  if (config.PDF_OCR_API_KEY) {
    headers.set("authorization", `Bearer ${config.PDF_OCR_API_KEY}`);
  }

  return {
    url,
    init: {
      method: "POST",
      headers,
      body: JSON.stringify({
        pdf: pdfBase64,
        max_pages: maxPages ?? PDF_OCR_MAX_PAGES,
      }),
    },
  };
}

/**
 * Reads the endpoint's answer. A JSON object must carry a non-empty
 * `markdown` string; `html` and a page count are optional. A text body is the
 * markdown itself, which is how a plain OCR service answers.
 */
export function parsePdfOcrResponse(
  contentType: string | null,
  body: string,
): PdfOcrPayload | null {
  const mediaType = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (mediaType.startsWith("text/")) {
    return body.trim().length > 0 ? { markdown: body } : null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }

  const result = ocrResponseSchema.safeParse(parsed);
  if (!result.success || result.data.markdown.trim().length === 0) {
    return null;
  }

  const payload: PdfOcrPayload = { markdown: result.data.markdown };
  if (result.data.html !== undefined && result.data.html.length > 0) {
    payload.html = result.data.html;
  }

  const pages =
    result.data.pages ?? result.data.pages_processed ?? result.data.page_count;
  if (pages !== undefined) {
    payload.pagesProcessed = pages;
  }

  return payload;
}

/** Reads at most `maxBytes` of a body; `truncated` means it went past that. */
async function readBoundedBody(
  response: Response,
  maxBytes: number,
): Promise<{ text: string; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) {
    return { text: "", truncated: false };
  }

  const chunks: Array<Buffer> = [];
  let total = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        truncated = true;
        break;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    if (truncated) {
      await reader.cancel().catch(() => undefined);
    }
  }

  return { text: Buffer.concat(chunks).toString("utf8"), truncated };
}

/**
 * The service's own error sentence, so a rejected document is diagnosable.
 * Anything else in the body is dropped: it can be document content.
 */
function boundedErrorMessage(body: string): string | undefined {
  if (body.length === 0) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }

  const result = errorResponseSchema.safeParse(parsed);
  if (!result.success) {
    return undefined;
  }

  const message =
    result.data.error ?? result.data.message ?? result.data.detail ?? undefined;
  if (message === undefined || message.length === 0) {
    return undefined;
  }
  return message.length > ERROR_MESSAGE_MAX_LENGTH
    ? `${message.slice(0, ERROR_MESSAGE_MAX_LENGTH)}...`
    : message;
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    ((error as { name?: unknown }).name === "AbortError" ||
      (error as { name?: unknown }).name === "TimeoutError")
  );
}

/**
 * The OCR request may not outlive the scrape: the configured timeout is
 * capped by the time the request has left.
 */
function timeoutBudget(meta: PdfOcrMeta): number {
  const configured = config.PDF_OCR_TIMEOUT_MS;
  const remaining = meta.abort?.scrapeTimeout?.();
  if (remaining === undefined || !Number.isFinite(remaining)) {
    return configured;
  }
  return Math.min(configured, remaining);
}

/**
 * Sends the PDF to the configured OCR endpoint and returns its markdown as a
 * processor result, or null when OCR is unset or did not produce usable text.
 * Never throws: the caller keeps its `pdf-parse` fallback on any failure.
 */
export async function ocrPdfWithService(
  meta: PdfOcrMeta,
  tempFilePath: string,
  maxPages?: number,
): Promise<PDFProcessorResult | null> {
  const url = config.PDF_OCR_URL;
  if (!url) {
    return null;
  }

  const logger = meta.logger.child({ method: "scrapePDF/ocrPdfWithService" });
  const startedAt = Date.now();
  let outcome: PdfOcrOutcome = "failed";
  let timeoutMs = config.PDF_OCR_TIMEOUT_MS;

  try {
    const { size } = await stat(tempFilePath);
    if (size > PDF_OCR_MAX_FILE_SIZE) {
      outcome = "file_too_large";
      logger.warn("PDF is too large to send to the OCR endpoint", {
        fileSize: size,
        limit: PDF_OCR_MAX_FILE_SIZE,
      });
      return null;
    }

    timeoutMs = timeoutBudget(meta);
    if (timeoutMs < PDF_OCR_MIN_TIMEOUT_MS) {
      outcome = "timeout";
      logger.warn("Not enough scrape time left for PDF OCR", {
        remainingMs: timeoutMs,
      });
      return null;
    }

    const file = await readFile(tempFilePath);
    const request = buildPdfOcrRequest(url, file.toString("base64"), maxPages);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    let response: Response;
    try {
      const signal = AbortSignal.any([
        meta.abort.asSignal(),
        controller.signal,
      ]);
      response = await fetch(request.url, { ...request.init, signal });
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      const { text } = await readBoundedBody(
        response,
        PDF_OCR_ERROR_BODY_MAX_BYTES,
      );
      outcome = "rejected";
      logger.warn("PDF OCR endpoint rejected the document", {
        status: response.status,
        contentType: response.headers.get("content-type"),
        error: boundedErrorMessage(text),
      });
      return null;
    }

    const { text, truncated } = await readBoundedBody(
      response,
      PDF_OCR_MAX_RESPONSE_BYTES,
    );
    if (truncated) {
      outcome = "invalid_response";
      logger.warn("PDF OCR response exceeded the size limit", {
        limit: PDF_OCR_MAX_RESPONSE_BYTES,
      });
      return null;
    }

    const payload = parsePdfOcrResponse(
      response.headers.get("content-type"),
      text,
    );
    if (!payload) {
      outcome = "invalid_response";
      logger.warn("PDF OCR response carried no usable markdown", {
        status: response.status,
        contentType: response.headers.get("content-type"),
        bodyLength: text.length,
      });
      return null;
    }

    outcome = "ok";
    const html =
      payload.html ??
      (await safeMarkdownToHtml(payload.markdown, logger, meta.id));
    logger.info("pdfOcr succeeded", {
      durationMs: Date.now() - startedAt,
      status: response.status,
      markdownLength: payload.markdown.length,
      pagesProcessed: payload.pagesProcessed,
      timeoutMs,
    });

    return {
      markdown: payload.markdown,
      html,
      pagesProcessed: payload.pagesProcessed,
      pageCount: payload.pagesProcessed,
    };
  } catch (error: unknown) {
    outcome = isAbortError(error) ? "timeout" : "failed";
    logger.warn("PDF OCR request failed", {
      durationMs: Date.now() - startedAt,
      timeoutMs,
      aborted: outcome === "timeout",
      error: error instanceof Error ? error : String(error),
    });
    return null;
  } finally {
    requests.inc({ outcome });
    requestSeconds.observe({ outcome }, (Date.now() - startedAt) / 1000);
  }
}
