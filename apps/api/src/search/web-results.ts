import { Semaphore } from "async-mutex";
import { fetch } from "undici";
import type { WebSearchResult } from "../lib/entities";
import { checkVendor } from "../lib/vendors";
import { isSafePublicHttpUrl } from "../lib/validateUrl";
import { getSecureDispatcherNoRedirects } from "../scraper/scrapeURL/engines/utils/safeFetch";
import type { SearchQuery } from "../service/search-providers";
import { matchesDomains } from "./operators";

function isGoogleWrapper(url: URL): boolean {
  return (
    (url.hostname === "www.google.com" || url.hostname === "google.com") &&
    (url.pathname === "/goto" || url.pathname === "/url")
  );
}

// Do not introduce a new external request for restricted searches.
function canResolveGoto({ ctx, usOnly, enterprise }: SearchQuery): boolean {
  return (
    !ctx?.zeroDataRetention &&
    !ctx?.lockdown &&
    !enterprise?.some(mode => mode === "zdr" || mode === "anon") &&
    !checkVendor(ctx, "google-redirects", { usOnly }).wouldDeny
  );
}

async function readRedirect(url: URL, signal: AbortSignal) {
  try {
    signal.throwIfAborted();
    const response = await fetch(url.href, {
      redirect: "manual",
      dispatcher: getSecureDispatcherNoRedirects(),
      signal,
    });
    void response.body?.cancel().catch(() => {});
    return [301, 302, 303, 307, 308].includes(response.status)
      ? response.headers.get("location")
      : null;
  } catch {
    return null;
  }
}

/** Resolve Google web hits before matching domains. Never fetch the destination. */
export async function filterWebResults(
  web: Array<WebSearchResult>,
  query: SearchQuery,
): Promise<Array<WebSearchResult>> {
  const { includeDomains, excludeDomains } = query;
  const restricted = includeDomains?.length || excludeDomains?.length;
  const limit = new Semaphore(5);
  let signal: AbortSignal | undefined;
  let allowLookup: boolean | undefined;

  async function resolve(hit: WebSearchResult) {
    const url = URL.parse(hit.url);
    if (!url || !isGoogleWrapper(url)) {
      return hit;
    }

    let target: string | null = null;
    if (url.pathname === "/url") {
      target = url.searchParams.get("q") || url.searchParams.get("url");
    } else if (
      (url.origin === "https://www.google.com" ||
        url.origin === "https://google.com") &&
      !url.username &&
      !url.password &&
      url.searchParams.get("url") &&
      (allowLookup ??= canResolveGoto(query))
    ) {
      // Opaque /goto tokens need one Google request. Share a deadline across
      // the batch so queued lookups cannot multiply the search timeout.
      if (!signal) {
        const timeout = AbortSignal.timeout(
          Math.min(query.timeout ?? 2000, 2000),
        );
        signal = query.abort
          ? AbortSignal.any([query.abort, timeout])
          : timeout;
      }
      const deadline = signal;
      target = await limit.runExclusive(() => readRedirect(url, deadline));
    }

    const destination = target && URL.parse(target);
    if (
      !destination ||
      !isSafePublicHttpUrl(destination) ||
      isGoogleWrapper(destination)
    ) {
      // An unknown destination cannot satisfy even an exclusion-only filter.
      return restricted ? null : hit;
    }
    return { ...hit, url: destination.href };
  }

  const resolved = await Promise.all(web.map(resolve));
  return resolved.filter(
    (hit): hit is WebSearchResult =>
      hit !== null && matchesDomains(hit.url, includeDomains, excludeDomains),
  );
}
