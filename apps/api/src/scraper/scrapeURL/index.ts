import type { Logger } from "winston";
import { z } from "zod";
import { config } from "../../config";
import {
  withSpan,
  setSpanAttributes,
  recordSpanException,
} from "../../lib/otel-tracer";

import {
  applyScrapeOptionsDefaults,
  scrapeOptions,
} from "../../controllers/v2/types";
import type { Document, TeamFlags } from "../../controllers/v2/types";
import type { ScrapeOptions } from "../../service/request";
import type { JsonObject, JsonValue } from "../../lib/json-types";
import { logger as _logger } from "../../lib/logger";
import type { Engine, EngineScrapeResult, FeatureFlag } from "./engines";
import {
  buildFallbackList,
  getEngineMaxReasonableTime,
  resolveCandidateEngines,
  scrapeURLWithEngine,
} from "./engines";
import { applyHandoffFeatureFlags } from "./lib/handoffFeatureFlags";
import { parseMarkdown } from "../../lib/html-to-markdown";
import { hasFormatOfType } from "../../lib/format-utils";
import { isRawBase64Only } from "./lib/markdownOptions";
import {
  ActionError,
  AddFeatureError,
  EngineError,
  NoEnginesLeftError,
  PDFAntibotError,
  PDFFetchProxyError,
  DocumentAntibotError,
  DocumentFetchProxyError,
  RemoveFeatureError,
  SiteError,
  UnsupportedFileError,
  MarkdownNotAvailableError,
  SSLError,
  PDFInsufficientTimeError,
  PDFOCRRequiredError,
  LockdownMissError,
  DNSResolutionError,
  PDFPrefetchFailed,
  DocumentPrefetchFailed,
  EngineSnipedError,
  WaterfallNextEngineSignal,
  EngineUnsuccessfulError,
  EngineTransientStatusError,
  ProxySelectionError,
  ScrapeRetryLimitError,
} from "./error";
import { ScrapeRetryTracker } from "./retryTracker";
import { executeTransformers } from "./transformers";
import { LLMRefusalError } from "./transformers/llmExtract";
import { shouldCheckRobots } from "./shouldCheckRobots";
import type { MockState } from "./lib/mock";
import { loadMock } from "./lib/mock";
import type { CostTracking } from "../../lib/cost-tracking";
import { getEngineForUrl } from "../WebScraper/utils/engine-forcing";
import { service } from "../../service";
import type { EnginePlan } from "../../service/hooks";
import {
  fetchRobotsTxt,
  createRobotsChecker,
  isUrlAllowedByRobots,
} from "../../lib/robots-txt";
import { getCrawl } from "../../lib/crawl-redis";
import type { AbortInstance } from "./lib/abortManager";
import { AbortManager, AbortManagerThrownError } from "./lib/abortManager";
import {
  abortsEngineRace,
  ActionsNotSupportedError,
  composeTimeoutProcessing,
  CrawlDenialError,
  endsEngineLoop,
  getErrorScrapeLog,
  isFormatUnavailable,
  isTransportableError,
  ScrapeJobTimeoutError,
} from "../../lib/error";
import { htmlTransform } from "./lib/removeUnwantedElements";
import { rewriteUrl } from "./lib/rewriteUrl";
import {
  DOCUMENT_EXTENSIONS,
  documentContentTypeFromExtension,
  documentExtensionFromContentType,
  documentExtensionFromUrlPath,
} from "../../lib/document-formats";
import {
  IMAGE_EXTENSIONS,
  imageContentTypeFromExtension,
  imageExtensionFromContentType,
  imageExtensionFromUrlPath,
} from "../../lib/image-formats";
import { imageOcrGate, shouldParseImages } from "../../lib/image-ocr-gate";
import type { ImageOcrGate } from "../../lib/image-ocr-gate";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { contextUsOnly, requestContext } from "../../lib/request-context";
import type { ScrapeState } from "../../service/hooks";
import type { RequestContext } from "../../service/request-context";
import { scrapeHooks, toScrapeMeta } from "./hooks";

export type ScrapeUrlResponse =
  | {
      success: true;
      document: Document;
      unsupportedFeatures?: Set<FeatureFlag>;
      exchange?: JsonObject;
      threatDecisions?: Array<unknown>;
      state?: ScrapeState;
    }
  | {
      success: false;
      error: unknown;
      threatDecisions?: Array<unknown>;
      state?: ScrapeState;
    };

export type BrowserCookie = {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
  [key: string]: JsonValue | undefined;
};

type ScrapeAbortHandle = {
  abortHandle?: NodeJS.Timeout;
  abort: AbortManager;
};

type EngineAttemptOutcome = {
  outcome: string;
  reason: string;
  expected: boolean;
};

type BuiltDocumentMetadata = Document["metadata"] & {
  provider?: JsonValue;
};

const optionLockdownSchema = z.object({ lockdown: z.boolean() });
const optionMaxAgeSchema = z.object({ maxAge: z.number() });

function getOptionLockdown(options: ScrapeOptions): boolean {
  const parsed = optionLockdownSchema.safeParse(options);
  return parsed.success && parsed.data.lockdown;
}

function getOptionMaxAge(options: ScrapeOptions): number | undefined {
  const parsed = optionMaxAgeSchema.safeParse(options);
  return parsed.success ? parsed.data.maxAge : undefined;
}

export type Meta = {
  id: string;
  needsMarkdown?: boolean;
  keepDocumentFields?: Set<string>;
  url: string;
  rewrittenUrl?: string;
  ctx: RequestContext;
  state: ScrapeState;
  options: ScrapeOptions & { skipTlsVerification: boolean };
  internalOptions: InternalOptions;
  logger: Logger;
  abort: AbortManager;
  featureFlags: Set<FeatureFlag>;
  mock: MockState | null;
  /** The Exchange provider whose access was checked when the exchange engine
   * was chosen, so the engine asks the Exchange for that same provider. */
  exchangeProviderId?: string;
  /** Whether this scrape may OCR raster images: the request's parsers
   * include `image` (the default; a parse upload of an image always counts)
   * and the deployment has image OCR switched on with FirePDF configured.
   * Consulted by the browser handoff, the image engine and the index. */
  imageOcrEnabled: ImageOcrGate;
  pdfPrefetch:
    | {
        filePath: string;
        url?: string;
        status: number;
        proxyUsed: "basic" | "stealth";
        contentType?: string;
        /** Set when the file came from a browser handoff (inline bytes), with
         * the body length the response declared, so the pdf engine can tell
         * a capture that stopped short and download the file again. */
        handoff?: { contentLength?: number };
        /** Set when fire-engine handed the file off by GCS reference (large
         * PDFs): the object it uploaded, so the FirePDF by-reference path
         * can server-side copy it instead of re-uploading the bytes. The
         * local filePath is still materialized (sniffing and page-count
         * detection need bytes on disk). */
        gcsReference?: {
          uri: string;
          sha256?: string;
          sizeBytes?: number;
          /** int64 as the SDK's string form — never rounded through a JS
           * number. */
          generation?: string;
        };
      }
    | null
    | undefined; // undefined: no prefetch yet, null: prefetch came back empty
  // (null is preserved through the retry loop's AddFeatureError handler so
  // antibot/proxy-failure handling can tell "never attempted" apart from
  // "attempted, browser delivered no file")
  /** Live state of a by-reference FirePDF job (large PDFs) this scrape
   * submitted or adopted. Such jobs outlive an abandoned scrape BY
   * DESIGN (see fire-pdf/async.ts's cancel policy), so a SCRAPE_TIMEOUT
   * uses this to tell the caller processing continues and when a retry
   * of the same URL will pick up the finished result.
   *
   * Shaped as a mutable container (like `threatDecisions`) on purpose:
   * engine dispatch and the pdf engine hand out SPREAD COPIES of meta,
   * and only the shared inner object makes writes from those copies
   * visible to the outer timeout handler here. Set by fire-pdf/async.ts;
   * `current` is cleared when the job reaches a terminal state within
   * this scrape's lifetime. */
  largePdfProcessing?: {
    current?: {
      jobScrapeId: string;
      pagesEstimate?: number;
      submittedAtMs: number;
      jobDeadlineAtMs?: number;
      lastStatus: "queued" | "published" | "running";
      /** fire-pdf's live remaining estimate from the last poll that
       * carried one, with its observation time — one atomic datum,
       * preferred over the static per-page math when composing the
       * timeout message. */
      serverEstimate?: { remainingMs: number; observedAtMs: number };
    };
  };
  documentPrefetch:
    | {
        filePath: string;
        url?: string;
        status: number;
        proxyUsed: "basic" | "stealth";
        contentType?: string;
      }
    | null
    | undefined; // undefined: no prefetch yet, null: prefetch came back empty
  // (null preserved through the retry loop, same as pdfPrefetch)
  /** Raster image handed off by the browser engine for OCR (see
   * engines/image). Same shape and null/undefined semantics as
   * documentPrefetch. */
  imagePrefetch:
    | {
        filePath: string;
        url?: string;
        status: number;
        proxyUsed: "basic" | "stealth";
        contentType?: string;
      }
    | null
    | undefined;
  fetchPrefetch:
    | {
        url?: string;
        status: number;
        bodyBuffer: Buffer;
        proxyUsed: "basic" | "stealth";
        contentType?: string;
      }
    | null
    | undefined; // undefined: no prefetch yet, null: prefetch came back empty
  costTracking: CostTracking;
  winnerEngine?: Engine;
  /** The `raw-` content-cache key of the PDF this scrape looked up through
   * the fire-pdf cache service, stored with the URL index entry so a later
   * index hit can ask whether fire-pdf holds a newer parse. A holder shared
   * by reference, because engines run on a copy of meta. */
  firePdfCacheKey?: { current?: string };
  abortHandle?: NodeJS.Timeout;
  threatDecisions: Array<unknown>;
};

function buildFeatureFlags(
  url: string,
  options: ScrapeOptions,
  internalOptions: InternalOptions,
  imageOcrEnabled: boolean,
): Set<FeatureFlag> {
  const flags: Set<FeatureFlag> = new Set();

  if (getOptionLockdown(options)) {
    return flags;
  }

  if (options.actions !== undefined && options.actions.length > 0) {
    flags.add("actions");
  }

  if (hasFormatOfType(options.formats, "screenshot")) {
    if (hasFormatOfType(options.formats, "screenshot")?.fullPage) {
      flags.add("screenshot@fullScreen");
    } else {
      flags.add("screenshot");
    }
  }

  if (typeof options.waitFor === "string") {
    flags.add("waitFor");
    flags.add("waitForSelector");
  } else if (options.waitFor !== 0) {
    flags.add("waitFor");
  }

  if (internalOptions.atsv) {
    flags.add("atsv");
  }

  if (options.location) {
    flags.add("location");
  }

  if (options.mobile) {
    flags.add("mobile");
  }

  if (options.viewport !== undefined) {
    flags.add("viewport");
  }

  if (options.colorScheme !== undefined) {
    flags.add("colorScheme");
  }

  if (options.dismissCookies === true || options.dismissPopups === true) {
    flags.add("dismissOverlays");
  }

  if (options.includeFrames !== undefined) {
    flags.add("includeFrames");
  }

  if (options.skipTlsVerification) {
    flags.add("skipTlsVerification");
  }

  if (options.fastMode) {
    flags.add("useFastMode");
  }

  if (
    (options.proxy as string) === "stealth" ||
    (options.proxy as string) === "enhanced"
  ) {
    flags.add("stealthProxy");
  }

  const urlO = new URL(url);
  const lowerPath = urlO.pathname.toLowerCase();

  // Check for document types first (they take precedence over PDF)
  if (documentExtensionFromUrlPath(lowerPath) !== null) {
    flags.add("document");
  } else if (lowerPath.endsWith(".pdf") || lowerPath.includes(".pdf/")) {
    // Only add PDF flag if it's not a document
    flags.add("pdf");
  } else if (imageExtensionFromUrlPath(lowerPath) !== null && imageOcrEnabled) {
    // Raster images are OCR'd through FirePDF when the request's parsers
    // include `image` (the default) and the deployment has image OCR on (see
    // engines/image and lib/image-ocr-gate). Everything else stays on the
    // ordinary waterfall and fails as an unsupported file, exactly as before.
    flags.add("image");
  }

  if (hasFormatOfType(options.formats, "network")) {
    flags.add("network");
  }

  if (options.blockAds === false) {
    flags.add("disableAdblock");
  }

  return flags;
}

// The meta object contains all required information to perform a scrape.
// For example, the scrape ID, URL, options, feature flags, logs that occur while scraping.
// The meta object is usually immutable, except for the logs array, and in edge cases (e.g. a new feature is suddenly required)
// Having a meta object that is treated as immutable helps the code stay clean and easily tracable,
// while also retaining the benefits that WebScraper had from its OOP design.
const HTML_EXTENSIONS = new Set([".html", ".htm", ".xhtml"]);

async function writeUploadedFileToTemp(
  uploadedFilename: string,
  uploadedBuffer: Buffer,
  fallbackExtension: string,
): Promise<string> {
  const ext = path.extname(uploadedFilename).toLowerCase() || fallbackExtension;
  const safeExt = ext.startsWith(".") ? ext : `.${ext}`;
  const tempFilePath = path.join(
    tmpdir(),
    `parse-upload-${randomUUID()}${safeExt}`,
  );
  await writeFile(tempFilePath, uploadedBuffer);
  return tempFilePath;
}

function isPdfUpload(filename: string, contentType?: string): boolean {
  const ext = path.extname(filename).toLowerCase();
  const normalizedType = contentType?.toLowerCase() ?? "";
  return (
    ext === ".pdf" ||
    normalizedType === "application/pdf" ||
    normalizedType.startsWith("application/pdf;")
  );
}

function isDocumentUpload(filename: string, contentType?: string): boolean {
  const ext = path.extname(filename).toLowerCase();
  return (
    DOCUMENT_EXTENSIONS.has(ext) ||
    documentExtensionFromContentType(contentType) !== null
  );
}

function isImageUpload(filename: string, contentType?: string): boolean {
  const ext = path.extname(filename).toLowerCase();
  return (
    IMAGE_EXTENSIONS.has(ext) ||
    imageExtensionFromContentType(contentType) !== null
  );
}

function isHtmlUpload(filename: string, contentType?: string): boolean {
  const ext = path.extname(filename).toLowerCase();
  const normalizedType = contentType?.toLowerCase() ?? "";
  return (
    HTML_EXTENSIONS.has(ext) ||
    normalizedType.includes("text/html") ||
    normalizedType.includes("application/xhtml+xml")
  );
}

function createScrapeAbort(
  externalAbort: AbortInstance | undefined,
  timeout: number | undefined,
): ScrapeAbortHandle {
  const abortController = new AbortController();
  let abortHandle: NodeJS.Timeout | undefined;
  if (timeout !== undefined) {
    if (timeout <= 0) {
      abortController.abort(new ScrapeJobTimeoutError());
    } else {
      abortHandle = setTimeout(
        () => abortController.abort(new ScrapeJobTimeoutError()),
        timeout,
      );
    }
  }
  return {
    abortHandle,
    abort: new AbortManager(
      externalAbort,
      timeout !== undefined
        ? {
            signal: abortController.signal,
            tier: "scrape",
            timesOutAt: new Date(Date.now() + Math.max(0, timeout)),
            throwable() {
              return new ScrapeJobTimeoutError();
            },
          }
        : undefined,
    ),
  };
}

async function buildMetaObject(
  id: string,
  url: string,
  options: ScrapeOptions,
  internalOptions: InternalOptions,
  costTracking: CostTracking,
): Promise<Meta> {
  if (internalOptions.forceEngine === undefined) {
    const forcedEngine = getEngineForUrl(url);
    if (forcedEngine !== undefined) {
      internalOptions = Object.assign(internalOptions, {
        forceEngine: forcedEngine,
      });
    }
  }

  const logger = _logger.child({
    module: "ScrapeURL",
    scrapeId: id,
    scrapeURL: url,
    zeroDataRetention: internalOptions.zeroDataRetention,
    teamId: internalOptions.teamId,
    team_id: internalOptions.teamId,
    crawlId: internalOptions.crawlId,
  });

  const { abortHandle, abort } = createScrapeAbort(
    internalOptions.externalAbort,
    options.timeout,
  );

  let pdfPrefetch: Meta["pdfPrefetch"] = undefined;
  let documentPrefetch: Meta["documentPrefetch"] = undefined;
  let imagePrefetch: Meta["imagePrefetch"] = undefined;
  let fetchPrefetch: Meta["fetchPrefetch"] = undefined;

  if (internalOptions.uploadedFile) {
    const { filename, buffer, contentType } = internalOptions.uploadedFile;
    const prefetchUrl = rewriteUrl(url) ?? url;

    if (isPdfUpload(filename, contentType)) {
      const filePath = await writeUploadedFileToTemp(filename, buffer, ".pdf");
      pdfPrefetch = {
        filePath,
        status: 200,
        url: prefetchUrl,
        proxyUsed: "basic",
        contentType: contentType || "application/pdf",
      };
    } else if (isDocumentUpload(filename, contentType)) {
      const ext = path.extname(filename).toLowerCase();
      const fallbackExtension =
        ext && DOCUMENT_EXTENSIONS.has(ext) ? ext : ".docx";
      const filePath = await writeUploadedFileToTemp(
        filename,
        buffer,
        fallbackExtension,
      );
      documentPrefetch = {
        filePath,
        status: 200,
        url: prefetchUrl,
        proxyUsed: "basic",
        contentType:
          contentType ||
          documentContentTypeFromExtension(fallbackExtension) ||
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      };
    } else if (isImageUpload(filename, contentType)) {
      const ext = path.extname(filename).toLowerCase();
      const fallbackExtension =
        ext && IMAGE_EXTENSIONS.has(ext)
          ? ext
          : (imageExtensionFromContentType(contentType) ?? ".png");
      const filePath = await writeUploadedFileToTemp(
        filename,
        buffer,
        fallbackExtension,
      );
      imagePrefetch = {
        filePath,
        status: 200,
        url: prefetchUrl,
        proxyUsed: "basic",
        contentType:
          contentType ||
          imageContentTypeFromExtension(fallbackExtension) ||
          "image/png",
      };
    } else if (isHtmlUpload(filename, contentType)) {
      fetchPrefetch = {
        url: prefetchUrl,
        status: 200,
        bodyBuffer: buffer,
        proxyUsed: "basic",
        contentType: contentType || "text/html; charset=utf-8",
      };
    } else {
      throw new UnsupportedFileError(
        contentType || path.extname(filename) || "unknown",
      );
    }
  }

  const effectiveOptions = applyScrapeOptionsDefaults(options);
  // Image OCR follows the parsers option: on by default, off when the caller
  // sends a list without `image`. A parse upload of an image is a request to
  // parse that file, so it counts regardless. The deployment switch sits
  // behind this.
  const imageOcrEnabled = imageOcrGate(
    shouldParseImages(effectiveOptions.parsers) ||
      internalOptions.uploadedFile?.kind === "image",
  );
  // Only an image-extension URL needs the answer up front; everything else
  // consults the gate on an image handoff, if one ever happens.
  const imageOcrForUrl =
    imageExtensionFromUrlPath(new URL(url).pathname) !== null &&
    (await imageOcrEnabled());

  const ctx = internalOptions.ctx
    ? internalOptions.ctx.flags === undefined &&
      internalOptions.teamFlags !== undefined
      ? { ...internalOptions.ctx, flags: internalOptions.teamFlags }
      : internalOptions.ctx
    : requestContext({
        teamId: internalOptions.teamId,
        zeroDataRetention: internalOptions.zeroDataRetention,
        flags: internalOptions.teamFlags,
        orgId: internalOptions.orgId,
      });

  return {
    id,
    url,
    rewrittenUrl: rewriteUrl(url),
    ctx,
    state: {},
    options: effectiveOptions,
    internalOptions,
    logger,
    abortHandle,
    abort,
    featureFlags: buildFeatureFlags(
      url,
      effectiveOptions,
      internalOptions,
      imageOcrForUrl,
    ),
    mock:
      options.useMock !== undefined
        ? await loadMock(options.useMock, _logger)
        : null,
    pdfPrefetch,
    documentPrefetch,
    imagePrefetch,
    fetchPrefetch,
    imageOcrEnabled,
    costTracking,
    threatDecisions: [],
    firePdfCacheKey: {},
    largePdfProcessing: {},
  };
}

export type InternalOptions = {
  teamId: string;
  crawlId?: string;
  origin?: string;
  ctx?: RequestContext;

  priority?: number; // Passed along to fire-engine
  forceEngine?: Engine | Array<Engine>;
  /**
   * Sitemap fetch strategy hint for `scrape.engines.select` hooks when
   * `teamId === "sitemap"`: `"direct"` for plain HTTP fetch, `"http"` for
   * lightweight HTTP clients, or `"full"` to allow browser fallback.
   */
  sitemapFetch?: "direct" | "http" | "full";
  atsv?: boolean; // anti-bot solver, beta

  v0CrawlOnlyUrls?: boolean;
  v0DisableJsDom?: boolean;
  disableSmartWaitCache?: boolean; // Passed along to fire-engine
  externalAbort?: AbortInstance;
  urlInvisibleInCurrentCrawl?: boolean;
  unnormalizedSourceURL?: string;

  saveScrapeResultToGCS?: boolean; // Passed along to fire-engine
  bypassBilling?: boolean;
  zeroDataRetention?: boolean;
  /** Asks third-party data providers to leave personal email addresses and
   * personal phone numbers out of their records; work emails are unaffected. */
  workContactOnly?: boolean;
  /** null: the team has no flags. Absent: not snapshotted, so a check that
   * must fail closed treats the org as unresolved. */
  teamFlags?: TeamFlags | null;
  /** Team's org, snapshotted from the request ACUC at acceptance (same
   * pattern as teamFlags). Rides the job payload so org-scoped blocklist
   * checks work without re-fetching the chunk. Required so a payload
   * builder cannot silently omit the org and skip org-scoped enforcement;
   * pass null when the caller genuinely has no org (internal/system work). */
  orgId: string | null;
  /** Team's sold concurrency, snapshotted from the request ACUC at
   * acceptance (same pattern as teamFlags). Rides the job payload so
   * downstream engines (FirePDF async account context) never re-fetch. */
  teamConcurrency?: number | null;

  /**
   * Effective threat protection policy for this scrape, resolved at the
   * controller layer (org config + per-request override). When set (and mode
   * is not "off"), the target domain is checked before any engine work, and
   * redirect destinations are re-checked. Absent => zero enforcement overhead.
   */
  threatProtection?: unknown;

  safeMode?: unknown;
  /** Set when a request legitimately opted out of Safe Mode at the controller
   * (allowBypassSafeMode + safeMode:false). Tells the worker backstop NOT to
   * re-resolve safe mode from teamFlags — otherwise the bypass would be undone. */
  safeModeBypassed?: boolean;

  v1JSONSystemPrompt?: string;
  v1OriginalFormat?: "extract" | "json"; // Track original v1 format for backward compatibility

  /** Attributes the JSON extraction's LLM calls to the feature that asked for
   * the scrape (e.g. a search monitor's judge): replaces the functionId root
   * and adds span metadata. Such a call never gets the default grounding
   * system prompt. */
  llmTelemetry?: { functionId: string; metadata: Record<string, string> };

  isPreCrawl?: boolean; // Whether this scrape is part of a precrawl job
  agentIndexOnly?: boolean; // Pre-confirmation agent key: serve from index only, never touch web/Fire Engine
  isParse?: boolean; // Whether this scrape originated from /v2/parse
  uploadedFile?: {
    buffer: Buffer;
    filename: string;
    contentType?: string;
    kind?: "html" | "pdf" | "document" | "image";
  };
};

type EngineScrapeResultWithContext = {
  engine: Engine;
  unsupportedFeatures: Set<FeatureFlag>;
  result: EngineScrapeResult;
};

const MAX_HTML_SIZE_FOR_MARKDOWN_CHECK = 300 * 1024; // 300KB

const TRANSIENT_STATUS_CODES = new Set([500, 502, 503, 504]);

function isCacheEngine(engine: Engine): boolean {
  return service.engines.get(engine)?.cache === true;
}

function engineAttemptOutcome(error: unknown): EngineAttemptOutcome {
  const inner =
    error instanceof AbortManagerThrownError ? error.inner : undefined;
  const source = inner instanceof Error ? inner : error;
  const reason =
    source instanceof Error
      ? source.name !== "Error"
        ? source.name
        : source.constructor.name
      : typeof source;

  if (error instanceof EngineUnsuccessfulError) {
    return { outcome: "unsuccessful", reason, expected: true };
  }
  if (
    error instanceof EngineSnipedError ||
    inner instanceof EngineSnipedError
  ) {
    return { outcome: "cancelled", reason, expected: true };
  }
  if (error instanceof AbortManagerThrownError) {
    return {
      outcome: "timeout",
      reason: reason + ":" + error.tier,
      expected: true,
    };
  }
  if (error instanceof AddFeatureError || error instanceof RemoveFeatureError) {
    return { outcome: "retry_with_features", reason, expected: true };
  }
  return {
    outcome: "error",
    reason,
    expected: error instanceof EngineError,
  };
}

async function scrapeURLLoopIter(
  meta: Meta,
  engine: Engine,
  attempt: number,
  snipeAbort: AbortInstance,
): Promise<EngineScrapeResult> {
  const settled = await withSpan(
    "scrape.engine_attempt",
    async span => {
      try {
        const result = await scrapeURLLoopIterInner(
          meta,
          engine,
          attempt,
          snipeAbort,
          statusCode =>
            setSpanAttributes(span, { "engine.status_code": statusCode }),
        );
        setSpanAttributes(span, { "engine.outcome": "success" });
        return { ok: true as const, result };
      } catch (error: unknown) {
        const { outcome, reason, expected } = engineAttemptOutcome(error);
        setSpanAttributes(span, {
          "engine.outcome": outcome,
          "engine.fallback_reason": reason,
        });
        if (!expected) {
          recordSpanException(span, error);
        }
        return { ok: false as const, error };
      }
    },
    { attributes: { "engine.name": engine, "engine.attempt": attempt } },
  );

  if (!settled.ok) {
    throw settled.error;
  }
  return settled.result;
}

async function scrapeURLLoopIterInner(
  meta: Meta,
  engine: Engine,
  attempt: number,
  snipeAbort: AbortInstance,
  onStatusCode: (statusCode: number) => void,
): Promise<EngineScrapeResult> {
  const abort = meta.abort.child(snipeAbort);
  try {
    const engineResult = await scrapeURLWithEngine(
      {
        ...meta,
        abort,
      },
      engine,
    );
    onStatusCode(engineResult.statusCode);

    const hasMarkdown = hasFormatOfType(meta.options.formats, "markdown");
    const hasJson = hasFormatOfType(meta.options.formats, "json");
    const hasSummary = hasFormatOfType(meta.options.formats, "summary");
    const hasQuestion = hasFormatOfType(meta.options.formats, "question");
    const hasQuery = hasFormatOfType(meta.options.formats, "query");
    const hasRawBase64 = hasFormatOfType(meta.options.formats, "rawBase64");
    const rawBase64Only = isRawBase64Only(meta.options.formats);
    const hasNetwork = hasFormatOfType(meta.options.formats, "network");
    const isNetworkOnly =
      hasNetwork !== undefined &&
      !meta.needsMarkdown &&
      meta.options.formats.every(f => f.type === "network");
    const needsMarkdown =
      meta.needsMarkdown ||
      hasMarkdown ||
      hasJson ||
      hasSummary ||
      hasQuestion ||
      hasQuery;

    let checkMarkdown: string;
    const htmlSize = engineResult.html?.length ?? 0;
    const shouldSkipMarkdownCheck = htmlSize > MAX_HTML_SIZE_FOR_MARKDOWN_CHECK;

    if (rawBase64Only) {
      checkMarkdown = engineResult.rawBase64 !== undefined ? "rawBase64" : "";
    } else if (
      meta.internalOptions.teamId === "sitemap" ||
      meta.internalOptions.teamId === "robots-txt"
    ) {
      checkMarkdown = engineResult.html?.trim() ?? "";
    } else if (!needsMarkdown) {
      checkMarkdown = engineResult.html?.trim() ?? "";
    } else if (shouldSkipMarkdownCheck) {
      // Skip markdown conversion for large HTML to avoid slowdowns
      meta.logger.debug(
        "Skipping markdown conversion for quality check due to large HTML size",
        {
          htmlSize,
          threshold: MAX_HTML_SIZE_FOR_MARKDOWN_CHECK,
        },
      );
      checkMarkdown = engineResult.html?.trim() ?? "";
    } else if (engineResult.markdown?.trim()) {
      checkMarkdown = engineResult.markdown.trim();
    } else {
      const requestId = meta.id || meta.internalOptions.crawlId;
      const zeroDataRetention = meta.internalOptions.zeroDataRetention;
      checkMarkdown = await parseMarkdown(
        await htmlTransform(
          engineResult.html,
          meta.url,
          scrapeOptions.parse({ onlyMainContent: true }),
        ),
        { logger: meta.logger, requestId, zeroDataRetention },
      );

      if (checkMarkdown.trim().length === 0) {
        checkMarkdown = await parseMarkdown(
          await htmlTransform(
            engineResult.html,
            meta.url,
            scrapeOptions.parse({ onlyMainContent: false }),
          ),
          { logger: meta.logger, requestId, zeroDataRetention },
        );
      }
    }

    // Success factors
    const isLongEnough = checkMarkdown.trim().length > 0;
    const isGoodStatusCode =
      (engineResult.statusCode >= 200 && engineResult.statusCode < 300) ||
      engineResult.statusCode === 304;
    const hasNoPageError = engineResult.error === undefined;
    const allowsEmptyContent =
      service.engines.get(engine)?.allowEmptyContent === true &&
      isGoodStatusCode &&
      hasNoPageError;
    const hasRequiredOutput = rawBase64Only
      ? engineResult.rawBase64 !== undefined
      : isNetworkOnly
        ? engineResult.network !== undefined
        : hasRawBase64
          ? engineResult.rawBase64 !== undefined &&
            (allowsEmptyContent ||
              isLongEnough ||
              !isGoodStatusCode ||
              engineResult.statusCode === 204)
          : allowsEmptyContent || isLongEnough || !isGoodStatusCode;
    const isLikelyProxyError = [401, 403, 429].includes(
      engineResult.statusCode,
    );

    if (
      isLikelyProxyError &&
      meta.options.proxy === "auto" &&
      !meta.featureFlags.has("stealthProxy")
    ) {
      meta.logger.info(
        "Scrape via " +
          engine +
          " deemed unsuccessful due to proxy inadequacy. Adding stealthProxy flag.",
        {
          factors: { isLongEnough, isGoodStatusCode, hasNoPageError },
          statusCode: engineResult.statusCode,
          length: engineResult.html?.trim().length ?? 0,
        },
      );
      throw new AddFeatureError(["stealthProxy"]);
    }

    if (
      attempt === 1 &&
      TRANSIENT_STATUS_CODES.has(engineResult.statusCode) &&
      !isCacheEngine(engine)
    ) {
      meta.logger.info(
        "Scrape got a transient server error. Trying the next engine.",
        { engine, statusCode: engineResult.statusCode },
      );
      throw new EngineTransientStatusError(engine, engineResult);
    }

    // NOTE: TODO: what to do when status code is bad is tough...
    // we cannot just rely on text because error messages can be brief and not hit the limit
    // should we just use all the fallbacks and pick the one with the longest text? - mogery
    if (hasRequiredOutput) {
      meta.logger.info("Scrape via " + engine + " deemed successful.", {
        factors: {
          isLongEnough,
          isGoodStatusCode,
          hasNoPageError,
          allowsEmptyContent,
        },
      });
      return engineResult;
    } else {
      meta.logger.warn("Scrape via " + engine + " deemed unsuccessful.", {
        factors: { isLongEnough, isGoodStatusCode, hasNoPageError },
        length: engineResult.html?.trim().length ?? 0,
      });
      throw new EngineUnsuccessfulError(engine);
    }
  } finally {
    abort?.dispose();
  }
}

class WrappedEngineError extends Error {
  name = "WrappedEngineError";
  public engine: Engine;
  public error: unknown;

  constructor(engine: Engine, error: unknown) {
    super("WrappedEngineError");
    this.engine = engine;
    this.error = error;
  }
}

async function scrapeURLLoop(meta: Meta): Promise<ScrapeUrlResponse> {
  return withSpan("scrape.engine_loop", async span => {
    meta.logger.info(
      `Scraping URL ${JSON.stringify(meta.rewrittenUrl ?? meta.url)}...`,
    );

    setSpanAttributes(span, {
      "engine.url": meta.rewrittenUrl ?? meta.url,
      "engine.features": Array.from(meta.featureFlags).join(","),
    });

    // TODO: handle sitemap data, see WebScraper/index.ts:280
    // TODO: ScrapeEvents

    const fallbackList = await buildFallbackList(meta);

    // Check if actions are requested but no engines support them.
    // Skip when the content was already prefetched (a browser engine already
    // ran the actions and downloaded the file); the re-run only needs the
    // document/pdf engine to parse it, which does not support actions.
    // Skip when a browser engine already ran the actions — i.e. any
    // prefetch state exists, including the null sentinel (browser ran,
    // delivered no file): the re-run only needs the pdf/document engine
    // to parse the file, and the actions check must not preempt the
    // antibot/proxy recovery paths below with a misleading
    // ActionsNotSupportedError after the actions already executed.
    if (
      meta.featureFlags.has("actions") &&
      meta.pdfPrefetch === undefined &&
      meta.documentPrefetch === undefined &&
      meta.imagePrefetch === undefined
    ) {
      if (
        fallbackList.length === 0 ||
        fallbackList.every(engine => engine.unsupportedFeatures.has("actions"))
      ) {
        throw new ActionsNotSupportedError(
          "Actions are not supported by any available engines. Actions require Fire Engine (fire-engine) to be enabled.",
        );
      }
    }

    setSpanAttributes(span, {
      "engine.fallback_list": fallbackList.map(f => f.engine).join(","),
    });

    const snipeAbortController = new AbortController();
    const snipeAbort: AbortInstance = {
      signal: snipeAbortController.signal,
      tier: "engine",
      throwable() {
        return new EngineSnipedError();
      },
    };

    type EngineBundlePromise = {
      engine: Engine;
      unsupportedFeatures: Set<FeatureFlag>;
      promise: Promise<EngineScrapeResultWithContext>;
    };

    const remainingEngines = [...fallbackList];
    let enginePromises: Array<EngineBundlePromise> = [];
    const enginesAttempted: Array<Engine> = [];
    let transientResult: EngineScrapeResultWithContext | null = null;

    meta.abort.throwIfAborted();

    let result: EngineScrapeResultWithContext | null = null;

    try {
      while (remainingEngines.length > 0) {
        const nextEngine = remainingEngines.shift();
        if (!nextEngine) {
          break;
        }
        const { engine, unsupportedFeatures } = nextEngine;
        enginesAttempted.push(engine);
        const attempt = enginesAttempted.length;

        const waitUntilWaterfall =
          getEngineMaxReasonableTime(meta, engine) +
          config.SCRAPEURL_ENGINE_WATERFALL_DELAY_MS;

        if (
          !Number.isFinite(waitUntilWaterfall) ||
          Number.isNaN(waitUntilWaterfall) ||
          waitUntilWaterfall <= 0
        ) {
          meta.logger.warn("Invalid waitUntilWaterfall value", {
            waitUntilWaterfall,
            timeout: meta.options.timeout,
            actions: !!meta.options.actions,
            hasJson: !!meta.options.formats?.find(x => x.type === "json"),
            remainingEngines: remainingEngines.length,
          });
        }

        meta.logger.info("Scraping via " + engine + "...", {
          waitUntilWaterfall,
        });

        enginePromises.push({
          engine,
          unsupportedFeatures,
          promise: (async () => {
            try {
              return {
                engine,
                unsupportedFeatures,
                result: await scrapeURLLoopIter(
                  meta,
                  engine,
                  attempt,
                  snipeAbort,
                ),
              };
            } catch (error: unknown) {
              throw new WrappedEngineError(engine, error);
            }
          })(),
        });

        while (true) {
          const timeouts: Array<NodeJS.Timeout> = [];
          try {
            result = await Promise.race([
              ...enginePromises.map(x => x.promise),
              ...(remainingEngines.length > 0
                ? [
                    new Promise<EngineScrapeResultWithContext>((_, reject) => {
                      timeouts.push(
                        setTimeout(() => {
                          reject(new WaterfallNextEngineSignal());
                        }, waitUntilWaterfall),
                      );
                    }),
                  ]
                : []),
              new Promise<EngineScrapeResultWithContext>((_, reject) => {
                timeouts.push(
                  setTimeout(() => {
                    try {
                      meta.abort.throwIfAborted();

                      // Fallback error if above doesn't throw
                      const usingDefaultTimeout =
                        meta.abort.scrapeTimeout() === undefined;
                      throw new ScrapeJobTimeoutError(
                        usingDefaultTimeout
                          ? "Scrape timed out due to maximum length of 5 minutes"
                          : "Scrape timed out",
                      );
                    } catch (error: unknown) {
                      reject(error);
                    }
                  }, meta.abort.scrapeTimeout() ?? 300_000),
                );
              }),
            ]);
            break;
          } catch (error: unknown) {
            if (error instanceof WrappedEngineError) {
              if (error.error instanceof EngineTransientStatusError) {
                const bundle = enginePromises.find(
                  x => x.engine === error.engine,
                );
                transientResult = {
                  engine: error.engine,
                  unsupportedFeatures: bundle?.unsupportedFeatures ?? new Set(),
                  result: error.error.result,
                };
              }
              if (abortsEngineRace(error.error)) {
                // Another engine or exit doesn't get past it either (the engine
                // has logged the block); end the scrape the usual way instead of
                // trying them, and stop the engines still racing.
                snipeAbortController.abort();
                setSpanAttributes(span, {
                  "engine.no_engines_left": true,
                  "engine.engines_attempted": enginesAttempted.join(","),
                });
                throw new NoEnginesLeftError(enginesAttempted);
              }
              const hooks = scrapeHooks();
              let nextPlan: EnginePlan | undefined;
              let handledByFallbackHook = false;

              if (
                endsEngineLoop(error.error) &&
                hooks?.has("scrape.engine.fallback")
              ) {
                nextPlan = await hooks.transform(
                  "scrape.engine.fallback",
                  { candidates: remainingEngines.map(entry => entry.engine) },
                  {
                    ...toScrapeMeta(meta),
                    failed: error.engine,
                    error: error.error,
                  },
                );
                handledByFallbackHook = nextPlan.continueWaterfall === true;
              }

              if (error.error instanceof EngineError) {
                meta.logger.warn(error.error.formatEngineLog(error.engine), {
                  error: error.error,
                });
              } else if (error.error instanceof EngineUnsuccessfulError) {
                // Deliberately silent. An engine declining the page is a normal
                // waterfall outcome and is already recorded elsewhere: the
                // success-factor check logs "deemed unsuccessful" with its reasoning,
                // and engines that recognise the body as none of their business
                // (pdf/document finding HTML) are preceded by "Scraping via X...".
                // Logging again only duplicated that, ~48k lines/hour across all
                // engines. Recognised here purely so it doesn't fall through to the
                // catch-all branch and get reported as an unexpected error.
              } else if (endsEngineLoop(error.error)) {
                if (!handledByFallbackHook) {
                  throw error.error;
                }
                meta.logger.warn(
                  "Engine " +
                    error.engine +
                    " failed with terminal error; continuing waterfall per fallback hook.",
                  { error: error.error },
                );
              } else if (error.error instanceof LLMRefusalError) {
                meta.logger.warn("LLM refusal encountered", {
                  error: error.error,
                });
                throw error.error;
              } else if (error.error instanceof AbortManagerThrownError) {
                if (error.error.tier === "engine") {
                  meta.logger.warn(
                    "Engine " + error.engine + " timed out while scraping.",
                    { error: error.error },
                  );
                } else {
                  throw error.error;
                }
              } else {
                meta.logger.warn(
                  "An unexpected error happened while scraping with " +
                    error.engine +
                    ".",
                  { error },
                );
              }

              // Filter out the failed engine
              enginePromises = enginePromises.filter(
                x => x.engine !== error.engine,
              );

              if (hooks?.has("scrape.engine.fallback")) {
                const existing = new Map(
                  [...fallbackList, ...remainingEngines].map(entry => [
                    entry.engine,
                    entry,
                  ]),
                );
                const resolvedPlan =
                  nextPlan ??
                  (await hooks.transform(
                    "scrape.engine.fallback",
                    { candidates: remainingEngines.map(entry => entry.engine) },
                    {
                      ...toScrapeMeta(meta),
                      failed: error.engine,
                      error: error.error,
                    },
                  ));
                const attempted = new Set<Engine>([
                  ...enginesAttempted,
                  ...enginePromises.map(x => x.engine),
                ]);
                const eligibleCandidates = resolvedPlan.candidates.filter(
                  engine => !attempted.has(engine),
                );
                const resolved = resolveCandidateEngines(
                  meta,
                  eligibleCandidates,
                  existing,
                  {
                    suppressUnsupportedWarnings:
                      resolvedPlan.suppressUnsupportedWarnings,
                  },
                );
                remainingEngines.splice(
                  0,
                  remainingEngines.length,
                  ...resolved,
                );
                const attemptedEntries = fallbackList.filter(entry =>
                  attempted.has(entry.engine),
                );
                fallbackList.splice(
                  0,
                  fallbackList.length,
                  ...attemptedEntries,
                  ...resolved,
                );
              }

              // If we don't have any engines waterfalled, let's waterfall the next engine
              if (enginePromises.length === 0) {
                break;
              }

              // Otherwise, just keep racing
            } else if (
              error instanceof AddFeatureError ||
              error instanceof RemoveFeatureError
            ) {
              throw error;
            } else if (error instanceof WaterfallNextEngineSignal) {
              // It's time to waterfall the next engine
              break;
            } else if (error instanceof ScrapeJobTimeoutError) {
              throw error;
            } else if (error instanceof AbortManagerThrownError) {
              if (error.tier === "engine") {
                meta.logger.warn(
                  "Engine-scoped timeout error received here. Weird!",
                  { error },
                );
              }

              throw error;
            } else {
              meta.logger.warn("Unexpected error while racing engines", {
                error,
              });
              throw error;
            }
          } finally {
            for (const to of timeouts) {
              clearTimeout(to);
            }
          }
        }

        if (result === null) {
          meta.logger.info("Waterfalling to next engine...", {
            waitUntilWaterfall,
          });
        } else {
          break;
        }
      }
    } catch (error: unknown) {
      if (
        transientResult === null ||
        error instanceof AddFeatureError ||
        error instanceof RemoveFeatureError ||
        error instanceof ScrapeJobTimeoutError ||
        error instanceof AbortManagerThrownError
      ) {
        throw error;
      }
      result = transientResult;
    } finally {
      if (enginesAttempted.some(isCacheEngine)) {
        setSpanAttributes(span, {
          "engine.cache_hit": result !== null && isCacheEngine(result.engine),
        });
      }
    }
    snipeAbortController.abort();

    if (result === null && transientResult !== null) {
      result = transientResult;
    }

    if (result === null) {
      setSpanAttributes(span, {
        "engine.no_engines_left": true,
        "engine.engines_attempted": enginesAttempted.join(","),
      });
      if (getOptionLockdown(meta.options)) {
        throw new LockdownMissError();
      }
      throw new NoEnginesLeftError(fallbackList.map(x => x.engine));
    }

    // Set winner engine attributes
    setSpanAttributes(span, {
      "engine.winner": result.engine,
      "engine.engines_attempted": enginesAttempted.join(","),
      "engine.unsupported_features":
        result.unsupportedFeatures.size > 0
          ? Array.from(result.unsupportedFeatures).join(",")
          : undefined,
    });

    meta.winnerEngine = result.engine;
    let engineResult: EngineScrapeResult = result.result;

    const hooks = scrapeHooks();
    if (hooks?.has("scrape.fetched")) {
      engineResult = await hooks.transform(
        "scrape.fetched",
        engineResult,
        toScrapeMeta(meta),
      );
    }

    const metadata: BuiltDocumentMetadata = {
      sourceURL: meta.internalOptions.unnormalizedSourceURL ?? meta.url,
      url: engineResult.url,
      statusCode: engineResult.statusCode,
      error: engineResult.error,
      numPages: engineResult.pdfMetadata?.numPages,
      contentType: engineResult.contentType,
      timezone: engineResult.timezone,
      proxyUsed: engineResult.proxyUsed ?? "basic",
      postprocessorsUsed: engineResult.postprocessorsUsed,
    };
    if (engineResult.etag) {
      metadata.etag = engineResult.etag;
    }
    if (engineResult.partial) {
      metadata.partial = true;
    }
    if (
      engineResult.timedOutFormats &&
      engineResult.timedOutFormats.length > 0
    ) {
      metadata.timedOutFormats = [...engineResult.timedOutFormats];
    }
    if (engineResult.pdfMetadata?.totalPages !== undefined) {
      metadata.totalPages = engineResult.pdfMetadata.totalPages;
    }
    if (engineResult.pdfMetadata?.title) {
      metadata.title = engineResult.pdfMetadata.title;
    }
    if (enginesAttempted.some(isCacheEngine)) {
      if (engineResult.cacheInfo) {
        metadata.cacheState = "hit";
        metadata.cachedAt = engineResult.cacheInfo.created_at.toISOString();
      } else {
        metadata.cacheState = "miss";
      }
    }
    if (engineResult.exchange?.provider) {
      metadata.provider = engineResult.exchange.provider;
    }

    let document: Document = {
      markdown: engineResult.markdown,
      warning: engineResult.warning,
      rawHtml: engineResult.html,
      rawBase64: engineResult.rawBase64,
      screenshot: engineResult.screenshot,
      actions: engineResult.actions,
      network: engineResult.network,
      metadata,
    };

    if (result.unsupportedFeatures.size > 0) {
      const warning = `The engine used does not support the following features: ${[...result.unsupportedFeatures].join(", ")} -- your scrape may be partial.`;
      meta.logger.warn(warning, {
        engine: result.engine,
        unsupportedFeatures: result.unsupportedFeatures,
      });
      document.warning =
        document.warning !== undefined
          ? document.warning + " " + warning
          : warning;
    }

    document = await executeTransformers(meta, document);

    // Set final span attributes
    setSpanAttributes(span, {
      "engine.final_status_code": document.metadata.statusCode,
      "engine.final_url": document.metadata.url,
      "engine.content_type": document.metadata.contentType,
      "engine.proxy_used": document.metadata.proxyUsed,
      "engine.cache_state": document.metadata.cacheState,
      "engine.postprocessors_used": engineResult.postprocessorsUsed?.join(","),
    });

    return {
      success: true,
      document,
      unsupportedFeatures: result.unsupportedFeatures,
      exchange: engineResult.exchange,
    };
  });
}

export async function scrapeURL(
  id: string,
  url: string,
  options: ScrapeOptions,
  internalOptions: InternalOptions,
  costTracking: CostTracking,
): Promise<ScrapeUrlResponse> {
  const zeroDataRetention =
    internalOptions.ctx?.zeroDataRetention === true ||
    internalOptions.zeroDataRetention === true;
  if (zeroDataRetention) {
    // Downstream checks read either flag, so both must agree.
    internalOptions = { ...internalOptions, zeroDataRetention: true };
    if (internalOptions.ctx) {
      internalOptions.ctx = { ...internalOptions.ctx, zeroDataRetention: true };
    }
  }

  return withSpan(
    "scrape.pipeline",
    async span => {
      // ZDR always verifies TLS, for every engine, even when the request asks
      // to skip verification.
      if (zeroDataRetention) {
        options.skipTlsVerification = false;
      }

      const meta = await buildMetaObject(
        id,
        url,
        options,
        internalOptions,
        costTracking,
      );

      const startTime = Date.now();

      // Set initial span attributes
      setSpanAttributes(span, {
        "scrape.id": id,
        "scrape.url": url,
        "scrape.team_id": internalOptions.teamId,
        "scrape.crawl_id": internalOptions.crawlId,
        "scrape.zero_data_retention": zeroDataRetention,
        "scrape.force_engine": Array.isArray(internalOptions.forceEngine)
          ? internalOptions.forceEngine.join(",")
          : internalOptions.forceEngine,
        "scrape.features": Array.from(meta.featureFlags).join(","),
      });

      meta.logger.info("scrapeURL entered");

      let checkRobotsOverride: boolean | undefined;
      const hooks = scrapeHooks();
      if (hooks?.has("scrape.start")) {
        try {
          const previousTimeout = meta.options.timeout;
          const plan = await hooks.transform(
            "scrape.start",
            {
              options: meta.options,
              features: meta.featureFlags,
              needsMarkdown: meta.needsMarkdown,
              keepDocumentFields: meta.keepDocumentFields,
            },
            toScrapeMeta(meta),
          );
          meta.abort.throwIfAborted();
          if (plan.url && plan.url !== meta.url) {
            meta.url = plan.url;
            meta.rewrittenUrl = rewriteUrl(plan.url);
          }
          if (plan.unnormalizedSourceURL !== undefined) {
            meta.internalOptions.unnormalizedSourceURL =
              plan.unnormalizedSourceURL;
          }
          if (plan.checkRobots !== undefined) {
            checkRobotsOverride = plan.checkRobots;
          }
          meta.options = {
            ...plan.options,
            skipTlsVerification:
              meta.ctx.zeroDataRetention || internalOptions.zeroDataRetention
                ? false
                : (plan.options.skipTlsVerification ??
                  meta.options.skipTlsVerification),
          };
          if (meta.options.timeout !== previousTimeout) {
            if (meta.abortHandle !== undefined) {
              clearTimeout(meta.abortHandle);
            }
            meta.abort.dispose();
            const remaining =
              meta.options.timeout !== undefined
                ? meta.options.timeout - (Date.now() - startTime)
                : undefined;
            const nextAbort = createScrapeAbort(
              internalOptions.externalAbort,
              remaining,
            );
            meta.abortHandle = nextAbort.abortHandle;
            meta.abort = nextAbort.abort;
            meta.abort.throwIfAborted();
          }
          meta.featureFlags = plan.features;
          meta.needsMarkdown = plan.needsMarkdown;
          meta.keepDocumentFields = plan.keepDocumentFields;
          setSpanAttributes(span, {
            "scrape.features": Array.from(meta.featureFlags).join(","),
          });
        } catch (error: unknown) {
          if (meta.abortHandle !== undefined) {
            clearTimeout(meta.abortHandle);
            meta.abortHandle = undefined;
          }
          meta.abort.dispose();
          if (error instanceof AbortManagerThrownError) {
            throw error.inner;
          }
          setSpanAttributes(span, {
            "scrape.success": false,
            "scrape.error":
              error instanceof Error ? error.message : String(error),
            "scrape.duration_ms": Date.now() - startTime,
          });
          const failedResponse: ScrapeUrlResponse = {
            success: false,
            error,
            state: meta.state,
          };
          if (meta.threatDecisions.length > 0) {
            failedResponse.threatDecisions = meta.threatDecisions;
          }
          return failedResponse;
        }
      }

      if (meta.rewrittenUrl) {
        meta.logger.info("Rewriting URL");
        setSpanAttributes(span, {
          "scrape.rewritten_url": meta.rewrittenUrl,
        });
      }

      if (internalOptions.isPreCrawl === true) {
        setSpanAttributes(span, {
          "scrape.is_precrawl": true,
        });
      }

      if (
        checkRobotsOverride ??
        shouldCheckRobots(
          { lockdown: getOptionLockdown(meta.options) },
          meta.ctx,
        )
      ) {
        const result = await withSpan(
          "scrape.robots_check",
          async robotsSpan => {
            const urlToCheck = meta.rewrittenUrl || meta.url;
            meta.logger.info("Checking robots.txt", { url: urlToCheck });

            const urlObj = new URL(urlToCheck);
            const isRobotsTxtPath = urlObj.pathname === "/robots.txt";

            setSpanAttributes(robotsSpan, {
              "robots.url": urlToCheck,
              "robots.is_robots_txt_path": isRobotsTxtPath,
            });

            if (!isRobotsTxtPath) {
              try {
                let robotsTxt: string | undefined;
                if (internalOptions.crawlId) {
                  const crawl = await getCrawl(internalOptions.crawlId);
                  robotsTxt = crawl?.robots;
                }

                if (!robotsTxt) {
                  const { content } = await fetchRobotsTxt(
                    {
                      url: urlToCheck,
                      zeroDataRetention: meta.ctx.zeroDataRetention,
                      usOnly: contextUsOnly(meta.ctx),
                      dataPolicy: meta.ctx.dataPolicy,
                      location: meta.options.location,
                      skipTlsVerification: meta.options.skipTlsVerification,
                    },
                    id,
                    meta.logger,
                    meta.abort.asSignal(),
                  );
                  robotsTxt = content;
                }

                const checker = createRobotsChecker(urlToCheck, robotsTxt);
                const isAllowed = isUrlAllowedByRobots(
                  urlToCheck,
                  checker.robots,
                  meta.ctx.robotsUserAgent
                    ? [meta.ctx.robotsUserAgent]
                    : undefined,
                );

                setSpanAttributes(robotsSpan, {
                  "robots.allowed": isAllowed,
                });

                if (!isAllowed) {
                  meta.logger.info("URL blocked by robots.txt", {
                    url: urlToCheck,
                  });
                  setSpanAttributes(span, {
                    "scrape.blocked_by_robots": true,
                  });
                  throw new CrawlDenialError("URL blocked by robots.txt", {
                    robotsBlockedUrl: urlToCheck,
                  });
                }
              } catch (error: unknown) {
                if (error instanceof CrawlDenialError) {
                  throw error;
                }
                meta.logger.debug(
                  "Failed to fetch robots.txt, allowing scrape",
                  {
                    error,
                    url: urlToCheck,
                  },
                );
                setSpanAttributes(robotsSpan, {
                  "robots.fetch_failed": true,
                });
              }
            }
          },
        ).catch((error: unknown) => {
          if (error instanceof CrawlDenialError) {
            return {
              success: false as const,
              error,
            };
          }
          throw error;
        });
        if (result) {
          return {
            ...result,
            threatDecisions: meta.threatDecisions,
            state: meta.state,
          };
        }
      }

      // Initialize retry tracker with configured limits
      const retryTracker = new ScrapeRetryTracker(
        {
          maxAttempts: config.SCRAPE_MAX_ATTEMPTS,
          maxFeatureToggles: config.SCRAPE_MAX_FEATURE_TOGGLES,
          maxFeatureRemovals: config.SCRAPE_MAX_FEATURE_REMOVALS,
          maxPdfPrefetches: config.SCRAPE_MAX_PDF_PREFETCHES,
          maxDocumentPrefetches: config.SCRAPE_MAX_DOCUMENT_PREFETCHES,
        },
        meta.logger,
      );

      try {
        let result: ScrapeUrlResponse;
        const skippedFormatWarnings: Array<string> = [];
        while (true) {
          try {
            result = await scrapeURLLoop(meta);
            break;
          } catch (error: unknown) {
            if (
              error instanceof AddFeatureError &&
              (meta.internalOptions.forceEngine === undefined ||
                Array.isArray(meta.internalOptions.forceEngine))
            ) {
              retryTracker.record("feature_toggle", error);
              // A file handoff names the one parser that can open the file;
              // the file flag the URL extension implied earlier gives way to it.
              const nextFeatureFlags = applyHandoffFeatureFlags(
                meta.featureFlags,
                error.featureFlags,
              );
              meta.logger.debug(
                "More feature flags requested by scraper: adding " +
                  error.featureFlags.join(", "),
                {
                  error,
                  existingFlags: meta.featureFlags,
                  droppedFlags: [...meta.featureFlags].filter(
                    flag => !nextFeatureFlags.has(flag),
                  ),
                },
              );
              meta.featureFlags = nextFeatureFlags;
              if (error.pdfPrefetch) {
                meta.pdfPrefetch = error.pdfPrefetch;
              } else if (error.pdfPrefetch === null) {
                // Browser round trip ran but delivered no file. Preserve the
                // null sentinel: the antibot branches below still retry (the
                // empty handoff may be transient), but the proxy-failure
                // branches fail fast instead of re-running the browser.
                meta.pdfPrefetch = null;
              }
              if (error.documentPrefetch) {
                meta.documentPrefetch = error.documentPrefetch;
              } else if (error.documentPrefetch === null) {
                meta.documentPrefetch = null;
              }
              if (error.imagePrefetch) {
                meta.imagePrefetch = error.imagePrefetch;
              } else if (error.imagePrefetch === null) {
                meta.imagePrefetch = null;
              }
            } else if (
              error instanceof RemoveFeatureError &&
              (meta.internalOptions.forceEngine === undefined ||
                Array.isArray(meta.internalOptions.forceEngine))
            ) {
              retryTracker.record("feature_removal", error);
              meta.logger.debug(
                "Incorrect feature flags reported by scraper: removing " +
                  error.featureFlags.join(","),
                { error, existingFlags: meta.featureFlags },
              );
              meta.featureFlags = new Set(
                [...meta.featureFlags].filter(
                  x => !error.featureFlags.includes(x),
                ),
              );
            } else if (
              error instanceof PDFAntibotError &&
              meta.internalOptions.forceEngine === undefined
            ) {
              // null = browser ran but delivered no file (possibly transient) —
              // still worth one more browser round trip, so only a real
              // prefetch object fails here.
              if (meta.pdfPrefetch !== null && meta.pdfPrefetch !== undefined) {
                meta.logger.error(
                  "PDF was prefetched and still blocked by antibot, failing",
                );
                throw error;
              } else {
                retryTracker.record("pdf_antibot", error);
                meta.logger.debug(
                  "PDF was blocked by anti-bot, prefetching with chrome-cdp",
                );
                meta.featureFlags = new Set(
                  [...meta.featureFlags].filter(x => x !== "pdf"),
                );
              }
            } else if (
              error instanceof PDFFetchProxyError &&
              meta.internalOptions.forceEngine === undefined
            ) {
              // meta.pdfPrefetch distinguishes "browser never attempted"
              // (undefined — clear the pdf flag so the browser engine fetches
              // the file through fire-engine's proxies) from "browser attempted,
              // came back empty" (null — fail fast: another round trip would
              // only burn the shared antibot+proxy prefetch budget).
              if (meta.pdfPrefetch !== undefined) {
                meta.logger.error(
                  "PDF was prefetched and the direct fetch still failed at the proxy, failing",
                );
                throw error;
              } else {
                retryTracker.record("pdf_fetch_proxy", error);
                meta.logger.debug(
                  "PDF direct download failed at the proxy, prefetching with chrome-cdp",
                );
                meta.featureFlags = new Set(
                  [...meta.featureFlags].filter(x => x !== "pdf"),
                );
              }
            } else if (
              error instanceof DocumentAntibotError &&
              meta.internalOptions.forceEngine === undefined
            ) {
              // null = browser ran but delivered no file (possibly transient) —
              // still worth one more browser round trip, so only a real
              // prefetch object fails here.
              if (
                meta.documentPrefetch !== null &&
                meta.documentPrefetch !== undefined
              ) {
                meta.logger.error(
                  "Document was prefetched and still blocked by antibot, failing",
                );
                throw error;
              } else {
                retryTracker.record("document_antibot", error);
                meta.logger.debug(
                  "Document was blocked by anti-bot, prefetching with chrome-cdp",
                );
                meta.featureFlags = new Set(
                  [...meta.featureFlags].filter(x => x !== "document"),
                );
              }
            } else if (
              error instanceof DocumentFetchProxyError &&
              meta.internalOptions.forceEngine === undefined
            ) {
              // Same undefined-vs-null distinction as the PDF branch above.
              if (meta.documentPrefetch !== undefined) {
                meta.logger.error(
                  "Document was prefetched and the direct fetch still failed at the proxy, failing",
                );
                throw error;
              } else {
                retryTracker.record("document_fetch_proxy", error);
                meta.logger.debug(
                  "Document direct download failed at the proxy, prefetching with chrome-cdp",
                );
                meta.featureFlags = new Set(
                  [...meta.featureFlags].filter(x => x !== "document"),
                );
              }
            } else if (
              isFormatUnavailable(error) &&
              meta.options.formats.some(f => f.type === error.format) &&
              meta.options.formats.some(f => f.type !== error.format)
            ) {
              // The page cannot serve this format (for example branding on a
              // PDF, document, or image). Keep the other requested formats
              // instead of failing the whole scrape; drop the format with a
              // warning. Requests for only that format still fail with the error.
              retryTracker.record("feature_removal", error);
              meta.logger.info("Skipping unavailable format for page", {
                format: error.format,
                reason: error.message,
              });
              if (error.warning) {
                skippedFormatWarnings.push(error.warning);
              }
              meta.featureFlags = new Set(
                [...meta.featureFlags].filter(x => x !== error.format),
              );
              meta.options = {
                ...meta.options,
                formats: meta.options.formats.filter(
                  f => f.type !== error.format,
                ),
              };
            } else {
              throw error;
            }
          }
        }

        if (skippedFormatWarnings.length > 0 && result.success) {
          const warning = skippedFormatWarnings.join(" ");
          result.document.warning = result.document.warning
            ? `${result.document.warning} ${warning}`
            : warning;
        }

        meta.logger.debug("scrapeURL metrics", {
          module: "scrapeURL/metrics",
          timeTaken: Date.now() - startTime,
          maxAgeValid: (getOptionMaxAge(meta.options) ?? 0) > 0,
          success: result.success,
          indexHit:
            result.success && result.document.metadata.cacheState === "hit",
        });

        setSpanAttributes(span, {
          "scrape.success": true,
          "scrape.duration_ms": Date.now() - startTime,
          "scrape.index_hit":
            result.success && result.document.metadata.cacheState === "hit",
        });

        const finalResponse: ScrapeUrlResponse = {
          ...result,
          state: meta.state,
        };
        if (meta.threatDecisions.length > 0) {
          finalResponse.threatDecisions = meta.threatDecisions;
        }
        return finalResponse;
      } catch (error: unknown) {
        let zdrReplacementError: SSLError | undefined;
        // if (Object.values(meta.results).length > 0 && Object.values(meta.results).every(x => x.state === "error" && x.error instanceof FEPageLoadFailed)) {
        //   throw new FEPageLoadFailed();
        // } else
        // A timed-out large-PDF scrape leaves its fire-pdf job running by
        // design (fire-pdf/async.ts cancel policy); upgrade the timeout
        // error IN PLACE so the caller learns processing continues and
        // when a retry of the same URL picks the result up. Covers both
        // the engine race's own timer and the abort manager's inner
        // timeout, which exits through the early rethrow below.
        const timeoutCandidate =
          error instanceof AbortManagerThrownError ? error.inner : error;
        if (
          meta.largePdfProcessing?.current &&
          timeoutCandidate instanceof ScrapeJobTimeoutError &&
          timeoutCandidate.processing === undefined
        ) {
          const composed = composeTimeoutProcessing({
            ...meta.largePdfProcessing.current,
            nowMs: Date.now(),
          });
          timeoutCandidate.processing = composed.details;
          timeoutCandidate.message = composed.message;
        }

        meta.logger.debug("scrapeURL metrics", {
          module: "scrapeURL/metrics",
          timeTaken: Date.now() - startTime,
          maxAgeValid: (getOptionMaxAge(meta.options) ?? 0) > 0,
          success: false,
          indexHit: false,
        });

        // Set error attributes on span
        let errorType = "unknown";
        if (error instanceof NoEnginesLeftError) {
          errorType = "NoEnginesLeftError";
          meta.logger.warn("scrapeURL: All scraping engines failed!", {
            error,
          });
        } else if (error instanceof LLMRefusalError) {
          errorType = "LLMRefusalError";
          meta.logger.warn("scrapeURL: LLM refused to extract content", {
            error,
          });
        } else if (
          error instanceof Error &&
          error.message.includes("Invalid schema for response_format")
        ) {
          errorType = "LLMSchemaError";
          // TODO: separate into custom error
          meta.logger.warn("scrapeURL: LLM schema error", { error });
          // TODO: results?
        } else if (error instanceof SiteError) {
          errorType = "SiteError";
          meta.logger.warn("scrapeURL: Site failed to load in browser", {
            error,
          });
        } else if (error instanceof SSLError) {
          errorType = "SSLError";
          // Engines don't know about ZDR; swap in the message that doesn't
          // suggest skipTlsVerification, which ZDR overrides above.
          if (meta.internalOptions.zeroDataRetention) {
            const zdrError = new SSLError(false, true);
            zdrError.stack = error.stack;
            zdrReplacementError = zdrError;
          }
          meta.logger.warn("scrapeURL: SSL error", {
            error: zdrReplacementError ?? error,
          });
        } else if (error instanceof ActionError) {
          errorType = "ActionError";
          meta.logger.warn("scrapeURL: Action(s) failed to complete", {
            error,
          });
        } else if (error instanceof UnsupportedFileError) {
          errorType = "UnsupportedFileError";
          meta.logger.warn("scrapeURL: Tried to scrape unsupported file", {
            error,
          });
        } else if (error instanceof MarkdownNotAvailableError) {
          errorType = "MarkdownNotAvailableError";
          meta.logger.warn(
            "scrapeURL: Site did not publish Markdown directly as required by sourcePreference",
            {
              error,
            },
          );
        } else if (error instanceof PDFInsufficientTimeError) {
          errorType = "PDFInsufficientTimeError";
          meta.logger.warn("scrapeURL: Insufficient time to process PDF", {
            error,
          });
        } else if (error instanceof PDFOCRRequiredError) {
          errorType = "PDFOCRRequiredError";
          meta.logger.warn(
            "scrapeURL: PDF requires OCR but fast mode was requested",
            {
              error,
            },
          );
        } else if (error instanceof PDFPrefetchFailed) {
          errorType = "PDFPrefetchFailed";
          meta.logger.warn(
            "scrapeURL: Failed to prefetch PDF that is protected by anti-bot",
            { error },
          );
        } else if (error instanceof DocumentPrefetchFailed) {
          errorType = "DocumentPrefetchFailed";
          meta.logger.warn(
            "scrapeURL: Failed to prefetch document that is protected by anti-bot",
            { error },
          );
        } else if (error instanceof PDFFetchProxyError) {
          errorType = "PDFFetchProxyError";
          meta.logger.warn(
            "scrapeURL: PDF download failed at the proxy and could not be recovered via browser prefetch",
            { error },
          );
        } else if (error instanceof DocumentFetchProxyError) {
          errorType = "DocumentFetchProxyError";
          meta.logger.warn(
            "scrapeURL: Document download failed at the proxy and could not be recovered via browser prefetch",
            { error },
          );
        } else if (error instanceof ProxySelectionError) {
          errorType = "ProxySelectionError";
          meta.logger.warn("scrapeURL: Proxy selection error", { error });
        } else if (error instanceof DNSResolutionError) {
          errorType = "DNSResolutionError";
          meta.logger.warn("scrapeURL: DNS resolution error", { error });
        } else if (error instanceof ScrapeRetryLimitError) {
          errorType = "ScrapeRetryLimitError";
          meta.logger.warn("scrapeURL: Retry limit reached", {
            error,
            retryStats: error.stats,
          });
        } else if (error instanceof AbortManagerThrownError) {
          throw error.inner;
        } else {
          const scrapeLog = getErrorScrapeLog(error);
          if (scrapeLog) {
            errorType = scrapeLog.errorType;
            if (scrapeLog.context) {
              meta.logger.warn(scrapeLog.message, scrapeLog.context);
            } else {
              meta.logger.warn(scrapeLog.message);
            }
          } else if (
            isTransportableError(error) &&
            error.code !== "UNKNOWN_ERROR"
          ) {
            errorType = error.code;
            meta.logger.warn("scrapeURL: Scrape failed", {
              code: error.code,
              error,
            });
          } else {
            meta.logger.error("scrapeURL: Unexpected error happened", {
              error,
            });
            recordSpanException(span, error);
            // TODO: results?
          }
        }

        const reportedError = zdrReplacementError ?? error;

        setSpanAttributes(span, {
          "scrape.success": false,
          "scrape.error":
            reportedError instanceof Error
              ? reportedError.message
              : String(reportedError),
          "scrape.error_type": errorType,
          "scrape.duration_ms": Date.now() - startTime,
        });

        const failedResponse: ScrapeUrlResponse = {
          success: false,
          error: reportedError,
          state: meta.state,
        };
        if (meta.threatDecisions.length > 0) {
          failedResponse.threatDecisions = meta.threatDecisions;
        }
        return failedResponse;
      }
    },
    { zeroDataRetention },
  );
}
