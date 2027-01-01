import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { z } from "zod";
import type { Meta } from "../..";
import { config } from "../../../../config";
import { safeMarkdownToHtml } from "./markdownToHtml";
import type { PDFProcessorResult } from "./types";

export const PDF_OCR_DEFAULT_TIMEOUT_MS = 30_000;
export const PDF_OCR_DEFAULT_MAX_BYTES = 50 * 1024 * 1024;

export type PDFOCRConfig = {
  url: string;
  timeoutMs: number;
  maxBytes: number;
};

export function getPDFOCRConfig(): PDFOCRConfig | null {
  const url = config.PDF_OCR_URL?.trim();
  if (!url) {
    return null;
  }
  return {
    url,
    timeoutMs: config.PDF_OCR_TIMEOUT_MS ?? PDF_OCR_DEFAULT_TIMEOUT_MS,
    maxBytes: config.PDF_OCR_MAX_BYTES ?? PDF_OCR_DEFAULT_MAX_BYTES,
  };
}

const ocrJsonResponseSchema = z.object({
  markdown: z.string(),
  html: z.string().optional(),
});

type OCRPayload = z.infer<typeof ocrJsonResponseSchema>;

async function parseOCRResponse(
  response: Response,
): Promise<OCRPayload | null> {
  const contentType =
    response.headers.get("content-type")?.toLowerCase().trim() ?? "";
  const body = await response.text();

  if (contentType.includes("json")) {
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch {
      return null;
    }
    const parsed = ocrJsonResponseSchema.safeParse(data);
    if (!parsed.success) {
      return null;
    }
    return { markdown: parsed.data.markdown, html: parsed.data.html };
  }

  if (
    contentType === "" ||
    contentType.startsWith("text/") ||
    contentType.includes("markdown")
  ) {
    return { markdown: body };
  }

  return null;
}

/**
 * Sends a PDF the native extractor could not read as text to the
 * operator-configured OCR service and returns its Markdown. Never throws on
 * OCR failures: a missing/unreachable/invalid service returns null so the
 * caller keeps the pdf-parse fallback. Returns null immediately when
 * PDF_OCR_URL is unset.
 *
 * Contract: multipart/form-data POST with `file` (application/pdf) and, when
 * known, `max_pages` and `timeout` (milliseconds). The response is either
 * JSON `{ "markdown": string, "html"?: string }` or a text/markdown body.
 */
export async function scrapePDFWithOCR(
  meta: Meta,
  tempFilePath: string,
  maxPages?: number,
): Promise<PDFProcessorResult | null> {
  const ocr = getPDFOCRConfig();
  if (!ocr) {
    return null;
  }

  const logger = meta.logger;
  meta.abort?.throwIfAborted();

  let bytes: Buffer;
  try {
    const fileSize = (await stat(tempFilePath)).size;
    if (fileSize <= 0 || fileSize > ocr.maxBytes) {
      logger.debug("Skipping PDF OCR due to file size", {
        fileSize,
        maxBytes: ocr.maxBytes,
      });
      return null;
    }
    bytes = await readFile(tempFilePath);
  } catch (error: unknown) {
    logger.warn("PDF OCR could not read temporary file, falling back", {
      error,
    });
    return null;
  }

  const remainingMs = meta.abort?.scrapeTimeout();
  const timeoutMs =
    remainingMs === undefined
      ? ocr.timeoutMs
      : Math.min(ocr.timeoutMs, remainingMs);
  if (timeoutMs <= 0) {
    logger.debug("Skipping PDF OCR because the scrape timeout is exhausted", {
      timeoutMs,
    });
    return null;
  }

  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
    basename(tempFilePath) || "document.pdf",
  );
  if (maxPages !== undefined && Number.isInteger(maxPages) && maxPages > 0) {
    form.append("max_pages", String(maxPages));
  }
  form.append("timeout", String(timeoutMs));

  const signal = AbortSignal.any([
    meta.abort.asSignal(),
    AbortSignal.timeout(timeoutMs),
  ]);

  const startedAt = Date.now();
  try {
    const response = await fetch(ocr.url, {
      method: "POST",
      body: form,
      signal,
    });

    if (!response.ok) {
      logger.warn("PDF OCR service returned an error, falling back", {
        status: response.status,
      });
      return null;
    }

    const payload = await parseOCRResponse(response);
    if (payload === null || payload.markdown.trim().length === 0) {
      logger.warn("PDF OCR service returned no usable Markdown, falling back");
      return null;
    }

    const html =
      payload.html ??
      (await safeMarkdownToHtml(payload.markdown, logger, meta.id));
    logger.info("PDF OCR succeeded", {
      durationMs: Date.now() - startedAt,
      markdownLength: payload.markdown.length,
    });
    return { markdown: payload.markdown, html };
  } catch (error: unknown) {
    if (meta.abort?.isAborted()) {
      meta.abort.throwIfAborted();
    }
    logger.warn("PDF OCR failed, falling back to pdf-parse", {
      error,
      durationMs: Date.now() - startedAt,
    });
    return null;
  }
}
