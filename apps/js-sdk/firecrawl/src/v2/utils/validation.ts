import {
  type ChangeTrackingFormat,
  type FormatOption,
  type JsonFormat,
  type ParseFormatOption,
  type ParseOptions,
  type QuestionFormat,
  type HighlightsFormat,
  type QueryFormat,
  type ScrapeOptions,
  type ScreenshotFormat,
} from "../types";
import { isZodSchema, zodSchemaToJsonSchema, looksLikeZodShape } from "../../utils/zodSchemaToJson";

const MAX_SCREENSHOT_CLIP_DIMENSION_PX = 65_000;
const MAX_SCREENSHOT_WEBP_DIMENSION_PX = 16_383;
const MAX_SCREENSHOT_CLIP_PIXELS = 40_000_000;
const MAX_SCREENSHOT_SELECTOR_LENGTH = 2048;

function validateScreenshotOptions(s: {
  fullPage?: boolean;
  quality?: number;
  selector?: string;
  clip?: { x: number; y: number; width: number; height: number };
  format?: string;
}): void {
  if (
    s.quality != null &&
    (typeof s.quality !== "number" ||
      !Number.isFinite(s.quality) ||
      s.quality < 1 ||
      s.quality > 100)
  ) {
    throw new Error("screenshot.quality must be a non-negative number between 1 and 100");
  }
  if (s.selector != null) {
    if (typeof s.selector !== "string" || s.selector.trim().length === 0) {
      throw new Error("screenshot.selector must be a non-empty string");
    }
    if (s.selector.trim().length > MAX_SCREENSHOT_SELECTOR_LENGTH) {
      throw new Error(
        `screenshot.selector cannot exceed ${MAX_SCREENSHOT_SELECTOR_LENGTH} characters`,
      );
    }
  }
  if (
    s.format != null &&
    s.format !== "png" &&
    s.format !== "jpeg" &&
    s.format !== "webp"
  ) {
    throw new Error("screenshot.format must be 'png', 'jpeg', or 'webp'");
  }
  if (s.clip != null) {
    const { x, y, width, height } = s.clip;
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      typeof width !== "number" ||
      typeof height !== "number" ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      x < 0 ||
      y < 0 ||
      x > MAX_SCREENSHOT_CLIP_DIMENSION_PX ||
      y > MAX_SCREENSHOT_CLIP_DIMENSION_PX ||
      width < 1 ||
      height < 1 ||
      width > MAX_SCREENSHOT_CLIP_DIMENSION_PX ||
      height > MAX_SCREENSHOT_CLIP_DIMENSION_PX
    ) {
      throw new Error("screenshot.clip has invalid coordinates or dimensions");
    }
    if (width * height > MAX_SCREENSHOT_CLIP_PIXELS) {
      throw new Error("screenshot.clip area cannot exceed 40 megapixels");
    }
    if (
      s.format === "webp" &&
      (width > MAX_SCREENSHOT_WEBP_DIMENSION_PX ||
        height > MAX_SCREENSHOT_WEBP_DIMENSION_PX)
    ) {
      throw new Error(
        `WebP screenshots support a maximum clip width and height of ${MAX_SCREENSHOT_WEBP_DIMENSION_PX} pixels`,
      );
    }
  }
  if (s.selector != null && s.fullPage === true) {
    throw new Error("screenshot.selector cannot be combined with fullPage: true");
  }
  if (s.clip != null && s.fullPage === true) {
    throw new Error("screenshot.clip cannot be combined with fullPage: true");
  }
  if (s.selector != null && s.clip != null) {
    throw new Error("screenshot.selector cannot be combined with clip");
  }
}

export function ensureValidFormats(formats?: FormatOption[]): void {
  if (!formats) return;
  for (const fmt of formats) {
    if (typeof fmt === "string") {
      if (fmt === "json") {
        throw new Error("json format must be an object with { type: 'json', prompt, schema }");
      }
      continue;
    }
    if ((fmt as JsonFormat).type === "json") {
      const j = fmt as JsonFormat;
      if (!j.prompt && !j.schema) {
        throw new Error("json format requires either 'prompt' or 'schema' (or both)");
      }
      const maybeSchema = j.schema;
      if (isZodSchema(maybeSchema)) {
        (j as any).schema = zodSchemaToJsonSchema(maybeSchema);
      } else if (looksLikeZodShape(maybeSchema)) {
        throw new Error(
          "json format schema appears to be a Zod schema's .shape property. " +
          "Pass the Zod schema directly (e.g., `schema: MySchema`) instead of `schema: MySchema.shape`. " +
          "The SDK will automatically convert Zod schemas to JSON Schema format."
        );
      }
      continue;
    }
    if ((fmt as ChangeTrackingFormat).type === "changeTracking") {
      const ct = fmt as ChangeTrackingFormat;
      const maybeSchema = ct.schema;
      if (isZodSchema(maybeSchema)) {
        (ct as any).schema = zodSchemaToJsonSchema(maybeSchema);
      } else if (looksLikeZodShape(maybeSchema)) {
        throw new Error(
          "changeTracking format schema appears to be a Zod schema's .shape property. " +
          "Pass the Zod schema directly (e.g., `schema: MySchema`) instead of `schema: MySchema.shape`. " +
          "The SDK will automatically convert Zod schemas to JSON Schema format."
        );
      }
      continue;
    }
    if ((fmt as QuestionFormat).type === "question") {
      const q = fmt as QuestionFormat;
      if (typeof q.question !== "string" || q.question.trim().length === 0) {
        throw new Error("question format requires a non-empty 'question' string");
      }
      continue;
    }
    if ((fmt as HighlightsFormat).type === "highlights") {
      const h = fmt as HighlightsFormat;
      if (typeof h.query !== "string" || h.query.trim().length === 0) {
        throw new Error("highlights format requires a non-empty 'query' string");
      }
      continue;
    }
    if ((fmt as QueryFormat).type === "query") {
      const q = fmt as QueryFormat;
      if (typeof q.prompt !== "string" || q.prompt.trim().length === 0) {
        throw new Error("query format requires a non-empty 'prompt' string");
      }
      if (q.mode != null && q.mode !== "freeform" && q.mode !== "directQuote") {
        throw new Error("query format mode must be 'freeform' or 'directQuote'");
      }
      continue;
    }
    if ((fmt as ScreenshotFormat).type === "screenshot") {
      // no-op; already camelCase; validate fields if present
      validateScreenshotOptions(fmt as ScreenshotFormat);
    }
  }
}

const V1_SCRAPE_OPTION_REPLACEMENTS: Record<string, string> = {
  pageOptions: "use scrapeOptions",
  includeLinks: "add 'links' to scrapeOptions.formats",
  parsePDF: "use scrapeOptions.parsers",
};

const V1_OPTION_REPLACEMENTS: Record<"crawl" | "search", Record<string, string>> = {
  crawl: {
    crawlerOptions: "move its fields to the top level",
    maxDepth: "use maxDiscoveryDepth",
    allowBackwardLinks: "use crawlEntireDomain",
    ignoreSitemap: "use sitemap: 'skip'",
    ...V1_SCRAPE_OPTION_REPLACEMENTS,
  },
  search: V1_SCRAPE_OPTION_REPLACEMENTS,
};

/** Throws on v1 option names, which the v2 payload builders would otherwise drop without a word. */
export function ensureNoV1Options(options: object | undefined, method: "crawl" | "search"): void {
  if (!options) return;
  const replacements = V1_OPTION_REPLACEMENTS[method];
  const found = Object.keys(replacements).filter((key) => (options as Record<string, unknown>)[key] != null);
  if (found.length === 0) return;
  throw new Error(
    `${method}: ${found.map((key) => `${key} is a v1 option, ${replacements[key]}`).join("; ")}`,
  );
}

const UNREAD_WAIT_LIMITS = ["pollTimeout", "waitTimeout"];

/** Throws on wait-limit names the waiters do not read, which would otherwise leave the wait unbounded. */
export function ensureNoUnreadWaitLimit(options: object | undefined, method: "crawl" | "batchScrape"): void {
  if (!options) return;
  const found = UNREAD_WAIT_LIMITS.filter((key) => (options as Record<string, unknown>)[key] != null);
  if (found.length === 0) return;
  throw new Error(`${method}: ${found.join(", ")} is not an option; set timeout, in seconds, to limit the wait`);
}

export function ensureValidScrapeOptions(options?: ScrapeOptions): void {
  if (!options) return;
  if (options.timeout != null && options.timeout <= 0) {
    throw new Error("timeout must be positive");
  }
  if (options.waitFor != null && options.waitFor < 0) {
    throw new Error("waitFor must be non-negative");
  }
  ensureValidFormats(options.formats);
  if (Array.isArray(options.actions)) {
    for (const action of options.actions) {
      if (action && typeof action === "object" && action.type === "screenshot") {
        validateScreenshotOptions(action);
      }
    }
  }
}

export function ensureValidParseFormats(formats?: ParseFormatOption[]): void {
  if (!formats) return;

  for (const fmt of formats) {
    if (typeof fmt === "string") {
      if (fmt === "json") {
        throw new Error("json format must be an object with { type: 'json', prompt, schema }");
      }
      if (fmt === "screenshot") {
        throw new Error("parse does not support screenshot format");
      }
      if (fmt === "changeTracking") {
        throw new Error("parse does not support changeTracking format");
      }
      if (fmt === "branding") {
        throw new Error("parse does not support branding format");
      }
      if (fmt === "audio" || fmt === "video") {
        throw new Error(`parse does not support ${fmt} format`);
      }
      continue;
    }

    const type = (fmt as any).type;
    if (type === "changeTracking") {
      throw new Error("parse does not support changeTracking format");
    }
    if (type === "screenshot") {
      throw new Error("parse does not support screenshot format");
    }
    if (type === "branding") {
      throw new Error("parse does not support branding format");
    }
    if (type === "audio" || type === "video") {
      throw new Error(`parse does not support ${type} format`);
    }

    if ((fmt as JsonFormat).type === "json") {
      const j = fmt as JsonFormat;
      if (!j.prompt && !j.schema) {
        throw new Error("json format requires either 'prompt' or 'schema' (or both)");
      }
      const maybeSchema = j.schema;
      if (isZodSchema(maybeSchema)) {
        (j as any).schema = zodSchemaToJsonSchema(maybeSchema);
      } else if (looksLikeZodShape(maybeSchema)) {
        throw new Error(
          "json format schema appears to be a Zod schema's .shape property. " +
          "Pass the Zod schema directly (e.g., `schema: MySchema`) instead of `schema: MySchema.shape`. " +
          "The SDK will automatically convert Zod schemas to JSON Schema format."
        );
      }
      continue;
    }

    if ((fmt as QuestionFormat).type === "question") {
      const q = fmt as QuestionFormat;
      if (typeof q.question !== "string" || q.question.trim().length === 0) {
        throw new Error("question format requires a non-empty 'question' string");
      }
      continue;
    }
    if ((fmt as HighlightsFormat).type === "highlights") {
      const h = fmt as HighlightsFormat;
      if (typeof h.query !== "string" || h.query.trim().length === 0) {
        throw new Error("highlights format requires a non-empty 'query' string");
      }
      continue;
    }
    if ((fmt as QueryFormat).type === "query") {
      const q = fmt as QueryFormat;
      if (typeof q.prompt !== "string" || q.prompt.trim().length === 0) {
        throw new Error("query format requires a non-empty 'prompt' string");
      }
      if (q.mode != null && q.mode !== "freeform" && q.mode !== "directQuote") {
        throw new Error("query format mode must be 'freeform' or 'directQuote'");
      }
    }
  }
}

export function ensureValidParseOptions(options?: ParseOptions): void {
  if (!options) return;
  if (options.timeout != null && options.timeout <= 0) {
    throw new Error("timeout must be positive");
  }

  const raw = options as Record<string, unknown>;
  if (raw.waitFor !== undefined) {
    throw new Error("parse does not support waitFor");
  }
  if (raw.actions !== undefined) {
    throw new Error("parse does not support actions");
  }
  if (raw.location !== undefined) {
    throw new Error("parse does not support location overrides");
  }
  if (raw.mobile !== undefined) {
    throw new Error("parse does not support mobile rendering");
  }
  if (
    raw.maxAge !== undefined ||
    raw.minAge !== undefined ||
    raw.storeInCache !== undefined ||
    raw.lockdown !== undefined
  ) {
    throw new Error("parse does not support cache/index options");
  }
  if (raw.proxy !== undefined && raw.proxy !== "basic" && raw.proxy !== "auto") {
    throw new Error("parse only supports proxy values of 'basic' or 'auto'");
  }

  ensureValidParseFormats(options.formats);
}

