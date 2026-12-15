import type { Logger } from "winston";
import { search } from "./v2";
import type {
  SearchV2Response,
  SearchResultType,
  WebSearchResult,
  SearchResultCountsBySource,
  SearchResultCategoriesBySource,
} from "../lib/entities";
import {
  countSearchResultsBySource,
  collectSearchResultCategories,
} from "../lib/entities";
import type { CategoryOption } from "../lib/search-query-builder";
import {
  buildSearchQuery,
  getCategoryFromUrl,
} from "../lib/search-query-builder";
import type {
  Document,
  ScrapeOptions,
  TeamFlags,
} from "../controllers/v2/types";
import {
  getItemsToScrape,
  scrapeSearchResults,
  mergeScrapedContent,
} from "./scrape";
import {
  matchesQueryOperators,
  planOperatorQuery,
  siteHostnames,
} from "./operators";
import type { BillingMetadata } from "../lib/billing-types";
import type { TeamPlanClass } from "../service/search-providers";
import { contextUsOnly, requestContext } from "../lib/request-context";
import type { InfoOf, SearchHit, SearchState } from "../service/hooks";
import type { SearchRequest } from "../service/request";
import type { RequestContext } from "../service/request-context";
import { installedService } from "../service/service";
import { applySearchPlanHook } from "./plan-hook";

interface SearchOptions {
  query: string;
  limit: number;
  tbs?: string;
  filter?: string;
  lang?: string;
  country?: string;
  location?: string;
  safe?: boolean;
  sources: Array<{ type: string }>;
  categories?: Array<CategoryOption | { type: string; sites?: Array<string> }>;
  includeDomains?: Array<string>;
  excludeDomains?: Array<string>;
  enterprise?: Array<"default" | "anon" | "zdr">;
  scrapeOptions?: ScrapeOptions;
  highlights?: boolean;
  domainTools?: boolean;
  toolDetail?: "compact" | "summary" | "full";
  inferToolQuery?: boolean;
  autoTools?: boolean;
  toolFusion?: boolean;
  timeout: number;
}

interface SearchContext {
  teamId: string;
  orgId?: string | null;
  origin: string;
  integration?: string | null;
  clientOrigin?: string;
  clientSession?: string;
  clientThread?: string;
  apiKeyId: number | null;
  flags: TeamFlags;
  concurrencyLimit?: number;
  rateLimitMultiplier?: number;
  teamPlanClass: TeamPlanClass | undefined;
  requestId: string;
  jobId: string;
  apiVersion: string;
  bypassBilling?: boolean;
  zeroDataRetention?: boolean;
  billing?: BillingMetadata;
  agentIndexOnly?: boolean;
  keylessReserved?: boolean;
  threatProtectionPolicy?: unknown;
  safeModeBypassed?: boolean;
  workContactOnly?: boolean;
  ctx?: RequestContext;
  body?: SearchRequest;
  planApplied?: boolean;
  state?: SearchState;
}

interface SearchExecuteResult {
  usOnlyWarning?: string;
  toolsWarning?: string;
  toolsAuto?: boolean;
  toolsUnavailable?: boolean;
  toolFusion: boolean;
  skillsDiscovered?: boolean;
  response: SearchV2Response;
  totalResultsCount: number;
  billableResultsCount: number;
  resultCountsBySource: SearchResultCountsBySource;
  resultCategories: SearchResultCategoriesBySource;
  indexResultsCount: number;
  threatDecisions: Array<unknown>;
  scrapedDocuments: Array<Document>;
  searchTypes: Array<SearchResultType>;
  scrapeFormats: Array<string>;
  shouldScrape: boolean;
}

type SearchRequestFallback = SearchRequest & {
  enterprise?: SearchOptions["enterprise"];
  highlights?: SearchOptions["highlights"];
  domainTools?: SearchOptions["domainTools"];
  toolDetail?: SearchOptions["toolDetail"];
};

function isCoreSearchSource(type: string): type is SearchResultType {
  return type === "web" || type === "images" || type === "news";
}

function nonEmpty(list: Array<string>): Array<string> | undefined {
  return list.length > 0 ? list : undefined;
}

const SEARCH_PAGE_SIZE = 10;
const MAX_SEARCH_RESULTS = 100;
const ENABLED_FLAG_VALUES = new Set(["true", "1", "yes", "on"]);

function isLazyPaginationEnabled(): boolean {
  const raw = process.env.SEARCH_LAZY_PAGINATION?.trim().toLowerCase();
  return raw !== undefined && ENABLED_FLAG_VALUES.has(raw);
}

function normalizeSearchResultUrl(
  rawUrl: string | undefined,
): string | undefined {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return undefined;
  }
  try {
    const parsed = new URL(trimmed);
    const hostname = parsed.hostname.toLowerCase().replace(/^www./, "");
    const port = parsed.port ? `:${parsed.port}` : "";
    const pathname =
      parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
    return `${hostname}${port}${pathname}${parsed.search}`;
  } catch {
    const fallback = trimmed
      .replace(/^https?:\/\//i, "")
      .replace(/^www\./i, "")
      .replace(/\/+$/, "");
    return fallback || undefined;
  }
}

function webResultKey(item: { url?: string }): string | undefined {
  return normalizeSearchResultUrl(item.url);
}

function imageResultKey(item: {
  imageUrl?: string;
  url?: string;
}): string | undefined {
  return (
    normalizeSearchResultUrl(item.imageUrl) ??
    normalizeSearchResultUrl(item.url)
  );
}

function collectResultKeys(
  target: Record<SearchResultType, Set<string>>,
  response: SearchV2Response,
): void {
  for (const item of response.web ?? []) {
    const key = webResultKey(item);
    if (key) {
      target.web.add(key);
    }
  }
  for (const item of response.news ?? []) {
    const key = webResultKey(item);
    if (key) {
      target.news.add(key);
    }
  }
  for (const item of response.images ?? []) {
    const key = imageResultKey(item);
    if (key) {
      target.images.add(key);
    }
  }
}

function dedupeBackfillBatch<T>(
  items: Array<T> | undefined,
  seen: ReadonlySet<string>,
  getKey: (item: NoInfer<T>) => string | undefined,
): Array<T> | undefined {
  if (!items || items.length === 0) {
    return undefined;
  }
  const seenInBatch = new Set<string>();
  const unique: Array<T> = [];
  for (const item of items) {
    const key = getKey(item);
    if (key) {
      if (seen.has(key) || seenInBatch.has(key)) {
        continue;
      }
      seenInBatch.add(key);
    }
    unique.push(item);
  }
  return unique.length > 0 ? unique : undefined;
}

type SearchHooks = NonNullable<ReturnType<typeof installedService>>["hooks"];

async function applySearchResultsHooks(
  targetResponse: SearchV2Response,
  hooks: SearchHooks,
  hookContext: { ctx: RequestContext; body: SearchRequest },
  searchState: SearchState,
  logger: Logger,
  backfill = false,
): Promise<void> {
  type NewsItem = NonNullable<SearchV2Response["news"]>[number];
  type ImageItem = NonNullable<SearchV2Response["images"]>[number];
  type ResultEntry =
    | { group: "web"; item: WebSearchResult }
    | { group: "news"; item: NewsItem }
    | { group: "images"; item: ImageItem };

  const hits: Array<SearchHit> = [];
  const byRef = new Map<SearchHit, ResultEntry>();
  const byUrl = new Map<string, Array<ResultEntry>>();
  const newsWithoutUrl: Array<{ index: number; item: NewsItem }> = [];
  const imagesWithoutUrl: Array<{ index: number; item: ImageItem }> = [];

  const record = (hit: SearchHit, entry: ResultEntry) => {
    hits.push(hit);
    byRef.set(hit, entry);
    const bucket = byUrl.get(hit.url);
    if (bucket) {
      bucket.push(entry);
    } else {
      byUrl.set(hit.url, [entry]);
    }
  };

  const hadWeb = targetResponse.web !== undefined;
  const hadNews = targetResponse.news !== undefined;
  const hadImages = targetResponse.images !== undefined;

  if (targetResponse.web) {
    for (const item of targetResponse.web) {
      const hit: SearchHit = {
        url: item.url,
        title: item.title,
        description: item.description,
        group: "web",
      };
      if (item.category !== undefined) {
        hit.category = item.category;
      }
      record(hit, { group: "web", item });
    }
  }

  if (targetResponse.news) {
    for (let i = 0; i < targetResponse.news.length; i++) {
      const item = targetResponse.news[i];
      if (!item.url) {
        newsWithoutUrl.push({ index: i, item });
        continue;
      }
      const hit: SearchHit = {
        url: item.url,
        title: item.title,
        description: item.snippet,
        group: "news",
      };
      if (item.category !== undefined) {
        hit.category = item.category;
      }
      if (item.imageUrl !== undefined) {
        hit.imageUrl = item.imageUrl;
      }
      record(hit, { group: "news", item });
    }
  }

  if (targetResponse.images) {
    for (let i = 0; i < targetResponse.images.length; i++) {
      const item = targetResponse.images[i];
      if (!item.url) {
        imagesWithoutUrl.push({ index: i, item });
        continue;
      }
      const hit: SearchHit = {
        url: item.url,
        title: item.title,
        group: "images",
      };
      if (item.imageUrl !== undefined) {
        hit.imageUrl = item.imageUrl;
      }
      if (item.imageWidth !== undefined) {
        hit.imageWidth = item.imageWidth;
      }
      if (item.imageHeight !== undefined) {
        hit.imageHeight = item.imageHeight;
      }
      record(hit, { group: "images", item });
    }
  }

  const transformInfo: InfoOf<"search.results"> = {
    ctx: hookContext.ctx,
    body: hookContext.body,
    state: searchState,
    response: targetResponse,
    logger,
  };
  if (backfill) {
    transformInfo.backfill = true;
  }
  const transformed = await hooks.transform(
    "search.results",
    hits,
    transformInfo,
  );

  const nextWeb: Array<WebSearchResult> = [];
  const nextNews: Array<NewsItem> = [];
  const nextImages: Array<ImageItem> = [];
  const consumed = new Set<ResultEntry>();

  for (const hit of transformed) {
    let entry = byRef.get(hit);
    if (entry && consumed.has(entry)) {
      entry = undefined;
    }
    if (!entry) {
      const candidates = byUrl.get(hit.url);
      if (candidates) {
        entry = hit.group
          ? candidates.find(
              candidate =>
                !consumed.has(candidate) && candidate.group === hit.group,
            )
          : candidates.find(candidate => !consumed.has(candidate));
      }
    }
    if (entry) {
      consumed.add(entry);
      if (entry.group === "web") {
        const merged: WebSearchResult = {
          ...entry.item,
          url: hit.url,
          title: hit.title ?? entry.item.title,
          description: hit.description ?? entry.item.description,
        };
        if (hit.category !== undefined) {
          merged.category = hit.category;
        }
        nextWeb.push(merged);
      } else if (entry.group === "news") {
        const merged: NewsItem = {
          ...entry.item,
          url: hit.url,
          title: hit.title ?? entry.item.title,
          snippet: hit.description ?? entry.item.snippet,
        };
        if (hit.category !== undefined) {
          merged.category = hit.category;
        }
        if (hit.imageUrl !== undefined) {
          merged.imageUrl = hit.imageUrl;
        }
        nextNews.push(merged);
      } else {
        const merged: ImageItem = {
          ...entry.item,
          url: hit.url,
          title: hit.title ?? entry.item.title,
        };
        if (hit.imageUrl !== undefined) {
          merged.imageUrl = hit.imageUrl;
        }
        if (hit.imageWidth !== undefined) {
          merged.imageWidth = hit.imageWidth;
        }
        if (hit.imageHeight !== undefined) {
          merged.imageHeight = hit.imageHeight;
        }
        nextImages.push(merged);
      }
    } else if (hit.group === "news") {
      const added: NewsItem = {
        url: hit.url,
        title: hit.title ?? "",
        snippet: hit.description ?? "",
      };
      if (hit.category !== undefined) {
        added.category = hit.category;
      }
      if (hit.imageUrl !== undefined) {
        added.imageUrl = hit.imageUrl;
      }
      nextNews.push(added);
    } else if (hit.group === "images") {
      const added: ImageItem = {
        url: hit.url,
        title: hit.title ?? "",
      };
      if (hit.imageUrl !== undefined) {
        added.imageUrl = hit.imageUrl;
      }
      if (hit.imageWidth !== undefined) {
        added.imageWidth = hit.imageWidth;
      }
      if (hit.imageHeight !== undefined) {
        added.imageHeight = hit.imageHeight;
      }
      nextImages.push(added);
    } else {
      const added: WebSearchResult = {
        url: hit.url,
        title: hit.title ?? "",
        description: hit.description ?? "",
      };
      if (hit.category !== undefined) {
        added.category = hit.category;
      }
      nextWeb.push(added);
    }
  }

  for (const { index, item } of newsWithoutUrl) {
    nextNews.splice(Math.min(index, nextNews.length), 0, item);
  }
  for (const { index, item } of imagesWithoutUrl) {
    nextImages.splice(Math.min(index, nextImages.length), 0, item);
  }

  if (hadWeb || nextWeb.length > 0) {
    targetResponse.web = nextWeb.map((item, index) => ({
      ...item,
      position: index + 1,
    }));
  }
  if (hadNews || nextNews.length > 0) {
    targetResponse.news = nextNews.map((item, index) => ({
      ...item,
      position: index + 1,
    }));
  }
  if (hadImages || nextImages.length > 0) {
    targetResponse.images = nextImages.map((item, index) => ({
      ...item,
      position: index + 1,
    }));
  }
}

function mergeBackfillResults<T extends { position?: number }>(
  existing: Array<T> | undefined,
  backfill: Array<T> | undefined,
  limit: number,
  getKey: (item: NoInfer<T>) => string | undefined,
): Array<T> | undefined {
  if (!backfill || backfill.length === 0) {
    return existing;
  }
  const base = existing ?? [];
  const seen = new Set<string>();
  for (const item of base) {
    const key = getKey(item);
    if (key) {
      seen.add(key);
    }
  }
  const merged = [...base];
  for (const item of backfill) {
    if (merged.length >= limit) {
      break;
    }
    const key = getKey(item);
    if (key) {
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
    }
    merged.push(item);
  }
  if (merged.length === base.length) {
    return existing;
  }
  return merged.map((item, index) => ({ ...item, position: index + 1 }));
}

function buildSearchRequestFallback(
  options: SearchOptions,
  context: SearchContext,
): SearchRequest {
  const fallbackCategories: NonNullable<SearchRequest["categories"]> = (
    options.categories ?? []
  ).map(category =>
    typeof category === "string" ? { type: category } : category,
  );
  const fallback: SearchRequestFallback = {
    query: options.query,
    limit: options.limit,
    tbs: options.tbs,
    filter: options.filter,
    sources: options.sources,
    categories: fallbackCategories,
    includeDomains: options.includeDomains,
    excludeDomains: options.excludeDomains,
    lang: options.lang ?? "en",
    safe: options.safe,
    enterprise: options.enterprise,
    country: options.country,
    location: options.location,
    origin: context.origin ?? "api",
    integration: context.integration ?? null,
    timeout: options.timeout,
    ignoreInvalidURLs: false,
    asyncScraping: false,
    highlights: options.highlights,
    domainTools: options.domainTools,
    toolDetail: options.toolDetail ?? "compact",
    scrapeOptions: options.scrapeOptions,
  };
  return fallback;
}

export async function executeSearch(
  options: SearchOptions,
  context: SearchContext,
  logger: Logger,
): Promise<SearchExecuteResult> {
  let { query, limit, sources } = options;
  const { categories, scrapeOptions } = options;
  const {
    teamId,
    orgId,
    origin,
    apiKeyId,
    flags,
    requestId,
    bypassBilling,
    zeroDataRetention,
    billing,
  } = context;

  const hooks = installedService()?.hooks;
  const shouldRunPlan =
    !context.planApplied && Boolean(hooks?.has("search.plan"));
  const hasResultsHook = Boolean(hooks?.has("search.results"));
  const hookContext =
    shouldRunPlan || hasResultsHook
      ? {
          ctx:
            context.ctx ??
            requestContext({
              teamId,
              zeroDataRetention,
              flags: flags ?? undefined,
              orgId: orgId ?? null,
              apiKeyId,
              billing,
            }),
          body: context.body ?? buildSearchRequestFallback(options, context),
        }
      : undefined;

  const searchState: SearchState = context.state ?? {};

  if (shouldRunPlan && hookContext) {
    const planned = await applySearchPlanHook(
      { query, limit, sources },
      {
        ctx: hookContext.ctx,
        body: hookContext.body,
        state: searchState,
        logger,
      },
    );
    query = planned.query;
    limit = planned.limit;
    sources = planned.sources;
  }

  const lazyPagination = isLazyPaginationEnabled();
  const initialNumResults = lazyPagination
    ? Math.min(
        Math.ceil(limit / SEARCH_PAGE_SIZE) * SEARCH_PAGE_SIZE,
        MAX_SEARCH_RESULTS,
      )
    : Math.floor(limit * 2);
  const usOnly = contextUsOnly(context.ctx, { flags });

  logger.info("Searching for results");

  const searchTypes: Array<SearchResultType> = [];
  const seenSearchTypes = new Set<SearchResultType>();
  for (const source of sources) {
    if (isCoreSearchSource(source.type) && !seenSearchTypes.has(source.type)) {
      seenSearchTypes.add(source.type);
      searchTypes.push(source.type);
    }
  }
  const operatorPlan = planOperatorQuery(query);
  const { operators } = operatorPlan;
  const queryCategories: Array<CategoryOption> | undefined =
    categories?.flatMap((category): Array<CategoryOption> => {
      if (typeof category === "string") {
        return [category];
      }
      switch (category.type) {
        case "research":
        case "pdf":
        case "developer":
        case "gov":
          return [{ type: category.type, sites: category.sites }];
        default:
          return [];
      }
    });
  const { query: searchQuery, categoryMap } = buildSearchQuery(
    operatorPlan.query,
    queryCategories,
    {
      includeDomains: options.includeDomains,
      excludeDomains: options.excludeDomains,
    },
  );

  const baseSearchParams = {
    query: searchQuery,
    logger,
    requestId: context.requestId,
    advanced: false,
    tbs: options.tbs,
    filter: options.filter,
    lang: options.lang,
    country: options.country,
    location: options.location,
    safe: options.safe,
    enterprise: options.enterprise,
    includeDomains: options.includeDomains?.length
      ? options.includeDomains
      : nonEmpty(siteHostnames(operators.sites)),
    excludeDomains: nonEmpty([
      ...(options.excludeDomains ?? []),
      ...operators.excludedSites.filter(site => !site.includes("/")),
    ]),
    usOnly,
    teamPlanClass: context.teamPlanClass,
    ctx: context.ctx,
  };

  const webSearchPromise =
    searchTypes.length === 0
      ? null
      : search({
          ...baseSearchParams,
          num_results: operatorPlan.relaxed
            ? Math.max(initialNumResults, Math.min(limit * 5, 100))
            : initialNumResults,
          type: searchTypes,
        });

  const searchResponse: SearchV2Response =
    webSearchPromise === null ? {} : await webSearchPromise;

  const rawCounts: Record<SearchResultType, number> = {
    web: searchResponse.web?.length ?? 0,
    news: searchResponse.news?.length ?? 0,
    images: searchResponse.images?.length ?? 0,
  };

  if (Array.isArray(searchState.routedResults)) {
    const routedWeb = searchState.routedResults;
    searchResponse.web = (
      searchResponse.web
        ? [...routedWeb, ...searchResponse.web]
        : [...routedWeb]
    ).map((result, index) => ({ ...result, position: index + 1 }));
  }

  const seenRawKeys: Record<SearchResultType, Set<string>> | undefined =
    lazyPagination
      ? {
          web: new Set<string>(),
          news: new Set<string>(),
          images: new Set<string>(),
        }
      : undefined;
  if (seenRawKeys) {
    collectResultKeys(seenRawKeys, searchResponse);
  }

  const keepOperatorMatches = <
    T extends { url?: string; title?: string; position?: number },
  >(
    results: Array<T> | undefined,
  ): Array<T> | undefined => {
    const kept = results?.filter(result =>
      matchesQueryOperators(result, operatorPlan),
    );
    return kept?.length === results?.length
      ? results
      : kept?.map((result, index) => ({ ...result, position: index + 1 }));
  };
  searchResponse.web = keepOperatorMatches(searchResponse.web);
  searchResponse.news = keepOperatorMatches(searchResponse.news);
  searchResponse.images = keepOperatorMatches(searchResponse.images);

  if (hooks?.has("search.results") && hookContext) {
    await applySearchResultsHooks(
      searchResponse,
      hooks,
      hookContext,
      searchState,
      logger,
    );
  }

  const isZdr = options.enterprise?.includes("zdr") === true;
  if (
    seenRawKeys &&
    !operatorPlan.relaxed &&
    !usOnly &&
    !isZdr &&
    searchTypes.length > 0 &&
    limit > 0 &&
    initialNumResults < MAX_SEARCH_RESULTS
  ) {
    const minRawForBackfill = Math.ceil(initialNumResults / 2);
    const shortfallTypes = searchTypes.filter(
      type =>
        rawCounts[type] >= minRawForBackfill &&
        (searchResponse[type]?.length ?? 0) < limit,
    );

    if (shortfallTypes.length > 0) {
      collectResultKeys(seenRawKeys, searchResponse);

      const backfillResponse = await search({
        ...baseSearchParams,
        num_results: SEARCH_PAGE_SIZE,
        page: initialNumResults / SEARCH_PAGE_SIZE + 1,
        type: shortfallTypes,
      });

      const backfillDelta: SearchV2Response = {};
      for (const type of shortfallTypes) {
        switch (type) {
          case "web":
            backfillDelta.web = dedupeBackfillBatch(
              keepOperatorMatches(backfillResponse.web),
              seenRawKeys.web,
              webResultKey,
            );
            break;
          case "news":
            backfillDelta.news = dedupeBackfillBatch(
              keepOperatorMatches(backfillResponse.news),
              seenRawKeys.news,
              webResultKey,
            );
            break;
          case "images":
            backfillDelta.images = dedupeBackfillBatch(
              keepOperatorMatches(backfillResponse.images),
              seenRawKeys.images,
              imageResultKey,
            );
            break;
          default: {
            const _exhaustive: never = type;
            void _exhaustive;
          }
        }
      }

      const hasBackfillResults = shortfallTypes.some(
        type => (backfillDelta[type]?.length ?? 0) > 0,
      );

      if (hasBackfillResults && hooks?.has("search.results") && hookContext) {
        const priorThreatDecisions = Array.isArray(searchState.threatDecisions)
          ? [...searchState.threatDecisions]
          : undefined;
        if (priorThreatDecisions) {
          searchState.threatDecisions = undefined;
        }
        let hookSucceeded = false;
        try {
          await applySearchResultsHooks(
            backfillDelta,
            hooks,
            hookContext,
            searchState,
            logger,
            true,
          );
          hookSucceeded = true;
        } finally {
          if (priorThreatDecisions) {
            const backfillThreatDecisions =
              hookSucceeded && Array.isArray(searchState.threatDecisions)
                ? searchState.threatDecisions
                : [];
            searchState.threatDecisions = [
              ...priorThreatDecisions,
              ...backfillThreatDecisions,
            ];
          }
        }
      }

      for (const type of shortfallTypes) {
        switch (type) {
          case "web":
            searchResponse.web = mergeBackfillResults(
              searchResponse.web,
              backfillDelta.web,
              limit,
              webResultKey,
            );
            break;
          case "news":
            searchResponse.news = mergeBackfillResults(
              searchResponse.news,
              backfillDelta.news,
              limit,
              webResultKey,
            );
            break;
          case "images":
            searchResponse.images = mergeBackfillResults(
              searchResponse.images,
              backfillDelta.images,
              limit,
              imageResultKey,
            );
            break;
          default: {
            const _exhaustive: never = type;
            void _exhaustive;
          }
        }
      }
    }
  }

  const threatDecisions: Array<unknown> = Array.isArray(
    searchState.threatDecisions,
  )
    ? searchState.threatDecisions
    : [];

  if (searchResponse.web && searchResponse.web.length > 0) {
    searchResponse.web = searchResponse.web.map(result => ({
      ...result,
      category: result.category ?? getCategoryFromUrl(result.url, categoryMap),
    }));
  }

  if (searchResponse.news && searchResponse.news.length > 0) {
    searchResponse.news = searchResponse.news.map(result => ({
      ...result,
      category:
        result.category ??
        (result.url ? getCategoryFromUrl(result.url, categoryMap) : undefined),
    }));
  }

  let totalResultsCount = 0;

  if (searchResponse.web && searchResponse.web.length > 0) {
    if (searchResponse.web.length > limit) {
      searchResponse.web = searchResponse.web.slice(0, limit);
    }
    totalResultsCount += searchResponse.web.length;
  }

  if (searchResponse.images && searchResponse.images.length > 0) {
    if (searchResponse.images.length > limit) {
      searchResponse.images = searchResponse.images.slice(0, limit);
    }
    totalResultsCount += searchResponse.images.length;
  }

  if (searchResponse.news && searchResponse.news.length > 0) {
    if (searchResponse.news.length > limit) {
      searchResponse.news = searchResponse.news.slice(0, limit);
    }
    totalResultsCount += searchResponse.news.length;
  }

  const nonBillableResultsCount =
    typeof searchState.nonBillableResultsCount === "number" &&
    Number.isFinite(searchState.nonBillableResultsCount) &&
    searchState.nonBillableResultsCount > 0
      ? Math.floor(searchState.nonBillableResultsCount)
      : 0;
  const billableResultsCount = Math.max(
    0,
    totalResultsCount - nonBillableResultsCount,
  );
  let scrapedDocuments: Array<Document> = [];

  const shouldScrape =
    scrapeOptions?.formats && scrapeOptions.formats.length > 0;

  if (shouldScrape && scrapeOptions) {
    const itemsToScrape = await getItemsToScrape(searchResponse, flags, {
      team_id: teamId,
      org_id: orgId ?? null,
      origin,
      zeroDataRetention,
      ctx: context.ctx,
      scrapeOptions,
    });

    if (itemsToScrape.length > 0) {
      const scrapeOpts: Parameters<typeof scrapeSearchResults>[1] = {
        teamId,
        orgId: orgId ?? null,
        origin,
        timeout: options.timeout,
        scrapeOptions,
        bypassBilling: bypassBilling ?? false,
        apiKeyId,
        zeroDataRetention,
        requestId,
        billing,
        agentIndexOnly: context.agentIndexOnly,
        keylessReserved: context.keylessReserved,
        ctx: context.ctx,
      };
      if (context.workContactOnly) {
        scrapeOpts.workContactOnly = true;
      }
      if (context.concurrencyLimit !== undefined) {
        scrapeOpts.concurrencyLimit = context.concurrencyLimit;
      }
      if (context.rateLimitMultiplier !== undefined) {
        scrapeOpts.rateLimitMultiplier = context.rateLimitMultiplier;
      }

      const allDocsWithCostTracking = await scrapeSearchResults(
        itemsToScrape.map(i => i.scrapeInput),
        scrapeOpts,
        logger,
        flags,
      );

      mergeScrapedContent(
        searchResponse,
        itemsToScrape,
        allDocsWithCostTracking,
      );
      scrapedDocuments = allDocsWithCostTracking.map(item => item.document);
    }
  }

  const scrapeFormats = scrapeOptions?.formats
    ? scrapeOptions.formats.map(f => (typeof f === "string" ? f : f.type))
    : [];

  return {
    response: searchResponse,
    toolFusion: false,
    totalResultsCount,
    billableResultsCount,
    resultCountsBySource: countSearchResultsBySource(searchResponse),
    resultCategories: collectSearchResultCategories(searchResponse),
    indexResultsCount:
      typeof searchState.indexResultsCount === "number" &&
      Number.isFinite(searchState.indexResultsCount) &&
      searchState.indexResultsCount >= 0
        ? Math.floor(searchState.indexResultsCount)
        : 0,
    threatDecisions,
    scrapedDocuments,
    searchTypes,
    scrapeFormats,
    shouldScrape: shouldScrape ?? false,
  };
}
