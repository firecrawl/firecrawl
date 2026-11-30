import { v7 as uuidv7 } from "uuid";
import { lookup as dnsLookup } from "node:dns/promises";
import { z } from "zod";
import type {
  TeamFlags,
  MapDocument,
  ScrapeOptions,
} from "../controllers/v2/types";
import { scrapeOptions, MAX_MAP_LIMIT } from "../controllers/v2/types";
import type { StoredCrawl, StoredCrawlerOptions } from "./crawl-redis";
import { crawlToCrawler } from "./crawl-redis";
import type { HostRedirectAlias } from "./validateUrl";
import {
  checkAndUpdateURLForMap,
  isSafePublicHttpUrl,
  isSameRegistrableDomain,
  isSameSubdomain,
  resolveRedirects,
  rewriteRedirectedHostUrl,
} from "./validateUrl";
import { performCosineSimilarityV2 } from "./map-cosine";
import type { Logger } from "winston";
import { logger as _logger } from "./logger";
import { UnsupportedSiteError } from "./error";
import { requestContext } from "./request-context";
import type { HookPoints, MapState } from "../service/hooks";
import type { RequestContext } from "../service/request-context";
import { installedService } from "../service/service";
import { scrapeURL } from "../scraper/scrapeURL";
import type { InternalOptions } from "../scraper/scrapeURL";
import { CostTracking } from "./cost-tracking";
import { config } from "../config";
import { extractBaseDomain } from "./url-utils";

const errorWithMessageSchema = z.object({
  code: z.unknown().optional(),
  message: z.unknown().optional(),
});

const MAX_SEARCH_RESULTS = 100;
const MAX_SITEMAP_BUDGET_MS = 8000;
const START_PAGE_BUDGET_MS = 10_000;
const START_PAGE_BROWSER_WAIT_MS = 2000;
const DEFAULT_MAP_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_MAP_BROWSER_SCRAPES = Math.max(
  1,
  Number.parseInt(process.env.MAP_MAX_BROWSER_SCRAPES ?? "2", 10) || 2,
);
const MAP_BROWSER_WAIT_MS = Math.max(
  0,
  Number.parseInt(process.env.MAP_BROWSER_WAIT_MS ?? "0", 10) || 0,
);
const MAX_MAP_ROBOTS_ORIGINS = 8;
const MIN_VERIFIED_SINGLE_PAGE_CHARS = 120;
const CHALLENGE_MARKERS = [
  "just a moment",
  "verify you are human",
  "checking your browser",
  "client challenge",
  "access denied",
  "attention required",
  "enable javascript",
  "please enable cookies",
  "page not found",
  "404 not found",
  "application error: a client-side exception",
  "application error: a server-side exception",
  "this site can't be reached",
  "a required part of this site couldn't load",
  "a required part of this site couldn’t load",
];
let activeMapBrowserScrapes = 0;
const mapBrowserWaitQueue: Array<() => void> = [];

function acquireMapBrowserPermit(
  signal: AbortSignal | undefined,
  maxWaitMs: number,
): Promise<(() => void) | null> {
  if (signal?.aborted) {
    return Promise.resolve(null);
  }
  const release = () => {
    activeMapBrowserScrapes--;
    while (
      activeMapBrowserScrapes < MAX_MAP_BROWSER_SCRAPES &&
      mapBrowserWaitQueue.length > 0
    ) {
      const wake = mapBrowserWaitQueue.shift();
      if (wake) {
        activeMapBrowserScrapes++;
        wake();
      }
    }
  };
  if (activeMapBrowserScrapes < MAX_MAP_BROWSER_SCRAPES) {
    activeMapBrowserScrapes++;
    return Promise.resolve(release);
  }
  const waitMs = Math.min(MAP_BROWSER_WAIT_MS, maxWaitMs);
  if (waitMs <= 0) {
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    const waitSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(waitMs)])
      : AbortSignal.timeout(waitMs);
    const grant = () => {
      waitSignal.removeEventListener("abort", cancel);
      resolve(release);
    };
    const cancel = () => {
      const idx = mapBrowserWaitQueue.indexOf(grant);
      if (idx !== -1) {
        mapBrowserWaitQueue.splice(idx, 1);
      }
      resolve(null);
    };
    if (waitSignal.aborted) {
      resolve(null);
      return;
    }
    mapBrowserWaitQueue.push(grant);
    waitSignal.addEventListener("abort", cancel, { once: true });
  });
}

type MapDiscoveryOutcome =
  | "links_found"
  | "verified_single_page"
  | "dns_error"
  | "http_not_found"
  | "ssl_error"
  | "robots_disallowed"
  | "blocked_or_challenge"
  | "http_error"
  | "unsupported_file"
  | "timeout";

interface MapDiscoveryInfo {
  outcome: MapDiscoveryOutcome;
  statusCode?: number;
  landedUrl?: string;
}

export interface MapResult {
  success: boolean;
  job_id: string;
  time_taken: number;
  mapResults: Array<MapDocument>;
  /** Whether a sitemap with at least one URL was read; unset when sitemaps were not checked. */
  sitemapFound?: boolean;
  state?: MapState;
  discovery?: MapDiscoveryInfo;
}

function isSameMapSite(candidate: string, base: string): boolean {
  const baseDomain = extractBaseDomain(base);
  if (baseDomain) {
    return extractBaseDomain(candidate) === baseDomain;
  }
  const baseParsed = URL.parse(base);
  const candidateParsed = URL.parse(candidate);
  return Boolean(
    baseParsed &&
    candidateParsed &&
    candidateParsed.origin === baseParsed.origin,
  );
}

function isMapUtilityPath(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  return (
    lower === "/cdn-cgi" ||
    lower.startsWith("/cdn-cgi/") ||
    lower === "/_next" ||
    lower.startsWith("/_next/")
  );
}

function withDefaultMapUserAgent(headers?: ScrapeOptions["headers"]) {
  if (
    headers &&
    Object.keys(headers).some(key => key.toLowerCase() === "user-agent")
  ) {
    return headers;
  }
  return { "User-Agent": DEFAULT_MAP_USER_AGENT, ...headers };
}

function isVerifiedCleanSinglePage(rawHtml: string, title?: string): boolean {
  const visible = rawHtml
    .replaceAll(
      /<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi,
      " ",
    )
    .replaceAll(/<!--[\s\S]*?-->/g, " ")
    .replaceAll(/<[^>]+>/g, " ")
    .replaceAll(/&(nbsp|#160|#xA0);/gi, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  if (visible.length < MIN_VERIFIED_SINGLE_PAGE_CHARS) {
    return false;
  }
  const lowerTitle = (title ?? "").toLowerCase();
  const lowerHead = visible.slice(0, 2000).toLowerCase();
  return !CHALLENGE_MARKERS.some(
    marker => lowerTitle.includes(marker) || lowerHead.includes(marker),
  );
}

function dedupeMapDocumentArray(
  documents: Array<MapDocument>,
): Array<MapDocument> {
  const urlMap = new Map<string, MapDocument>();

  for (const doc of documents) {
    const existing = urlMap.get(doc.url);

    if (!existing) {
      urlMap.set(doc.url, doc);
    } else if (doc.title !== undefined && existing.title === undefined) {
      urlMap.set(doc.url, doc);
    }
  }

  return Array.from(urlMap.values());
}

export type MapSubpathExactHostMode = "off" | "shadow" | "enforce";

export function getMapSubpathExactHostMode(
  env: Record<string, string | undefined> = process.env,
): MapSubpathExactHostMode {
  const raw = env.MAP_SUBPATH_EXACT_HOST_MODE?.trim().toLowerCase();
  if (raw === "off" || raw === "shadow" || raw === "enforce") {
    return raw;
  }
  return "shadow";
}

function cleanHostname(hostname: string): string {
  const lower = hostname.toLowerCase();
  return lower.startsWith("www.") ? lower.slice(4) : lower;
}

function createExactHostMatcher(
  baseUrl: string,
): ((candidateUrl: string) => boolean) | undefined {
  let baseHost: string;
  try {
    baseHost = cleanHostname(new URL(baseUrl).hostname);
  } catch {
    return undefined;
  }
  return (candidateUrl: string): boolean => {
    try {
      return cleanHostname(new URL(candidateUrl).hostname) === baseHost;
    } catch {
      return false;
    }
  };
}

function getNormalizedBasePath(baseUrl: string): string {
  try {
    return new URL(baseUrl).pathname.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

/** Stably partitions documents so exact-host URLs precede other subdomains. */
export function prioritizeExactHost(
  documents: Array<MapDocument>,
  baseUrl: string,
): Array<MapDocument> {
  const isExactUrl = createExactHostMatcher(baseUrl);
  if (!isExactUrl) {
    return documents;
  }

  const exactHost: Array<MapDocument> = [];
  const otherHosts: Array<MapDocument> = [];

  for (const doc of documents) {
    if (isExactUrl(doc.url)) {
      exactHost.push(doc);
    } else {
      otherHosts.push(doc);
    }
  }

  if (exactHost.length === 0 || otherHosts.length === 0) {
    return documents;
  }

  return [...exactHost, ...otherHosts];
}

function logSubpathExactHostShadow(
  candidates: Array<MapDocument>,
  sliced: Array<MapDocument>,
  baseUrl: string,
  limit: number,
  hasSearch: boolean,
  logger: Logger = _logger,
): void {
  const isExactUrl = createExactHostMatcher(baseUrl);
  if (!isExactUrl) {
    return;
  }
  const isExact = (doc: MapDocument): boolean => isExactUrl(doc.url);

  let exactBeforeLimit = 0;
  for (const doc of candidates) {
    if (isExact(doc)) {
      exactBeforeLimit += 1;
    }
  }

  const subdomainBeforeLimit = candidates.length - exactBeforeLimit;
  if (subdomainBeforeLimit === 0) {
    return;
  }

  let returnedExactCount = 0;
  for (const doc of sliced) {
    if (isExact(doc)) {
      returnedExactCount += 1;
    }
  }

  logger.info("map_subpath_exact_host_shadow", {
    canonicalLog: "map_subpath_exact_host_shadow",
    mode: "shadow",
    total_before_limit: candidates.length,
    exact_host_before_limit: exactBeforeLimit,
    subdomain_before_limit: subdomainBeforeLimit,
    returned_count: sliced.length,
    returned_exact_host_count: returnedExactCount,
    returned_subdomain_count: sliced.length - returnedExactCount,
    would_return_count: Math.min(exactBeforeLimit, limit),
    limit,
    has_search: hasSearch,
  });
}

function startPageLinkKey(url: string): string {
  const { hostname, port, pathname, search } = new URL(url);
  return `${cleanHostname(hostname)}:${port}${pathname.replace(/\/$/, "")}${search}`;
}

type StartPageAttempt =
  | {
      kind: "html";
      url: string;
      statusCode: number;
      title?: string;
      description?: string;
      rawHtml: string;
      links: Array<string>;
    }
  | {
      kind: "failed";
      reason:
        | "dns_error"
        | "http_not_found"
        | "ssl_error"
        | "unsupported_file"
        | "blocked_status"
        | "http_error"
        | "timeout"
        | "permit_busy"
        | "transport_error";
      statusCode?: number;
      url?: string;
    };

async function isConfirmedNotFoundHost(
  targetUrl: string,
  deadline: number,
  signal?: AbortSignal,
): Promise<boolean> {
  const remainingMs = Math.min(1500, Math.floor(deadline - Date.now()));
  if (remainingMs < 200 || signal?.aborted) {
    return false;
  }
  const timeoutSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(remainingMs)])
    : AbortSignal.timeout(remainingMs);
  let onAbort: (() => void) | undefined;
  try {
    await Promise.race([
      dnsLookup(new URL(targetUrl).hostname),
      new Promise<never>((_resolve, reject) => {
        onAbort = () =>
          reject(timeoutSignal.reason ?? new Error("DNS check timed out"));
        if (timeoutSignal.aborted) {
          onAbort();
          return;
        }
        timeoutSignal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
    return false;
  } catch (dnsError: unknown) {
    const parsedDns = errorWithMessageSchema.safeParse(dnsError);
    return (
      !timeoutSignal.aborted &&
      parsedDns.success &&
      parsedDns.data.code === "ENOTFOUND"
    );
  } finally {
    if (onAbort) {
      timeoutSignal.removeEventListener("abort", onAbort);
    }
  }
}

async function scrapeMapStartPage(
  url: string,
  options: ScrapeOptions,
  internalOptions: InternalOptions,
  deadline: number,
  waitFor = 0,
  isFilePath?: (pathname: string) => boolean,
): Promise<StartPageAttempt> {
  const initialRemaining = Math.floor(deadline - Date.now());
  if (
    initialRemaining < 1000 ||
    internalOptions.externalAbort?.signal.aborted
  ) {
    return { kind: "failed", reason: "timeout" };
  }
  if (waitFor > 0 && !config.PLAYWRIGHT_MICROSERVICE_URL) {
    return { kind: "failed", reason: "permit_busy" };
  }

  let releasePermit: (() => void) | null = null;
  if (waitFor > 0) {
    releasePermit = await acquireMapBrowserPermit(
      internalOptions.externalAbort?.signal,
      Math.max(0, initialRemaining - 2000),
    );
    if (!releasePermit) {
      return {
        kind: "failed",
        reason: internalOptions.externalAbort?.signal.aborted
          ? "timeout"
          : "permit_busy",
      };
    }
  }

  try {
    const timeout = Math.floor(deadline - Date.now());
    if (timeout < 1000 || internalOptions.externalAbort?.signal.aborted) {
      return { kind: "failed", reason: "timeout" };
    }
    const requestHeaders =
      waitFor > 0 ? options.headers : withDefaultMapUserAgent(options.headers);
    const result = await scrapeURL(
      uuidv7(),
      url,
      scrapeOptions.parse({
        ...options,
        headers: requestHeaders,
        formats: ["links", "rawHtml"],
        onlyMainContent: false,
        proxy: "basic",
        timeout,
        waitFor: Math.min(waitFor, Math.floor(timeout / 2)),
      }),
      { ...internalOptions, forceEngine: waitFor > 0 ? "playwright" : "fetch" },
      new CostTracking(),
    );
    if (!result.success) {
      const parsedErr = errorWithMessageSchema.safeParse(result.error);
      const code = String(parsedErr.success ? (parsedErr.data.code ?? "") : "");
      const message = String(
        parsedErr.success
          ? (parsedErr.data.message ?? result.error ?? "")
          : (result.error ?? ""),
      );
      if (/\bENOTFOUND\b/i.test(message)) {
        return { kind: "failed", reason: "dns_error" };
      }
      if (
        code === "SCRAPE_DNS_RESOLUTION_ERROR" ||
        (waitFor === 0 && code === "SCRAPE_ALL_ENGINES_FAILED")
      ) {
        if (
          await isConfirmedNotFoundHost(
            url,
            deadline,
            internalOptions.externalAbort?.signal,
          )
        ) {
          return { kind: "failed", reason: "dns_error" };
        }
      }
      if (code === "SCRAPE_SSL_ERROR") {
        return { kind: "failed", reason: "ssl_error" };
      }
      if (code === "SCRAPE_UNSUPPORTED_FILE_ERROR") {
        return { kind: "failed", reason: "unsupported_file" };
      }
      if (
        code === "SCRAPE_TIMEOUT" ||
        internalOptions.externalAbort?.signal.aborted
      ) {
        return { kind: "failed", reason: "timeout" };
      }
      return { kind: "failed", reason: "transport_error" };
    }

    const {
      statusCode,
      contentType,
      url: landedUrl,
      title,
      description,
    } = result.document.metadata;
    const effectiveUrl = landedUrl ?? url;
    if (statusCode === 404 || statusCode === 410) {
      return {
        kind: "failed",
        reason: "http_not_found",
        statusCode,
        url: effectiveUrl,
      };
    }
    if (statusCode === 401 || statusCode === 403 || statusCode === 429) {
      return {
        kind: "failed",
        reason: "blocked_status",
        statusCode,
        url: effectiveUrl,
      };
    }
    if (statusCode < 200 || statusCode >= 300) {
      return {
        kind: "failed",
        reason: "http_error",
        statusCode,
        url: effectiveUrl,
      };
    }
    const effectivePathname = URL.parse(effectiveUrl)?.pathname;
    if (
      (contentType &&
        !/^(text\/html|application\/xhtml\+xml)\b/i.test(contentType)) ||
      (!contentType &&
        Boolean(effectivePathname && isFilePath?.(effectivePathname)))
    ) {
      return {
        kind: "failed",
        reason: "unsupported_file",
        statusCode,
        url: effectiveUrl,
      };
    }
    return {
      kind: "html",
      url: effectiveUrl,
      statusCode,
      title: typeof title === "string" ? title : undefined,
      description: typeof description === "string" ? description : undefined,
      rawHtml: result.document.rawHtml ?? "",
      links: result.document.links ?? [],
    };
  } finally {
    releasePermit?.();
  }
}

interface MapScopeOptions {
  ignoreQueryParameters?: boolean;
  includeSubdomains?: boolean;
  filterByPath?: boolean;
  allowExternalLinks?: boolean;
  enforceExactHostOnSubpath?: boolean;
  hostRedirectAlias?: HostRedirectAlias;
}

interface MapScrapeOptionsInput {
  location?: ScrapeOptions["location"];
  headers?: Record<string, string>;
}

export function applyMapScope(
  documents: Array<MapDocument>,
  baseUrl: string,
  {
    ignoreQueryParameters = true,
    includeSubdomains = true,
    filterByPath = true,
    allowExternalLinks = false,
    enforceExactHostOnSubpath = false,
    hostRedirectAlias,
  }: MapScopeOptions = {},
): Array<MapDocument> {
  let scoped: Array<MapDocument> = [];
  for (const x of documents) {
    try {
      let normalized = checkAndUpdateURLForMap(
        x.url,
        ignoreQueryParameters,
      ).url.trim();
      if (hostRedirectAlias) {
        normalized = checkAndUpdateURLForMap(
          rewriteRedirectedHostUrl(normalized, hostRedirectAlias),
          ignoreQueryParameters,
        ).url.trim();
      }
      scoped.push({
        ...x,
        url: normalized,
      });
    } catch {
      // Drop malformed URLs.
    }
  }

  scoped = scoped.filter(x => isSameMapSite(x.url, baseUrl));

  const basePath =
    filterByPath && !allowExternalLinks ? getNormalizedBasePath(baseUrl) : "";
  const isSubpathScoped = basePath.length > 0;
  const restrictToExactHost =
    !includeSubdomains || (enforceExactHostOnSubpath && isSubpathScoped);

  if (restrictToExactHost) {
    scoped = scoped.filter(x => isSameSubdomain(x.url, baseUrl));
  }

  if (isSubpathScoped) {
    scoped = scoped.filter(x => {
      try {
        const linkObj = new URL(x.url);
        const linkPath = linkObj.pathname.replace(/\/+$/, "");
        return linkPath === basePath || linkPath.startsWith(`${basePath}/`);
      } catch {
        return false;
      }
    });
  }

  const deduped = dedupeMapDocumentArray(scoped);
  if (restrictToExactHost) {
    return deduped;
  }
  return prioritizeExactHost(deduped, baseUrl);
}

/**
 * Applies registered `map.filter` hooks to scoped, sorted, and limit-sliced
 * map documents.
 */
export async function applyMapFilterHook(
  mapResults: Array<MapDocument>,
  {
    ctx,
    url,
    limit,
    state,
    logger,
  }: {
    ctx: RequestContext;
    url: string;
    limit: number;
    state?: MapState;
    logger?: Logger;
  },
): Promise<Array<MapDocument>> {
  const hooks = installedService()?.hooks;
  if (!hooks?.has("map.filter")) {
    return mapResults;
  }
  const meta: HookPoints["map.filter"]["info"] = { ctx, url, limit };
  if (state !== undefined) {
    meta.state = state;
  }
  if (logger !== undefined) {
    meta.logger = logger;
  }
  return await hooks.transform("map.filter", mapResults, meta);
}

/**
 * Applies registered `map.collect` hooks to candidate map documents,
 * preserving existing metadata, reapplying map scope when provided,
 * deduplicating, slicing to `limit`, and applying registered `map.filter`
 * hooks post-scope and post-limit.
 */
export async function applyMapCollectHook(
  mapResults: Array<MapDocument>,
  {
    ctx,
    url,
    limit,
    scope,
    search,
    includeSubdomains,
    allowExternalLinks,
    ignoreCache,
    sitemap,
    useIndex,
    maxSearchResults,
    abort,
    state,
    logger,
    shadowSubpathExactHost = false,
  }: {
    ctx: RequestContext;
    url: string;
    limit: number;
    scope?: MapScopeOptions;
    search?: string;
    includeSubdomains?: boolean;
    allowExternalLinks?: boolean;
    ignoreCache?: boolean;
    sitemap?: "skip" | "include" | "only";
    useIndex?: boolean;
    maxSearchResults?: number;
    abort?: AbortSignal;
    state?: MapState;
    logger?: Logger;
    shadowSubpathExactHost?: boolean;
  },
): Promise<Array<MapDocument>> {
  const hooks = installedService()?.hooks;
  const skipDiscovery = state?.skipDiscovery === true;
  const runCollect = Boolean(hooks?.has("map.collect")) && !skipDiscovery;
  if (!runCollect && !hooks?.has("map.filter") && !skipDiscovery) {
    return mapResults;
  }

  let candidateDocs = mapResults;
  if (runCollect && hooks) {
    const deduped = dedupeMapDocumentArray(mapResults);
    const currentUrls = deduped.map(doc => doc.url);
    const documents = new Map<string, MapDocument>();
    for (const doc of deduped) {
      documents.set(doc.url, doc);
    }
    const collectMeta: HookPoints["map.collect"]["info"] = {
      ctx,
      url,
      limit,
      documents,
    };
    if (search !== undefined) {
      collectMeta.search = search;
    }
    if (includeSubdomains !== undefined) {
      collectMeta.includeSubdomains = includeSubdomains;
    }
    if (allowExternalLinks !== undefined) {
      collectMeta.allowExternalLinks = allowExternalLinks;
    }
    if (ignoreCache !== undefined) {
      collectMeta.ignoreCache = ignoreCache;
    }
    if (sitemap !== undefined) {
      collectMeta.sitemap = sitemap;
    }
    if (useIndex !== undefined) {
      collectMeta.useIndex = useIndex;
    }
    if (maxSearchResults !== undefined) {
      collectMeta.maxSearchResults = maxSearchResults;
    }
    if (abort !== undefined) {
      collectMeta.abort = abort;
    }
    if (state !== undefined) {
      collectMeta.state = state;
    }
    if (logger !== undefined) {
      collectMeta.logger = logger;
    }
    const collectedUrls = await hooks.transform(
      "map.collect",
      currentUrls,
      collectMeta,
    );
    candidateDocs = collectedUrls.map(collectedUrl => {
      const existing = documents.get(collectedUrl);
      if (existing) {
        return existing;
      }
      if (scope) {
        try {
          const ignoreQuery = scope.ignoreQueryParameters ?? true;
          const normalized = checkAndUpdateURLForMap(
            collectedUrl,
            ignoreQuery,
          ).url.trim();
          const normalizedExisting = documents.get(normalized);
          if (normalizedExisting) {
            return normalizedExisting;
          }
          if (scope.hostRedirectAlias) {
            const rewritten = checkAndUpdateURLForMap(
              rewriteRedirectedHostUrl(normalized, scope.hostRedirectAlias),
              ignoreQuery,
            ).url.trim();
            const rewrittenExisting = documents.get(rewritten);
            if (rewrittenExisting) {
              return rewrittenExisting;
            }
          }
        } catch {
          // Invalid URL is dropped when applyMapScope runs below.
        }
      }
      return { url: collectedUrl };
    });
  }

  const skipScope = state?.skipScope === true;
  let finalDocs =
    scope && !skipScope
      ? applyMapScope(candidateDocs, url, scope)
      : dedupeMapDocumentArray(candidateDocs);
  if (search && state?.skipCosine !== true) {
    finalDocs = performCosineSimilarityV2(
      finalDocs,
      search.toLowerCase(),
      skipScope ? undefined : createExactHostMatcher(url),
    );
  }
  const sliced = finalDocs.slice(0, limit);
  if (shadowSubpathExactHost && !skipScope) {
    logSubpathExactHostShadow(
      finalDocs,
      sliced,
      url,
      limit,
      Boolean(search),
      logger,
    );
  }
  return await applyMapFilterHook(sliced, {
    ctx,
    url,
    limit,
    state,
    logger,
  });
}

function isSameCanonicalUrl(a: string, b: string): boolean {
  if (a === b) {
    return true;
  }
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return false;
  }
}

export async function getMapResults({
  url,
  search,
  limit = MAX_MAP_LIMIT,
  includeSubdomains: rawIncludeSubdomains,
  includeSubdomainsExplicit,
  crawlerOptions = {},
  teamId,
  orgId,
  origin,
  allowExternalLinks,
  abort = new AbortController().signal,
  mock,
  filterByPath = true,
  flags,
  useIndex = true,
  ignoreCache = false,
  location,
  headers,
  maxFireEngineResults = MAX_SEARCH_RESULTS,
  id: providedId,
  zeroDataRetention: requestZeroDataRetention = false,
  ctx,
  startPageDiscovery = false,
}: {
  url: string;
  search?: string;
  limit?: number;
  includeSubdomains?: boolean;
  includeSubdomainsExplicit?: boolean;
  crawlerOptions?: StoredCrawlerOptions;
  teamId: string;
  orgId?: string | null;
  origin?: string;
  includeMetadata?: boolean;
  allowExternalLinks?: boolean;
  abort?: AbortSignal;
  mock?: string;
  filterByPath?: boolean;
  flags: TeamFlags | null;
  useIndex?: boolean;
  ignoreCache?: boolean;
  location?: ScrapeOptions["location"];
  headers?: Record<string, string>;
  maxFireEngineResults?: number;
  id?: string;
  /** The calling request's own zero data retention, on top of the team's. */
  zeroDataRetention?: boolean;
  ctx?: RequestContext;
  startPageDiscovery?: boolean;
}): Promise<MapResult> {
  const functionStartTime = Date.now();
  const hooks = installedService()?.hooks;
  const discoverStartPage =
    Boolean(startPageDiscovery) && !hooks?.has("map.collect");

  const indexOnly = ctx?.lockdown === true;
  const zeroDataRetention =
    ctx?.zeroDataRetention === true || requestZeroDataRetention || indexOnly;

  const mapCtx: RequestContext = ctx
    ? { ...ctx, zeroDataRetention }
    : requestContext({
        teamId,
        zeroDataRetention,
        flags: flags ?? undefined,
        orgId: orgId ?? null,
      });

  const originalUrl = url;
  const resolvedUrl = indexOnly
    ? url
    : await resolveRedirects(url, abort, mock);

  const blocklist = installedService()?.modules.blocklist;
  if (
    blocklist &&
    !isSameCanonicalUrl(originalUrl, resolvedUrl) &&
    blocklist.isBlocked(resolvedUrl, mapCtx, { origin: origin ?? null })
  ) {
    throw new UnsupportedSiteError();
  }

  let hostRedirectAlias: HostRedirectAlias | undefined;
  if (!isSameRegistrableDomain(url, resolvedUrl)) {
    const resolvedObj = new URL(resolvedUrl);
    if (isSafePublicHttpUrl(resolvedObj)) {
      const urlObj = new URL(url);
      const originalHost = cleanHostname(urlObj.hostname);
      urlObj.protocol = resolvedObj.protocol;
      urlObj.hostname = resolvedObj.hostname;
      urlObj.port = resolvedObj.port;

      url = urlObj.toString();

      if (
        blocklist &&
        !isSameCanonicalUrl(url, resolvedUrl) &&
        blocklist.isBlocked(url, mapCtx, { origin: origin ?? null })
      ) {
        throw new UnsupportedSiteError();
      }

      if (originalHost !== cleanHostname(urlObj.hostname)) {
        hostRedirectAlias = {
          fromHostname: originalHost,
          toOrigin: urlObj.origin,
        };
      }
    }
  }

  const id = providedId ?? uuidv7();
  let mapResults: Array<MapDocument> = [];
  let discovery: MapDiscoveryInfo | undefined;

  const rawScrapeOptions: MapScrapeOptionsInput = {};
  if (location) {
    rawScrapeOptions.location = location;
  }
  const effectiveHeaders = discoverStartPage
    ? withDefaultMapUserAgent(headers)
    : headers;
  if (effectiveHeaders) {
    rawScrapeOptions.headers = effectiveHeaders;
  }

  const sc: StoredCrawl = {
    ctx: mapCtx,
    originUrl: url,
    crawlerOptions: {
      ...crawlerOptions,
      limit: crawlerOptions.sitemapOnly ? 10_000_000 : limit,
      // Map never follows links, so a discovery depth must not filter sitemap URLs.
      maxDiscoveryDepth: undefined,
      scrapeOptions: undefined,
    },
    scrapeOptions: scrapeOptions.parse(rawScrapeOptions),
    internalOptions: { ctx: mapCtx, teamId, orgId: orgId ?? null },
    team_id: teamId,
    createdAt: Date.now(),
    zeroDataRetention,
  };

  const crawler = crawlToCrawler(id, sc, flags);

  try {
    sc.robots = await crawler.getRobotsTxt(false, abort);
    crawler.importRobotsTxt(sc.robots);
  } catch {
    // Robots.txt fetch failed, continue without it
  }

  const includeSubdomains = rawIncludeSubdomains ?? true;
  const isIncludeSubdomainsExplicit =
    includeSubdomainsExplicit ?? rawIncludeSubdomains !== undefined;
  const subpathExactHostMode = getMapSubpathExactHostMode();
  const isSubpathImplicitSubdomains =
    includeSubdomains &&
    !isIncludeSubdomainsExplicit &&
    filterByPath &&
    !allowExternalLinks &&
    getNormalizedBasePath(url).length > 0;
  const enforceExactHostOnSubpath =
    isSubpathImplicitSubdomains && subpathExactHostMode === "enforce";
  const shadowSubpathExactHost =
    isSubpathImplicitSubdomains && subpathExactHostMode === "shadow";
  const effectiveIncludeSubdomains =
    includeSubdomains && !enforceExactHostOnSubpath;

  const scope: MapScopeOptions = {
    ignoreQueryParameters: crawlerOptions.ignoreQueryParameters ?? true,
    includeSubdomains,
    filterByPath,
    allowExternalLinks,
    enforceExactHostOnSubpath,
    hostRedirectAlias,
  };

  let sitemapFound: boolean | undefined;
  const sitemapUrlTransform = hostRedirectAlias
    ? (candidateUrl: string) =>
        rewriteRedirectedHostUrl(candidateUrl, hostRedirectAlias)
    : undefined;

  // If sitemapOnly is true, only get links from sitemap
  if (crawlerOptions.sitemap === "only") {
    const sitemap = await crawler.tryGetSitemap(
      urls => {
        urls.forEach(x => {
          mapResults.push({
            url: x,
          });
        });
      },
      true,
      true,
      crawlerOptions.timeout ?? 30_000,
      abort,
      crawlerOptions.useMock,
      ignoreCache ? 0 : undefined,
      sitemapUrlTransform,
    );

    if (!indexOnly) {
      sitemapFound = sitemap > 0;
    }

    if (sitemap > 0) {
      const normalizedResults: Array<MapDocument> = [];
      for (const x of mapResults) {
        try {
          normalizedResults.push({
            ...x,
            url: checkAndUpdateURLForMap(x.url).url.trim(),
          });
        } catch {
          // Drop malformed URLs.
        }
      }
      mapResults = normalizedResults;
    }
  } else if (crawlerOptions.sitemap === "include" && !indexOnly) {
    sitemapFound = false;
    const remainingBeforeSitemap =
      (crawlerOptions.timeout ?? 30_000) - (Date.now() - functionStartTime);
    const reserveForStartPage =
      discoverStartPage && !search
        ? Math.min(6500, Math.floor(Math.max(0, remainingBeforeSitemap) * 0.45))
        : 0;
    const sitemapTimeout =
      discoverStartPage && !search
        ? Math.max(
            1000,
            Math.min(
              MAX_SITEMAP_BUDGET_MS,
              remainingBeforeSitemap - reserveForStartPage,
            ),
          )
        : Math.max(1000, remainingBeforeSitemap);
    const sitemapCutoff = new AbortController();
    const sitemapSignal = AbortSignal.any([abort, sitemapCutoff.signal]);
    let acceptingSitemapUrls = true;
    const scopedSitemapUrls = new Set<string>();
    try {
      const sitemap = await crawler.tryGetSitemap(
        urls => {
          if (!acceptingSitemapUrls) {
            return;
          }
          const batch = urls.map(x => ({ url: x }));
          mapResults.push(...batch);
          if (batch.length > 0) {
            sitemapFound = true;
          }
          if (discoverStartPage && !search && !sitemapCutoff.signal.aborted) {
            for (const doc of applyMapScope(batch, url, scope)) {
              const parsed = URL.parse(doc.url);
              if (parsed && !isMapUtilityPath(parsed.pathname)) {
                scopedSitemapUrls.add(doc.url);
              }
            }
            if (scopedSitemapUrls.size >= limit) {
              sitemapCutoff.abort();
            }
          }
        },
        true,
        false,
        sitemapTimeout,
        sitemapSignal,
        undefined,
        ignoreCache ? 0 : undefined,
        sitemapUrlTransform,
      );
      if (sitemap > 0) {
        sitemapFound = true;
      }
    } catch {
      // Silently handle sitemap errors
    } finally {
      acceptingSitemapUrls = false;
    }
  }

  mapResults = applyMapScope(mapResults, url, scope);
  let effectiveScopeUrl = url;

  if (
    discoverStartPage &&
    crawlerOptions.sitemap === "include" &&
    !search &&
    !indexOnly
  ) {
    mapResults = mapResults.filter(link => {
      const parsed = URL.parse(link.url);
      return Boolean(parsed && !isMapUtilityPath(parsed.pathname));
    });
  }
  const discoveryBudget = Math.min(
    START_PAGE_BUDGET_MS,
    (crawlerOptions.timeout ?? 30_000) - (Date.now() - functionStartTime) - 250,
  );
  if (
    discoverStartPage &&
    crawlerOptions.sitemap === "include" &&
    !search &&
    !indexOnly &&
    !abort.aborted
  ) {
    const seedKeys = new Set(
      [originalUrl, resolvedUrl, url].map(seed =>
        startPageLinkKey(
          checkAndUpdateURLForMap(
            seed,
            crawlerOptions.ignoreQueryParameters ?? true,
          ).url,
        ),
      ),
    );
    const hasNonSeedLinks = () =>
      mapResults.some(link => {
        const parsed = URL.parse(link.url);
        return Boolean(
          parsed &&
          !isMapUtilityPath(parsed.pathname) &&
          !seedKeys.has(startPageLinkKey(link.url)),
        );
      });

    if (mapResults.length >= limit) {
      if (hasNonSeedLinks()) {
        discovery = { outcome: "links_found" };
      }
    } else if (discoveryBudget < 1000) {
      discovery = {
        outcome: hasNonSeedLinks() ? "links_found" : "timeout",
      };
    } else {
      const deadline = Date.now() + Math.ceil(discoveryBudget);
      const signal = AbortSignal.any([
        abort,
        AbortSignal.timeout(Math.ceil(discoveryBudget)),
      ]);
      const internalOptions: InternalOptions = {
        ctx: mapCtx,
        teamId,
        orgId: orgId ?? null,
        teamFlags: flags,
        zeroDataRetention,
        bypassBilling: true,
        externalAbort: {
          signal,
          tier: "external",
          throwable: () =>
            signal.reason instanceof Error
              ? signal.reason
              : new Error(String(signal.reason ?? "Aborted")),
        },
      };
      const startOrigin = new URL(originalUrl).origin;
      const startBaseDomain = extractBaseDomain(originalUrl);
      const startPathname = new URL(originalUrl).pathname.replace(/\/+$/, "");
      const options: ScrapeOptions = {
        ...sc.scrapeOptions,
        // A Map request's caller headers belong to the origin the caller supplied.
        headers:
          new URL(resolvedUrl).origin === startOrigin ? headers : undefined,
      };
      if (crawlerOptions.useMock) {
        options.useMock = crawlerOptions.useMock;
      }

      try {
        const robotsByOrigin = new Map<
          string,
          Promise<ReturnType<typeof crawlToCrawler>>
        >();
        if (sc.robots !== undefined) {
          robotsByOrigin.set(new URL(url).origin, Promise.resolve(crawler));
        }
        type RobotsDecision =
          | "allowed"
          | "disallowed"
          | "aborted"
          | "cap_exceeded";
        const checkRobots = async (target: string): Promise<RobotsDecision> => {
          if (signal.aborted) {
            return "aborted";
          }
          const targetOrigin = new URL(target).origin;
          let rules = robotsByOrigin.get(targetOrigin);
          if (!rules) {
            if (robotsByOrigin.size >= MAX_MAP_ROBOTS_ORIGINS) {
              return "cap_exceeded";
            }
            const originCrawler = crawlToCrawler(
              id,
              {
                ...sc,
                originUrl: targetOrigin,
                robots: undefined,
                scrapeOptions: {
                  ...sc.scrapeOptions,
                  headers: undefined,
                },
              },
              flags,
            );
            rules = originCrawler
              .getRobotsTxt(false, signal)
              .then(content => {
                originCrawler.importRobotsTxt(content);
                return originCrawler;
              })
              .catch((error: unknown) => {
                if (signal.aborted) {
                  throw error;
                }
                return originCrawler;
              });
            robotsByOrigin.set(targetOrigin, rules);
          }
          try {
            const originCrawler = await rules;
            if (signal.aborted) {
              return "aborted";
            }
            return originCrawler.isRobotsAllowed(target)
              ? "allowed"
              : "disallowed";
          } catch {
            return "aborted";
          }
        };

        const resolveScopeForPage = (pageUrl: string): string | null => {
          const landedObj = URL.parse(pageUrl);
          if (!landedObj) {
            return null;
          }
          if (
            landedObj.origin !== startOrigin &&
            !isSafePublicHttpUrl(landedObj)
          ) {
            return null;
          }
          if (startBaseDomain) {
            const pageBaseDomain = extractBaseDomain(pageUrl);
            if (!pageBaseDomain) {
              return null;
            }
            if (pageBaseDomain === extractBaseDomain(url)) {
              return url;
            }
            if (!startPathname) {
              return landedObj.origin;
            }
            const scopedObj = new URL(url);
            scopedObj.protocol = landedObj.protocol;
            scopedObj.hostname = landedObj.hostname;
            scopedObj.port = landedObj.port;
            return scopedObj.toString();
          }
          return landedObj.origin === startOrigin ? url : null;
        };

        const existingKeys = new Set(
          mapResults.map(link => startPageLinkKey(link.url)),
        );
        let robotsDeniedLanding = false;
        let robotsTimedOut = false;
        let acceptedScopeUrl = url;

        const additionalLinks = async (page: {
          url: string;
          links: Array<string>;
        }): Promise<Array<MapDocument> | null> => {
          const scopeUrl = resolveScopeForPage(page.url);
          if (!scopeUrl) {
            return null;
          }
          if (
            blocklist &&
            ((!isSameCanonicalUrl(url, page.url) &&
              blocklist.isBlocked(page.url, mapCtx, {
                origin: origin ?? null,
              })) ||
              (!isSameCanonicalUrl(url, scopeUrl) &&
                !isSameCanonicalUrl(page.url, scopeUrl) &&
                blocklist.isBlocked(scopeUrl, mapCtx, {
                  origin: origin ?? null,
                })))
          ) {
            return null;
          }
          const pageRobots = await checkRobots(page.url);
          if (pageRobots === "disallowed") {
            robotsDeniedLanding = true;
            return null;
          }
          if (pageRobots !== "allowed") {
            if (pageRobots === "aborted") {
              robotsTimedOut = true;
            }
            return null;
          }
          acceptedScopeUrl = scopeUrl;
          const pageScope: MapScopeOptions =
            scopeUrl === url
              ? scope
              : { ...scope, hostRedirectAlias: undefined };
          const pageKey = startPageLinkKey(
            checkAndUpdateURLForMap(
              page.url,
              crawlerOptions.ignoreQueryParameters ?? true,
            ).url,
          );
          const candidates = page.links.flatMap(link => {
            const rawTarget = URL.parse(link);
            if (
              !rawTarget ||
              !["http:", "https:"].includes(rawTarget.protocol) ||
              rawTarget.username ||
              rawTarget.password
            ) {
              return [];
            }
            const target = pageScope.hostRedirectAlias
              ? URL.parse(
                  rewriteRedirectedHostUrl(
                    rawTarget.href,
                    pageScope.hostRedirectAlias,
                  ),
                )
              : rawTarget;
            if (
              !target ||
              isMapUtilityPath(target.pathname) ||
              !isSameMapSite(target.href, scopeUrl) ||
              crawler.isFile(target.pathname)
            ) {
              return [];
            }
            target.hash = "";
            return [{ url: target.href }];
          });
          const seen = new Set([...seedKeys, pageKey, ...existingKeys]);
          const extra: Array<MapDocument> = [];
          for (const link of applyMapScope(candidates, scopeUrl, pageScope)) {
            const key = startPageLinkKey(link.url);
            if (seen.has(key)) {
              continue;
            }
            seen.add(key);
            if ((await checkRobots(link.url)) === "allowed") {
              extra.push(link);
            }
            if (signal.aborted || mapResults.length + extra.length >= limit) {
              break;
            }
          }
          return extra;
        };

        const isFilePath = (pathname: string) => crawler.isFile(pathname);
        const resolvedScopeOk = resolveScopeForPage(resolvedUrl) !== null;
        const [urlRobots, resolvedRobots] = await Promise.all([
          checkRobots(url),
          resolvedScopeOk
            ? checkRobots(resolvedUrl)
            : Promise.resolve("cap_exceeded" as const),
        ]);

        if (urlRobots === "aborted" || resolvedRobots === "aborted") {
          discovery = {
            outcome: hasNonSeedLinks() ? "links_found" : "timeout",
          };
        } else if (
          urlRobots === "disallowed" ||
          resolvedRobots === "disallowed"
        ) {
          discovery = {
            outcome: hasNonSeedLinks() ? "links_found" : "robots_disallowed",
          };
        } else if (!resolvedScopeOk || resolvedRobots !== "allowed") {
          discovery = {
            outcome: hasNonSeedLinks() ? "links_found" : "blocked_or_challenge",
          };
        } else {
          const step1 = await scrapeMapStartPage(
            resolvedUrl,
            options,
            internalOptions,
            deadline,
            0,
            isFilePath,
          );
          let extra =
            step1.kind === "html" ? await additionalLinks(step1) : null;
          let rendered: StartPageAttempt | null = null;

          const shouldRetryWithBrowser =
            !hasNonSeedLinks() &&
            !robotsDeniedLanding &&
            !robotsTimedOut &&
            (step1.kind === "html"
              ? extra !== null && extra.length === 0
              : step1.reason === "blocked_status" ||
                step1.reason === "http_error" ||
                step1.reason === "transport_error");

          if (shouldRetryWithBrowser) {
            rendered = await scrapeMapStartPage(
              resolvedUrl,
              options,
              internalOptions,
              deadline,
              START_PAGE_BROWSER_WAIT_MS,
              isFilePath,
            );
            if (rendered.kind === "html") {
              const renderedExtra = await additionalLinks(rendered);
              if (renderedExtra !== null) {
                extra = renderedExtra;
              }
            }
          }

          if (extra && extra.length > 0) {
            if (!hasNonSeedLinks() && !isSameMapSite(acceptedScopeUrl, url)) {
              effectiveScopeUrl = acceptedScopeUrl;
            }
            mapResults = mapResults.concat(extra).slice(0, limit);
          }

          const finalAttempt =
            rendered &&
            !(rendered.kind === "failed" && rendered.reason === "permit_busy")
              ? rendered
              : step1;
          if (hasNonSeedLinks()) {
            discovery = {
              outcome: "links_found",
              statusCode: finalAttempt.statusCode,
              landedUrl: finalAttempt.url,
            };
          } else if (robotsDeniedLanding) {
            discovery = { outcome: "robots_disallowed" };
          } else if (robotsTimedOut) {
            discovery = { outcome: "timeout" };
          } else if (rendered?.kind === "html") {
            const normalizedLanded = checkAndUpdateURLForMap(
              rendered.url,
              crawlerOptions.ignoreQueryParameters ?? true,
            ).url;
            const isSubpathScoped = Boolean(
              filterByPath && !allowExternalLinks && startPathname,
            );
            discovery = {
              outcome:
                !isSubpathScoped &&
                isVerifiedCleanSinglePage(rendered.rawHtml, rendered.title)
                  ? "verified_single_page"
                  : "blocked_or_challenge",
              statusCode: rendered.statusCode,
              landedUrl: normalizedLanded,
            };
          } else {
            const failure =
              finalAttempt.kind === "failed" ? finalAttempt : null;
            const reason = failure?.reason;
            discovery = {
              outcome:
                reason === "dns_error"
                  ? "dns_error"
                  : reason === "http_not_found"
                    ? "http_not_found"
                    : reason === "ssl_error"
                      ? "ssl_error"
                      : reason === "unsupported_file"
                        ? "unsupported_file"
                        : reason === "timeout"
                          ? "timeout"
                          : reason === "http_error"
                            ? "http_error"
                            : "blocked_or_challenge",
              statusCode: finalAttempt.statusCode,
              landedUrl: finalAttempt.url,
            };
          }
        }
      } catch {
        // Optional discovery must not discard sitemap results.
        discovery = {
          outcome: hasNonSeedLinks() ? "links_found" : "timeout",
        };
      }
    }
  }

  const mapState: MapState = {};
  if (hooks?.has("map.collect")) {
    mapResults = await applyMapCollectHook(mapResults, {
      ctx: mapCtx,
      url: effectiveScopeUrl,
      limit,
      scope,
      search,
      includeSubdomains: effectiveIncludeSubdomains,
      allowExternalLinks,
      ignoreCache,
      sitemap: crawlerOptions.sitemap,
      useIndex,
      maxSearchResults: maxFireEngineResults,
      abort,
      state: mapState,
      shadowSubpathExactHost,
    });
  } else {
    if (search) {
      mapResults = performCosineSimilarityV2(
        mapResults,
        search.toLowerCase(),
        createExactHostMatcher(effectiveScopeUrl),
      );
    }
    const sliced = mapResults.slice(0, limit);
    if (shadowSubpathExactHost) {
      logSubpathExactHostShadow(
        mapResults,
        sliced,
        effectiveScopeUrl,
        limit,
        Boolean(search),
      );
    }
    mapResults = sliced;
    if (hooks?.has("map.filter")) {
      mapResults = await applyMapFilterHook(mapResults, {
        ctx: mapCtx,
        url: effectiveScopeUrl,
        limit,
        state: mapState,
      });
    }
  }

  const totalTimeMs = Date.now() - functionStartTime;

  const mapOutput: MapResult = {
    success: true,
    mapResults,
    job_id: id,
    time_taken: totalTimeMs,
    ...(sitemapFound !== undefined && { sitemapFound }),
    state: mapState,
  };
  if (discovery) {
    mapOutput.discovery = discovery;
  }
  return mapOutput;
}

export async function buildPromptWithWebsiteStructure({
  basePrompt,
  url,
  teamId,
  orgId,
  flags,
  logger,
  limit = 50,
  includeSubdomains = true,
  allowExternalLinks = false,
  useIndex = true,
  maxFireEngineResults = 500,
  zeroDataRetention = false,
  ctx,
}: {
  basePrompt: string;
  url: string;
  teamId: string;
  orgId?: string | null;
  flags: TeamFlags | null;
  logger: Logger;
  limit?: number;
  includeSubdomains?: boolean;
  allowExternalLinks?: boolean;
  useIndex?: boolean;
  maxFireEngineResults?: number;
  zeroDataRetention?: boolean;
  ctx?: RequestContext;
}): Promise<{ prompt: string; websiteUrls: Array<string> }> {
  try {
    logger.debug("Getting website structure for prompt enhancement");
    const mapResult = await getMapResults({
      url,
      limit,
      includeSubdomains,
      crawlerOptions: { sitemap: "include" },
      teamId,
      orgId: orgId ?? null,
      flags,
      allowExternalLinks,
      filterByPath: false,
      useIndex,
      maxFireEngineResults,
      zeroDataRetention,
      ctx,
    });

    const websiteUrls = mapResult.mapResults.map(doc => doc.url);
    logger.debug("Found website URLs for prompt enhancement", {
      urlCount: websiteUrls.length,
      sampleUrls: websiteUrls.slice(0, 5),
    });

    const prompt = `${basePrompt}\n\n--- WEBSITE STRUCTURE ---\nThe website has the following URL structure (${websiteUrls.length} URLs found, here is a sample of the first ${Math.min(
      120,
      websiteUrls.length,
    )} URLs):\n${websiteUrls.slice(0, 120).join("\n")}\n\nBased on this structure and the user's request, generate appropriate crawler options.`;

    return { prompt, websiteUrls };
  } catch (error: unknown) {
    const parsedError = errorWithMessageSchema.safeParse(error);
    const message =
      error instanceof Error
        ? error.message
        : parsedError.success
          ? (parsedError.data.message ?? error)
          : error;
    logger.warn("Failed to get website structure for prompt enhancement", {
      error: message,
    });
    return { prompt: basePrompt, websiteUrls: [] };
  }
}
