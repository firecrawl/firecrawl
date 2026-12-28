import type { ScrapeActionContent } from "../../../lib/entities";
import type {
  ActionOutcome,
  NetworkResponse,
} from "../../../controllers/v2/types";
import { config } from "../../../config";
import type { JsonObject } from "../../../lib/json-types";
import type { Meta } from "..";
import { documentMaxReasonableTime, scrapeDocument } from "./document";
import { pdfMaxReasonableTime, scrapePDF } from "./pdf";
import { fetchMaxReasonableTime, scrapeURLWithFetch } from "./fetch";
import {
  playwrightMaxReasonableTime,
  scrapeURLWithPlaywright,
} from "./playwright";
import {
  scrapeURLWithWikipedia,
  wikipediaMaxReasonableTime,
  isWikimediaUrl,
} from "./wikipedia";
import { hasFormatOfType } from "../../../lib/format-utils";
import { isRawBase64Only, prefersMarkdownDirect } from "../lib/markdownOptions";
import type { PdfMetadata } from "./pdf/types";
import {
  AgentIndexOnlyError,
  NoCachedDataError,
  ProxySelectionError,
} from "../error";
import {
  hasCustomRenderingOptions,
  hasCustomRequestContext,
} from "../lib/request-context";
import { FILE_FEATURE_FLAGS } from "../lib/handoffFeatureFlags";
import { service } from "../../../service";
import type {
  Engine as RegisteredEngine,
  EngineFeatureName,
  EngineName,
} from "../../../service/engines";
import { coreEngineFeatures, coreEngineSpecs } from "./metadata";
import type { CoreEngineName } from "./metadata";
import { scrapeHooks, toScrapeMeta } from "../hooks";

export { coreEngineFeatures };

export type Engine = EngineName;

export type FeatureFlag = EngineFeatureName;

export interface EngineScrapeResult {
  url: string;

  html: string;
  rawBase64?: string;
  markdown?: string;
  statusCode: number;
  error?: string;

  screenshot?: string;
  actions?: {
    screenshots: Array<string>;
    scrapes: Array<ScrapeActionContent>;
    javascriptReturns: Array<{
      type: string;
      value: unknown;
    }>;
    pdfs: Array<string>;
    outcomes?: Array<ActionOutcome>;
  };

  network?: Array<NetworkResponse>;

  pdfMetadata?: PdfMetadata;

  cacheInfo?: {
    created_at: Date;
  };

  contentType?: string;
  etag?: string;
  partial?: boolean;
  timedOutFormats?: Array<string>;

  postprocessorsUsed?: Array<string>;
  warning?: string;

  proxyUsed: "basic" | "stealth";
  timezone?: string;
  exchange?: JsonObject;
}

const coreEngineRuntime: Record<
  CoreEngineName,
  {
    enabled: () => boolean;
    scrape: (meta: Meta) => Promise<EngineScrapeResult>;
    maxReasonableTime: (meta: Meta) => number;
  }
> = {
  wikipedia: {
    enabled: () =>
      config.WIKIPEDIA_ENTERPRISE_USERNAME !== undefined &&
      config.WIKIPEDIA_ENTERPRISE_USERNAME !== "" &&
      config.WIKIPEDIA_ENTERPRISE_PASSWORD !== undefined &&
      config.WIKIPEDIA_ENTERPRISE_PASSWORD !== "",
    scrape: scrapeURLWithWikipedia,
    maxReasonableTime: wikipediaMaxReasonableTime,
  },
  playwright: {
    enabled: () =>
      config.PLAYWRIGHT_MICROSERVICE_URL !== "" &&
      config.PLAYWRIGHT_MICROSERVICE_URL !== undefined,
    scrape: scrapeURLWithPlaywright,
    maxReasonableTime: playwrightMaxReasonableTime,
  },
  fetch: {
    enabled: () => true,
    scrape: scrapeURLWithFetch,
    maxReasonableTime: fetchMaxReasonableTime,
  },
  pdf: {
    enabled: () => true,
    scrape: scrapePDF,
    maxReasonableTime: pdfMaxReasonableTime,
  },
  document: {
    enabled: () => true,
    scrape: scrapeDocument,
    maxReasonableTime: documentMaxReasonableTime,
  },
};

type MutableRegisteredEngine = {
  -readonly [K in keyof RegisteredEngine]: RegisteredEngine[K];
};

/** Built-in scrape engine registrations, in default fallback tie-break order. */
export const coreEngines: ReadonlyArray<RegisteredEngine> = coreEngineSpecs.map(
  spec => {
    const runtime = coreEngineRuntime[spec.name];
    const engine: MutableRegisteredEngine = {
      name: spec.name,
      quality: spec.quality,
      features: spec.features,
      enabled: runtime.enabled,
      scrape: runtime.scrape,
      maxReasonableTime: runtime.maxReasonableTime,
    };
    if (spec.explicitOnly) {
      engine.explicitOnly = true;
    }
    if (spec.cache) {
      engine.cache = true;
    }
    if (spec.fileOnly) {
      engine.fileOnly = true;
    }
    if (spec.supportsProfile) {
      engine.supportsProfile = true;
    }
    if (spec.prefetchesFiles) {
      engine.prefetchesFiles = true;
    }
    if (spec.allowEmptyContent) {
      engine.allowEmptyContent = true;
    }
    return engine;
  },
);

const hasFeature = (
  features: RegisteredEngine["features"],
  flag: FeatureFlag,
): boolean => Object.hasOwn(features, flag) && features[flag] === true;

const isFileOnlyEngine = (registered: RegisteredEngine): boolean =>
  registered.fileOnly === true;

function shouldAllowCacheEngines(meta: Meta): boolean {
  if (meta.internalOptions.isParse) {
    return false;
  }

  const screenshotFormat = hasFormatOfType(meta.options.formats, "screenshot");
  const hasCustomScreenshotSettings =
    screenshotFormat?.viewport !== undefined ||
    screenshotFormat?.quality !== undefined ||
    screenshotFormat?.selector !== undefined ||
    screenshotFormat?.clip !== undefined ||
    (screenshotFormat?.format !== undefined &&
      screenshotFormat.format !== "png") ||
    screenshotFormat?.settleAnimations === false;

  const extOptions = meta.options as Meta["options"] & {
    maxAge?: number;
    profile?: unknown;
  };
  return (
    !hasCustomScreenshotSettings &&
    !hasFormatOfType(meta.options.formats, "network") &&
    !hasFormatOfType(meta.options.formats, "rawBase64") &&
    !prefersMarkdownDirect(meta.options.formats) &&
    extOptions.maxAge !== 0 &&
    !hasCustomRequestContext(extOptions) &&
    !hasCustomRenderingOptions(extOptions)
  );
}

const requireEngine = (engine: Engine): RegisteredEngine => {
  const registered = service.engines.get(engine);
  if (!registered) {
    throw new Error(`Engine "${engine}" is not registered on the service`);
  }
  return registered;
};

const getFeaturePriority = (flag: FeatureFlag): number => {
  const feature = service.engines.feature(flag);
  if (feature === undefined) {
    throw new Error(
      `Engine feature "${flag}" is not registered on the service`,
    );
  }
  return feature.priority;
};

function isEngineAllowedByPolicy(meta: Meta, engine: Engine): boolean {
  const registered = service.engines.get(engine);

  const extOptions = meta.options as Meta["options"] & {
    profile?: unknown;
    lockdown?: boolean;
  };
  // A profile must never fall back to fetching anonymous content. File parsers
  // may consume bytes already fetched by the authenticated browser.
  if (
    extOptions.profile &&
    !registered?.supportsProfile &&
    !(engine === "pdf" && meta.pdfPrefetch) &&
    !(engine === "document" && meta.documentPrefetch) &&
    !(
      registered !== undefined &&
      !registered.cache &&
      hasFeature(registered.features, "image") &&
      meta.imagePrefetch
    )
  ) {
    return false;
  }

  if (
    (extOptions.lockdown || meta.internalOptions.agentIndexOnly) &&
    !registered?.cache
  ) {
    return false;
  }

  return true;
}

export type FallbackEngineEntry = {
  engine: Engine;
  unsupportedFeatures: Set<FeatureFlag>;
};

export function resolveCandidateEngines(
  meta: Meta,
  candidates: ReadonlyArray<Engine>,
  existing: ReadonlyMap<Engine, FallbackEngineEntry>,
  options?: { suppressUnsupportedWarnings?: boolean },
): Array<FallbackEngineEntry> {
  const suppressUnsupportedWarnings =
    options?.suppressUnsupportedWarnings === true;
  const resolved: Array<FallbackEngineEntry> = [];
  for (const engine of new Set(candidates)) {
    if (!isEngineAllowedByPolicy(meta, engine)) {
      continue;
    }
    const prior = existing.get(engine);
    if (prior) {
      resolved.push(
        suppressUnsupportedWarnings
          ? { engine, unsupportedFeatures: new Set() }
          : prior,
      );
      continue;
    }
    const registered = service.engines.get(engine);
    if (!registered) {
      meta.logger.warn("Skipping unregistered engine", { engine });
      continue;
    }
    if (!registered.enabled() && meta.mock === null) {
      continue;
    }
    const unsupportedFeatures = new Set<FeatureFlag>();
    if (!suppressUnsupportedWarnings) {
      for (const flag of meta.featureFlags) {
        if (!hasFeature(registered.features, flag)) {
          unsupportedFeatures.add(flag);
        }
      }
    }
    resolved.push({ engine, unsupportedFeatures });
  }
  return resolved;
}

const NON_RAW_BASE64_ENGINES = new Set<string>([
  "playwright",
  "wikipedia",
  "exchange",
  "fire-engine;tlsclient",
  "fire-engine;tlsclient;stealth",
]);

function isRawBase64CapableEngine(engine: Engine): boolean {
  if (NON_RAW_BASE64_ENGINES.has(engine)) {
    return false;
  }
  const registered = service.engines.get(engine);
  return registered?.cache !== true;
}

/**
 * The country a strict-location request must exit in. A re-run that only
 * parses a file already fetched under the request is exempt.
 */
function strictLocationCountry(meta: Meta): string | undefined {
  const location = meta.options.location;
  if (
    location?.strict !== true ||
    (meta.pdfPrefetch !== undefined && meta.pdfPrefetch !== null) ||
    (meta.documentPrefetch !== undefined && meta.documentPrefetch !== null) ||
    (meta.imagePrefetch !== undefined && meta.imagePrefetch !== null)
  ) {
    return undefined;
  }
  return location.country;
}

/**
 * Under location.strict, keeps only engines that pick an in-country exit.
 * Cached results are dropped since their exit country is unknown.
 */
export function filterStrictLocationEngines(
  meta: Meta,
  entries: Array<FallbackEngineEntry>,
): Array<FallbackEngineEntry> {
  if (strictLocationCountry(meta) === undefined) {
    return entries;
  }
  return entries.filter(entry => {
    const registered = service.engines.get(entry.engine);
    return (
      registered !== undefined &&
      hasFeature(registered.features, "location") &&
      registered.cache !== true
    );
  });
}

export async function buildFallbackList(
  meta: Meta,
): Promise<Array<FallbackEngineEntry>> {
  let selected = await selectFallbackList(meta);
  const hooks = scrapeHooks();
  if (hooks?.has("scrape.engines.select")) {
    const plan = await hooks.transform(
      "scrape.engines.select",
      { candidates: selected.map(x => x.engine) },
      toScrapeMeta(meta),
    );
    const byEngine = new Map(selected.map(x => [x.engine, x]));
    selected = resolveCandidateEngines(meta, plan.candidates, byEngine, {
      suppressUnsupportedWarnings: plan.suppressUnsupportedWarnings,
    });
  }

  if (hasFormatOfType(meta.options.formats, "rawBase64") !== undefined) {
    selected = selected.filter(entry => isRawBase64CapableEngine(entry.engine));
  }

  const strictCountry = strictLocationCountry(meta);
  if (strictCountry !== undefined) {
    selected = filterStrictLocationEngines(meta, selected);
    if (selected.length === 0) {
      throw new ProxySelectionError(
        `location.strict is set, but no scrape engine available for this request can guarantee an exit in ${strictCountry.toUpperCase()}. Remove location.strict to allow other countries.`,
      );
    }
  }

  meta.logger.info("Selected engines", {
    selectedEngines: selected,
  });

  return selected;
}

async function selectFallbackList(
  meta: Meta,
): Promise<Array<FallbackEngineEntry>> {
  const extOptions = meta.options as Meta["options"] & {
    minAge?: number;
    lockdown?: boolean;
  };
  const hasRawBase64 =
    hasFormatOfType(meta.options.formats, "rawBase64") !== undefined;
  if (hasRawBase64) {
    if (meta.internalOptions.agentIndexOnly) {
      throw new AgentIndexOnlyError();
    }

    if (extOptions.minAge !== undefined) {
      throw new NoCachedDataError();
    }

    if (extOptions.lockdown) {
      return [];
    }
  }

  if (hasFormatOfType(meta.options.formats, "network")) {
    if (meta.internalOptions.agentIndexOnly) {
      throw new AgentIndexOnlyError();
    }

    if (extOptions.minAge !== undefined) {
      throw new NoCachedDataError();
    }
  }

  const enabled = service.engines.enabled();
  const _engines: Array<Engine> = enabled
    .filter(engine => !engine.explicitOnly)
    .map(engine => engine.name);
  const cacheEngines: Array<Engine> = enabled
    .filter(engine => engine.cache === true)
    .map(engine => engine.name);

  if (hasRawBase64) {
    const rawBase64Only = isRawBase64Only(meta.options.formats);
    if (rawBase64Only && meta.internalOptions.forceEngine === undefined) {
      if (
        _engines.includes("fetch") &&
        isEngineAllowedByPolicy(meta, "fetch")
      ) {
        return [{ engine: "fetch", unsupportedFeatures: new Set() }];
      }
      return [];
    }
    const allowedForRawBase64 = rawBase64Only
      ? new Set<string>(["fetch"])
      : new Set<string>(["fetch", "pdf", "document"]);
    for (let i = _engines.length - 1; i >= 0; i--) {
      if (!allowedForRawBase64.has(_engines[i])) {
        _engines.splice(i, 1);
      }
    }
  }

  if (extOptions.lockdown) {
    _engines.length = 0;
    _engines.push(...cacheEngines);
    meta.internalOptions.forceEngine = cacheEngines;
  } else if (meta.internalOptions.agentIndexOnly) {
    _engines.length = 0;
    _engines.push(...cacheEngines);
    meta.internalOptions.forceEngine = cacheEngines;
  } else if (!shouldAllowCacheEngines(meta)) {
    for (let i = _engines.length - 1; i >= 0; i--) {
      if (service.engines.get(_engines[i])?.cache === true) {
        _engines.splice(i, 1);
      }
    }
  }

  if (!isWikimediaUrl(meta.rewrittenUrl ?? meta.url)) {
    const wikiIndex = _engines.indexOf("wikipedia");
    if (wikiIndex !== -1) {
      _engines.splice(wikiIndex, 1);
    }
  }

  const rawCurrentEngines =
    meta.internalOptions.forceEngine !== undefined
      ? Array.isArray(meta.internalOptions.forceEngine)
        ? meta.internalOptions.forceEngine
        : [meta.internalOptions.forceEngine]
      : _engines;
  const currentEngines = hasRawBase64
    ? rawCurrentEngines.filter(isRawBase64CapableEngine)
    : rawCurrentEngines;

  const allowedEngines = currentEngines.filter(engine =>
    isEngineAllowedByPolicy(meta, engine),
  );
  const candidateEngines =
    meta.featureFlags.has("network") &&
    meta.internalOptions.forceEngine === undefined
      ? allowedEngines.filter(engine => {
          const registered = service.engines.get(engine);
          return (
            registered !== undefined &&
            hasFeature(registered.features, "network")
          );
        })
      : allowedEngines;

  // Score stealthProxy and rendering-control flags only when at least one
  // non-cache, non-file candidate engine declares support for them. Otherwise
  // counting an unsupported flag in self-hosted setups without a full browser
  // engine would exclude every available engine with NoEnginesLeftError.
  const hasCapablePageEngine = (flag: FeatureFlag): boolean =>
    candidateEngines.some(engine => {
      const registered = service.engines.get(engine);
      return (
        registered !== undefined &&
        hasFeature(registered.features, flag) &&
        !registered.cache &&
        !isFileOnlyEngine(registered)
      );
    });
  const scoresStealthProxy = hasCapablePageEngine("stealthProxy");
  const conditionallyScoredFlags = new Set<FeatureFlag>([
    "stealthProxy",
    "viewport",
    "colorScheme",
    "waitForSelector",
    "dismissOverlays",
    "includeFrames",
  ]);
  const scoredConditionalFlags = new Set<FeatureFlag>(
    [...conditionallyScoredFlags].filter(flag => hasCapablePageEngine(flag)),
  );
  const isScoredFlag = (flag: FeatureFlag) =>
    !conditionallyScoredFlags.has(flag) || scoredConditionalFlags.has(flag);

  const prioritySum = [...meta.featureFlags]
    .filter(isScoredFlag)
    .reduce((a, x) => a + getFeaturePriority(x), 0);
  const priorityThreshold = Math.floor(prioritySum / 2);
  let selectedEngines: Array<{
    engine: Engine;
    supportScore: number;
    unsupportedFeatures: Set<FeatureFlag>;
  }> = [];

  for (const engine of candidateEngines) {
    const registered = service.engines.get(engine);
    if (!registered) {
      meta.logger.warn("Skipping unregistered engine", { engine });
      continue;
    }

    const supportedFlags: Array<FeatureFlag> = [];
    const unsupportedFeatures = new Set<FeatureFlag>();
    for (const flag of meta.featureFlags) {
      if (hasFeature(registered.features, flag)) {
        supportedFlags.push(flag);
      } else {
        unsupportedFeatures.add(flag);
      }
    }

    const supportScore = supportedFlags
      .filter(isScoredFlag)
      .reduce((a, x) => a + getFeaturePriority(x), 0);

    if (
      supportScore >= priorityThreshold ||
      (meta.featureFlags.has("network") &&
        hasFeature(registered.features, "network"))
    ) {
      selectedEngines.push({ engine, supportScore, unsupportedFeatures });
    }
  }

  if (scoresStealthProxy && meta.featureFlags.has("stealthProxy")) {
    const stealthCapable = selectedEngines.filter(
      x => !x.unsupportedFeatures.has("stealthProxy"),
    );
    if (stealthCapable.length > 0) {
      selectedEngines = stealthCapable;
    }
  }

  // A file flag means the URL is known to serve that file type. An engine
  // that cannot parse it would only rediscover the type and ask for the same
  // flag again, so it must not outrank the parser.
  const fileFlags = [...meta.featureFlags].filter(flag =>
    FILE_FEATURE_FLAGS.has(flag),
  );
  if (fileFlags.length > 0) {
    const fileCapable = selectedEngines.filter(x =>
      fileFlags.some(flag => !x.unsupportedFeatures.has(flag)),
    );
    if (fileCapable.length > 0) {
      selectedEngines = fileCapable;
    }
  }

  if (
    selectedEngines.some(
      x =>
        requireEngine(x.engine).quality > 0 && !requireEngine(x.engine).cache,
    )
  ) {
    selectedEngines = selectedEngines.filter(
      x => requireEngine(x.engine).quality > 0,
    );
  }

  if (meta.internalOptions.forceEngine === undefined) {
    selectedEngines.sort(
      (a, b) =>
        b.supportScore - a.supportScore ||
        requireEngine(b.engine).quality - requireEngine(a.engine).quality,
    );
  }

  return selectedEngines;
}

export async function scrapeURLWithEngine(
  meta: Meta,
  engine: Engine,
): Promise<EngineScrapeResult> {
  const registered = requireEngine(engine);
  const logger = meta.logger.child({
    method: registered.scrape.name || "scrapeURLWithEngine",
    engine,
  });

  const featureFlags = new Set(meta.featureFlags);
  if (hasFeature(registered.features, "stealthProxy") && !registered.cache) {
    featureFlags.add("stealthProxy");
  }

  const _meta = {
    ...meta,
    logger,
    featureFlags,
  };

  return await registered.scrape(_meta);
}

export function getEngineMaxReasonableTime(meta: Meta, engine: Engine): number {
  const registered = service.engines.get(engine);
  // shan't happen - mogery
  if (registered?.maxReasonableTime === undefined) {
    meta.logger.warn("No MRT for engine", { engine });
    return 30_000;
  }
  return registered.maxReasonableTime(meta);
}
