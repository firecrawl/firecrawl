import {
  type ChangeTrackingFormat,
  type FormatOption,
  type JsonFormat,
  type LinksFormat,
  type NetworkFormat,
  type ParseFormat,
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

const NETWORK_URL_PATTERN_MAX_LENGTH = 2048;
const NETWORK_URLS_MAX_COUNT = 10;
const NETWORK_URL_GLOB_SCHEME_REGEX = /^(?:https?|\*):\/\/\S+$/;

function isValidNetworkUrlGlob(val: string): boolean {
  if (val.length === 0 || val.length > NETWORK_URL_PATTERN_MAX_LENGTH) {
    return false;
  }
  if (!NETWORK_URL_GLOB_SCHEME_REGEX.test(val)) {
    return false;
  }
  for (let i = 0; i < val.length; i++) {
    const code = val.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return false;
    }
  }
  return true;
}

const MAX_PARSE_DEPTH = 5;
const MAX_PARSE_FIELDS = 100;
const MAX_PARSE_SELECTOR_LENGTH = 1000;
const PARSE_ATTR_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_.:-]*$/;
const FORBIDDEN_PARSE_RULE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ALLOWED_PARSE_RULE_OBJECT_KEYS = new Set(["selector", "type", "output"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

function findTopLevelAtIndex(raw: string): number {
  let bracketDepth = 0;
  let quote: '"' | "'" | null = null;
  let lastAt = -1;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length) {
      i++;
      continue;
    }

    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]" && bracketDepth > 0) {
      bracketDepth--;
    } else if (ch === "@" && bracketDepth === 0) {
      lastAt = i;
    }
  }

  return lastAt;
}

function hasBalancedCssDelimiters(selector: string): boolean {
  let bracketDepth = 0;
  let parenDepth = 0;
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (ch === "\\" && i + 1 < selector.length) {
      i++;
      continue;
    }

    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]") {
      bracketDepth--;
      if (bracketDepth < 0) return false;
    } else if (ch === "(") {
      parenDepth++;
    } else if (ch === ")") {
      parenDepth--;
      if (parenDepth < 0) return false;
    }
  }

  return quote === null && bracketDepth === 0 && parenDepth === 0;
}

function validateParseSelector(selector: unknown): void {
  if (typeof selector !== "string") {
    throw new Error("parse rule selector must be a string");
  }
  const trimmed = selector.trim();
  if (trimmed.length === 0) {
    throw new Error("parse rule selector must not be empty");
  }
  if (trimmed.length > MAX_PARSE_SELECTOR_LENGTH) {
    throw new Error(
      `parse rule CSS selector must be at most ${MAX_PARSE_SELECTOR_LENGTH} characters`,
    );
  }
  // Full CSS syntax validation runs server-side; client-side checks reject
  // HTML fragments and unbalanced quotes/brackets/parens without bundling a CSS parser.
  if (trimmed.startsWith("<") || !hasBalancedCssDelimiters(trimmed)) {
    throw new Error(`Invalid CSS selector: "${trimmed}"`);
  }
}

function validateParseRulesTree(
  rules: unknown,
  depth: number,
  state: { fieldCount: number },
): void {
  if (!isPlainObject(rules)) {
    throw new Error("parse format 'rules' must be a non-empty plain object");
  }

  const entries = Object.entries(rules);
  if (entries.length === 0) {
    throw new Error("parse format 'rules' must contain at least one field");
  }

  for (const [key, rule] of entries) {
    if (key.trim().length === 0 || FORBIDDEN_PARSE_RULE_KEYS.has(key)) {
      throw new Error(`Invalid parse rule field name "${key}"`);
    }

    state.fieldCount++;
    if (state.fieldCount > MAX_PARSE_FIELDS) {
      throw new Error(
        `parse rules cannot exceed ${MAX_PARSE_FIELDS} total fields`,
      );
    }

    if (typeof rule === "string") {
      const trimmed = rule.trim();
      if (trimmed.length === 0) {
        throw new Error("parse rule selector must not be empty");
      }
      const atIndex = findTopLevelAtIndex(trimmed);
      if (atIndex !== -1) {
        const selector = trimmed.slice(0, atIndex).trim();
        const attrName = trimmed.slice(atIndex + 1).trim();
        if (selector.length === 0) {
          throw new Error(
            "parse shorthand rule must include a CSS selector before '@'",
          );
        }
        validateParseSelector(selector);
        if (attrName.length === 0 || !PARSE_ATTR_NAME_RE.test(attrName)) {
          throw new Error(`Invalid attribute name "${attrName}" after '@'`);
        }
      } else {
        validateParseSelector(trimmed);
      }
      continue;
    }

    if (!isPlainObject(rule)) {
      throw new Error(
        "Each parse rule must be a CSS selector string or a rule object",
      );
    }

    for (const propKey of Object.keys(rule)) {
      if (!ALLOWED_PARSE_RULE_OBJECT_KEYS.has(propKey)) {
        throw new Error(`Unrecognized key "${propKey}" in parse rule`);
      }
    }

    validateParseSelector(rule.selector);

    if (rule.type !== undefined && rule.type !== "item" && rule.type !== "list") {
      throw new Error('parse rule type must be "item" or "list"');
    }

    if (rule.output !== undefined) {
      if (typeof rule.output === "string") {
        if (rule.output === "text" || rule.output === "html") {
          // valid
        } else if (rule.output.startsWith("@")) {
          const attrName = rule.output.slice(1);
          if (attrName.length === 0 || !PARSE_ATTR_NAME_RE.test(attrName)) {
            throw new Error(`Invalid attribute name "${attrName}" in output`);
          }
        } else {
          throw new Error(
            'parse rule output string must be "text", "html", or "@<attribute>"',
          );
        }
      } else if (isPlainObject(rule.output)) {
        if (depth >= MAX_PARSE_DEPTH) {
          throw new Error(
            `parse rules cannot exceed maximum nesting depth of ${MAX_PARSE_DEPTH}`,
          );
        }
        validateParseRulesTree(rule.output, depth + 1, state);
      } else {
        throw new Error(
          'parse rule output must be "text", "html", "@<attribute>", or a nested rules object',
        );
      }
    }
  }
}

function validateParseFormat(fmt: ParseFormat): void {
  validateParseRulesTree(fmt.rules, 1, { fieldCount: 0 });
}

function validateLinksFormat(fmt: LinksFormat): void {
  if (fmt.includeText !== undefined && typeof fmt.includeText !== "boolean") {
    throw new Error("links.includeText must be a boolean");
  }
}

export function ensureValidFormats(formats?: FormatOption[]): void {
  if (!formats) return;
  const hasRawBase64 = formats.some(
    fmt =>
      (typeof fmt === "string" && (fmt as string) === "rawBase64") ||
      (typeof fmt === "object" &&
        fmt !== null &&
        (fmt as { type?: unknown }).type === "rawBase64"),
  );
  const hasNetwork = formats.some(
    fmt =>
      (typeof fmt === "string" && (fmt as string) === "network") ||
      (typeof fmt === "object" &&
        fmt !== null &&
        (fmt as { type?: unknown }).type === "network"),
  );
  if (hasRawBase64 && hasNetwork) {
    throw new Error("The network format cannot be combined with rawBase64");
  }
  let networkFormatCount = 0;
  let parseFormatCount = 0;
  for (const fmt of formats) {
    if (typeof fmt === "string") {
      if (fmt === "json") {
        throw new Error("json format must be an object with { type: 'json', prompt, schema }");
      }
      if ((fmt as string) === "network") {
        throw new Error("network format must be an object with { type: 'network', urls }");
      }
      if ((fmt as string) === "parse") {
        throw new Error("parse format must be an object with { type: 'parse', rules }");
      }
      continue;
    }
    if ((fmt as LinksFormat).type === "links") {
      validateLinksFormat(fmt as LinksFormat);
      continue;
    }
    if ((fmt as ParseFormat).type === "parse") {
      parseFormatCount++;
      if (parseFormatCount > 1) {
        throw new Error("You may only specify one parse format");
      }
      validateParseFormat(fmt as ParseFormat);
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
    if ((fmt as NetworkFormat).type === "network") {
      networkFormatCount++;
      if (networkFormatCount > 1) {
        throw new Error("You may only specify one network format");
      }
      const n = fmt as NetworkFormat;
      if (
        !Array.isArray(n.urls) ||
        n.urls.length === 0 ||
        n.urls.length > NETWORK_URLS_MAX_COUNT
      ) {
        throw new Error("network format requires 1 to 10 URL patterns in 'urls'");
      }
      for (const u of n.urls) {
        if (typeof u !== "string" || !isValidNetworkUrlGlob(u)) {
          throw new Error(
            "Each network URL pattern must be a full URL glob starting with http://, https://, or *:// (max 2048 characters, no whitespace or control characters)",
          );
        }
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

// Format validation replaces Zod schemas with JSON Schema. Do that on
// request-local copies so callers can reuse or freeze their format objects.
function copySchemaFormats<T extends ScrapeOptions>(options: T): T {
  if (!options.formats) return options;
  return {
    ...options,
    formats: options.formats.map(fmt =>
      typeof fmt === "object" && fmt !== null && (fmt.type === "json" || fmt.type === "changeTracking")
        ? { ...fmt }
        : fmt,
    ),
  };
}

export function ensureValidScrapeOptions(options: ScrapeOptions = {}): ScrapeOptions {
  if (options.timeout != null && options.timeout <= 0) {
    throw new Error("timeout must be positive");
  }
  if (options.waitFor != null) {
    if (typeof options.waitFor === "number") {
      if (!Number.isFinite(options.waitFor) || !Number.isInteger(options.waitFor)) {
        throw new Error("waitFor must be an integer");
      }
      if (options.waitFor < 0) {
        throw new Error("waitFor must be non-negative");
      }
      if (options.waitFor > 60_000) {
        throw new Error("waitFor must be at most 60000 milliseconds");
      }
    } else if (typeof options.waitFor === "string") {
      const trimmed = options.waitFor.trim();
      if (trimmed.length === 0) {
        throw new Error("waitFor selector must not be empty");
      }
      if (trimmed.length > 2048) {
        throw new Error("waitFor selector must be at most 2048 characters");
      }
      if (/^\d/.test(trimmed)) {
        throw new Error("waitFor selector must be a valid CSS selector, not a numeric string");
      }
    }
  }
  if (options.viewport != null) {
    const { width, height } = options.viewport;
    if (!Number.isInteger(width) || width < 240 || width > 7680) {
      throw new Error("viewport.width must be an integer between 240 and 7680");
    }
    if (!Number.isInteger(height) || height < 240 || height > 4320) {
      throw new Error("viewport.height must be an integer between 240 and 4320");
    }
  }
  if (
    options.colorScheme != null &&
    options.colorScheme !== "light" &&
    options.colorScheme !== "dark"
  ) {
    throw new Error("colorScheme must be 'light' or 'dark'");
  }
  if (
    options.includeFrames != null &&
    options.includeFrames !== "auto" &&
    typeof options.includeFrames !== "boolean"
  ) {
    throw new Error("includeFrames must be 'auto' or a boolean");
  }
  const prepared = copySchemaFormats(options);
  ensureValidFormats(prepared.formats);
  if (Array.isArray(options.actions)) {
    for (const action of options.actions) {
      if (action && typeof action === "object" && action.type === "screenshot") {
        validateScreenshotOptions(action);
      }
    }
  }
  return prepared;
}

export function ensureValidParseFormats(formats?: ParseFormatOption[]): void {
  if (!formats) return;

  let parseFormatCount = 0;
  for (const fmt of formats) {
    if (typeof fmt === "string") {
      if (fmt === "json") {
        throw new Error("json format must be an object with { type: 'json', prompt, schema }");
      }
      if ((fmt as string) === "parse") {
        throw new Error("parse format must be an object with { type: 'parse', rules }");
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
      if ((fmt as string) === "network") {
        throw new Error("parse does not support network format");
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
    if (type === "network") {
      throw new Error("parse does not support network format");
    }

    if (type === "links") {
      validateLinksFormat(fmt as LinksFormat);
      continue;
    }
    if (type === "parse") {
      parseFormatCount++;
      if (parseFormatCount > 1) {
        throw new Error("You may only specify one parse format");
      }
      validateParseFormat(fmt as ParseFormat);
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

export function ensureValidParseOptions(options: ParseOptions = {}): ParseOptions {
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
  if (raw.viewport !== undefined) {
    throw new Error("parse does not support viewport overrides");
  }
  if (raw.colorScheme !== undefined) {
    throw new Error("parse does not support colorScheme overrides");
  }
  if (raw.dismissCookies) {
    throw new Error("parse does not support dismissCookies");
  }
  if (raw.dismissPopups) {
    throw new Error("parse does not support dismissPopups");
  }
  if (raw.includeFrames !== undefined) {
    throw new Error("parse does not support includeFrames");
  }
  if (
    raw.maxAge !== undefined ||
    raw.minAge !== undefined ||
    raw.storeInCache !== undefined ||
    raw.lockdown !== undefined
  ) {
    throw new Error("parse does not support cache/index options");
  }
  if (raw.webBotAuth !== undefined) {
    throw new Error("parse does not support webBotAuth");
  }
  if (raw.proxy !== undefined && raw.proxy !== "basic" && raw.proxy !== "auto") {
    throw new Error("parse only supports proxy values of 'basic' or 'auto'");
  }

  const prepared = copySchemaFormats(options);
  ensureValidParseFormats(prepared.formats);
  return prepared;
}

