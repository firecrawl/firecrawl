/*
 * Search enrichment: an optional step that adds structured results next to a
 * search's results as `data.additionalResults`. An extension contributes at
 * most one enricher. It runs only when an enricher is installed and the
 * request explicitly sets `ultraSearch: true`.
 *
 * Enrichment never changes or fails a search. Enrichers get copies of the
 * results, every error is caught and logged, and a slow enricher is abandoned
 * after SEARCH_ENRICH_TIMEOUT_MS with the response left as it was.
 */
import type { Logger } from "winston";
import type {
  AdditionalSearchResultRecord,
  AdditionalSearchResults,
  AdditionalSearchResultsMeta,
  SearchV2Response,
} from "../lib/entities";
import type { SearchEnrichHandle, SearchState } from "./hooks";
import type { RequestBodies } from "./request";
import type { Caller, RequestContext } from "./request-context";

/** The longest a search waits for enrichment once its results exist. */
export const SEARCH_ENRICH_TIMEOUT_MS = 2000;

/** What an enricher is told about the search it enriches. */
export interface SearchEnrichInfo {
  ctx: RequestContext;
  caller: Caller | undefined;
  body: RequestBodies["search"];
  /** The query the search actually runs, after any search.plan rewrite. */
  query: string;
  state: SearchState;
  logger: Logger;
}

/** A read-only copy of one search result passed to an enricher. */
export interface SearchEnrichHit {
  readonly url: string;
  readonly title?: string;
  readonly description?: string;
  readonly group: "web" | "news";
  /** 1-based position within its group. */
  readonly position: number;
}

export interface SearchEnrichRequest extends SearchEnrichInfo {
  results: ReadonlyArray<SearchEnrichHit>;
  /** What `start` returned, or undefined when it is absent or failed. */
  handle: SearchEnrichHandle | undefined;
  /** Aborted when the search stops waiting for this enrichment. */
  signal: AbortSignal;
}

export interface SearchEnricher {
  /**
   * Called before the search runs, so work can start alongside it. Must
   * return promptly, without waiting on that work.
   */
  start?(info: SearchEnrichInfo): SearchEnrichHandle | undefined;
  /**
   * Called once results exist. Must be non-blocking so the timeout budget is
   * respected; returns structured results to add, or undefined.
   */
  enrich(
    request: SearchEnrichRequest,
  ): Promise<AdditionalSearchResults | undefined>;
}

/** An enrichment started for one search. */
export interface StartedSearchEnrichment {
  readonly enricher: SearchEnricher;
  readonly handle: SearchEnrichHandle | undefined;
}

/**
 * Starts enrichment for a search only when an enricher is installed and the
 * request explicitly sets `ultraSearch: true`. Never throws.
 */
export function startSearchEnrichment(
  enricher: SearchEnricher | undefined,
  info: SearchEnrichInfo,
): StartedSearchEnrichment | undefined {
  if (!enricher || info.body.ultraSearch !== true) {
    return undefined;
  }
  let handle: SearchEnrichHandle | undefined;
  try {
    handle = enricher.start?.(info);
  } catch (error: unknown) {
    info.logger.warn("Search enrichment start failed", { error });
    handle = undefined;
  }
  return Object.freeze({ enricher, handle });
}

function hitsOf(response: SearchV2Response): ReadonlyArray<SearchEnrichHit> {
  const hits: Array<SearchEnrichHit> = [];
  (response.web ?? []).forEach((result, index) => {
    hits.push(
      Object.freeze({
        url: result.url,
        title: result.title,
        description: result.description,
        group: "web" as const,
        position: index + 1,
      }),
    );
  });
  (response.news ?? []).forEach((result, index) => {
    if (!result.url) {
      return;
    }
    hits.push(
      Object.freeze({
        url: result.url,
        title: result.title,
        description: result.snippet,
        group: "news" as const,
        position: index + 1,
      }),
    );
  });
  return Object.freeze(hits);
}

function isRecord(value: unknown): value is AdditionalSearchResultRecord {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    !("kind" in value) ||
    !("data" in value)
  ) {
    return false;
  }
  return (
    typeof value.kind === "string" &&
    value.kind.length > 0 &&
    typeof value.data === "object" &&
    value.data !== null &&
    !Array.isArray(value.data)
  );
}

function isMeta(value: unknown): value is AdditionalSearchResultsMeta {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0
  );
}

function sanitized(
  value: AdditionalSearchResults | undefined,
  results: ReadonlyArray<SearchEnrichHit>,
): AdditionalSearchResults | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const urls = new Set(results.map(result => result.url));
  const enrichments = Array.isArray(value.enrichments)
    ? value.enrichments.filter(
        record =>
          isRecord(record) &&
          typeof record.matchedUrl === "string" &&
          urls.has(record.matchedUrl),
      )
    : [];
  const entities = Array.isArray(value.entities)
    ? value.entities.filter(isRecord)
    : [];
  const meta = isMeta(value.meta) ? value.meta : undefined;
  if (enrichments.length === 0 && entities.length === 0 && !meta) {
    return undefined;
  }
  const kept: AdditionalSearchResults = {};
  if (enrichments.length > 0) {
    kept.enrichments = enrichments;
  }
  if (entities.length > 0) {
    kept.entities = entities;
  }
  if (meta) {
    kept.meta = meta;
  }
  return kept;
}

/**
 * Runs a started enrichment against a search's results and returns what to
 * add as `additionalResults`, or undefined. Never throws, never waits longer
 * than SEARCH_ENRICH_TIMEOUT_MS, and never changes `response`.
 */
export async function applySearchEnrichment(
  started: StartedSearchEnrichment | undefined,
  response: SearchV2Response,
  info: SearchEnrichInfo,
): Promise<AdditionalSearchResults | undefined> {
  if (!started) {
    return undefined;
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const results = hitsOf(response);
    const timedOut = new Promise<undefined>(resolve => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(undefined);
      }, SEARCH_ENRICH_TIMEOUT_MS);
    });
    const pending = Promise.resolve()
      .then(() =>
        started.enricher.enrich({
          ...info,
          results,
          handle: started.handle,
          signal: controller.signal,
        }),
      )
      .catch((error: unknown) => {
        info.logger.warn("Search enrichment failed", { error });
        return undefined;
      });
    return sanitized(await Promise.race([pending, timedOut]), results);
  } catch (error: unknown) {
    info.logger.warn("Search enrichment failed", { error });
    return undefined;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
