import type { NextFunction, Request, Response } from "express";
import { z } from "zod";

const CRAWL_PARAMS_PREVIEW_DEPRECATION = {
  message:
    "POST /v2/crawl/params-preview is deprecated. Send the same prompt to POST /v2/crawl instead: its response includes the crawl options generated from the prompt. That starts a billed crawl, so set a low limit to check the options first.",
  replacement: "/v2/crawl",
  deprecatedAt: "@1796947200",
} as const;

const noticeBodySchema = z.looseObject({
  success: z.unknown().optional(),
  warnings: z.array(z.string()).optional(),
  replacement: z.unknown().optional(),
});

function quoteWarningText(text: string): string {
  return `"${text.replaceAll("\\", String.raw`\\`).replaceAll('"', String.raw`\"`)}"`;
}

/**
 * Adds RFC 9745 / RFC 8288 / RFC 7234 deprecation headers and appends a
 * deprecation warning and replacement pointer to 2xx JSON response bodies for
 * POST /v2/crawl/params-preview.
 */
export function crawlParamsPreviewDeprecationMiddleware(
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  res.setHeader("Deprecation", CRAWL_PARAMS_PREVIEW_DEPRECATION.deprecatedAt);
  res.setHeader(
    "Link",
    `<${CRAWL_PARAMS_PREVIEW_DEPRECATION.replacement}>; rel="successor-version"`,
  );
  res.setHeader(
    "Warning",
    `299 - ${quoteWarningText(CRAWL_PARAMS_PREVIEW_DEPRECATION.message)}`,
  );

  const originalJson = res.json.bind(res);
  res.json = (body?: unknown) => {
    if (res.statusCode < 200 || res.statusCode >= 300) {
      return originalJson(body);
    }
    const parsed = noticeBodySchema.safeParse(body);
    if (parsed.success && parsed.data.success !== false) {
      const existing = parsed.data.warnings ?? [];
      const annotated = {
        ...parsed.data,
        warnings: [...existing, CRAWL_PARAMS_PREVIEW_DEPRECATION.message],
      };
      if (parsed.data.replacement === undefined) {
        annotated.replacement = CRAWL_PARAMS_PREVIEW_DEPRECATION.replacement;
      }
      return originalJson(annotated);
    }
    return originalJson(body);
  };

  next();
}
