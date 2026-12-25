import type { Logger } from "winston";
import type { SearchV2Response } from "../lib/entities";
import {
  DEFAULT_SERP_REDIRECT_TIMEOUT_MS,
  resolveSerpRedirects,
} from "../lib/serp-url";

export interface ResolveSearchRedirectsOptions {
  timeoutMs?: number;
  logger?: Logger;
}

/**
 * Replaces Google redirect wrapper URLs in a search response (web, news and
 * images) with their destination URLs. Returns the original response object
 * when nothing changed.
 */
export async function resolveSearchResultRedirects(
  response: SearchV2Response,
  options: ResolveSearchRedirectsOptions = {},
): Promise<SearchV2Response> {
  const urls = new Set<string>();
  for (const results of [response.web, response.news, response.images]) {
    for (const result of results ?? []) {
      if (result.url) {
        urls.add(result.url);
      }
    }
  }
  if (urls.size === 0) {
    return response;
  }

  const timeoutMs = Math.min(
    options.timeoutMs ?? DEFAULT_SERP_REDIRECT_TIMEOUT_MS,
    DEFAULT_SERP_REDIRECT_TIMEOUT_MS,
  );
  const resolved = await resolveSerpRedirects([...urls], {
    timeoutMs,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const unresolvedUrls = [...resolved].flatMap(([url, target]) =>
    target === null ? [url] : [],
  );
  if (unresolvedUrls.length > 0) {
    options.logger?.warn("Failed to resolve search result redirect URLs", {
      count: unresolvedUrls.length,
      urls: unresolvedUrls.slice(0, 5),
    });
  }

  const apply = <T extends { url?: string }>(
    results: Array<T> | undefined,
  ): Array<T> | undefined => {
    if (!results) {
      return results;
    }
    let changed = false;
    const mapped = results.map(result => {
      if (!result.url) {
        return result;
      }
      const target = resolved.get(result.url);
      if (!target || target === result.url) {
        return result;
      }
      changed = true;
      return { ...result, url: target };
    });
    return changed ? mapped : results;
  };

  const next: SearchV2Response = { ...response };
  let changed = false;
  const web = apply(response.web);
  if (web && web !== response.web) {
    next.web = web;
    changed = true;
  }
  const news = apply(response.news);
  if (news && news !== response.news) {
    next.news = news;
    changed = true;
  }
  const images = apply(response.images);
  if (images && images !== response.images) {
    next.images = images;
    changed = true;
  }
  return changed ? next : response;
}
