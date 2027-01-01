import { fetch as undiciFetch } from "undici";
import { config } from "../config";
import { sampled } from "./rollout";
import { parseHostname } from "./url-utils";

type SerpEngine =
  | "Google"
  | "Bing"
  | "DuckDuckGo"
  | "Brave"
  | "Yahoo"
  | "Baidu"
  | "Yandex"
  | "Ecosia"
  | "Startpage";

type SerpPage = { engine: SerpEngine; query: string };

const MAX_QUERY_CHARS = 200;

function queryParam(params: URLSearchParams, ...names: Array<string>): string {
  for (const name of names) {
    const value = (params.get(name) ?? "").trim();
    if (value) {
      return value.slice(0, MAX_QUERY_CHARS);
    }
  }
  return "";
}

function engineAndQuery(url: URL): SerpPage | null {
  const host = url.hostname.toLowerCase();
  const parsedHost = parseHostname(host);
  const domain = parsedHost.domain ?? "";
  const domainWithoutSuffix = parsedHost.domainWithoutSuffix ?? "";
  const subdomain = parsedHost.subdomain ?? "";
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const params = url.searchParams;
  const bareOrWww = subdomain === "" || subdomain === "www";
  const page = (
    engine: SerpEngine,
    matches: boolean,
    ...names: Array<string>
  ) => {
    const query = matches ? queryParam(params, ...names) : "";
    return query ? { engine, query } : null;
  };

  if (domainWithoutSuffix === "google" && bareOrWww) {
    return page("Google", path === "/search", "q");
  }
  if (domain === "bing.com") {
    return page("Bing", path === "/search", "q");
  }
  if (domain === "duckduckgo.com") {
    return page(
      "DuckDuckGo",
      path === "/" || path === "/html" || path === "/lite",
      "q",
    );
  }
  if (host === "search.brave.com") {
    return page("Brave", path === "/search", "q");
  }
  if (
    domainWithoutSuffix === "yahoo" &&
    (subdomain === "search" || subdomain.endsWith(".search"))
  ) {
    // Yahoo appends tracking after a semicolon: /search;_ylt=...
    return page("Yahoo", /^\/search(?:[/;]|$)/.test(path), "p", "q");
  }
  if (domain === "baidu.com" && bareOrWww) {
    return page("Baidu", path === "/s", "wd", "word");
  }
  if (domainWithoutSuffix === "yandex" && bareOrWww) {
    return page("Yandex", path === "/search", "text");
  }
  if (domain === "ecosia.org") {
    return page("Ecosia", path === "/search", "q");
  }
  if (domain === "startpage.com") {
    return page(
      "Startpage",
      path === "/do/search" || path === "/sp/search",
      "q",
      "query",
    );
  }
  return null;
}

/**
 * Returns the search engine and query when the URL is a results page for a
 * query (google.*\/search?q=, bing.com/search?q=, ...), otherwise null. Other
 * pages on those domains (Maps, Shopping product pages, the home page) are not
 * results pages and return null.
 */
export function detectSerpPage(url: string): SerpPage | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  return engineAndQuery(parsed);
}

const REDIRECT_TARGET_PARAMS = ["url", "q", "u"] as const;
const SERP_REDIRECT_MAX_HOPS = 5;
const SERP_REDIRECT_CONCURRENCY = 8;

export const DEFAULT_SERP_REDIRECT_TIMEOUT_MS = 5000;

const REDIRECT_FETCH_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
} satisfies Record<string, string>;

interface SerpRedirectFetchResponse {
  status: number;
  headers: { get(name: string): string | null };
  body?: { cancel?(): Promise<void> } | null;
}

type SerpRedirectFetch = (
  url: string,
  init: {
    method: "GET";
    redirect: "manual";
    headers: Record<string, string>;
    signal: AbortSignal;
  },
) => Promise<SerpRedirectFetchResponse>;

export interface SerpRedirectResolutionOptions {
  /** Timeout for one redirect lookup, in milliseconds. */
  timeoutMs?: number;
  /** Maximum number of redirect lookups to run at once. */
  concurrency?: number;
  /** Fetch implementation; defaults to undici's fetch. */
  fetch?: SerpRedirectFetch;
  /** Aborts pending redirect lookups. */
  signal?: AbortSignal;
}

const defaultSerpRedirectFetch: SerpRedirectFetch = (url, init) =>
  undiciFetch(url, init);

type GoogleRedirectCandidate = {
  staticTarget: string | null;
  hasTargetParam: boolean;
};

function googleRedirectCandidate(url: string): GoogleRedirectCandidate | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  const { domainWithoutSuffix, subdomain, isIcann } = parseHostname(
    parsed.hostname.toLowerCase(),
  );
  if (
    isIcann !== true ||
    domainWithoutSuffix !== "google" ||
    (subdomain !== "" && subdomain !== "www")
  ) {
    return null;
  }
  const path = parsed.pathname.replace(/\/+$/, "");
  if (path !== "/url" && path !== "/goto") {
    return null;
  }

  let hasTargetParam = false;
  for (const name of REDIRECT_TARGET_PARAMS) {
    const value = parsed.searchParams.get(name)?.trim();
    if (!value) {
      continue;
    }
    hasTargetParam = true;
    try {
      const target = new URL(value);
      if (target.protocol === "http:" || target.protocol === "https:") {
        return { staticTarget: target.href, hasTargetParam: true };
      }
    } catch {
      // An opaque token, resolved with a non-following GET below.
    }
  }
  return { staticTarget: null, hasTargetParam };
}

/**
 * Resolves a Google redirect wrapper (google.*\/url?q=..., google.*\/goto?url=...)
 * to the page it points at. Other URLs come back unchanged.
 *
 * Query-string targets resolve without network access. Opaque `/goto` tokens
 * need one GET that does not follow redirects: Google answers with 3xx and the
 * destination in `Location`. Returns null when a wrapper's destination cannot
 * be resolved.
 */
export async function resolveSerpRedirect(
  url: string,
  options: SerpRedirectResolutionOptions = {},
): Promise<string | null> {
  const fetchImpl = options.fetch ?? defaultSerpRedirectFetch;
  const timeoutMs =
    typeof options.timeoutMs === "number" &&
    Number.isFinite(options.timeoutMs) &&
    options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_SERP_REDIRECT_TIMEOUT_MS;
  const visited = new Set<string>();
  let current = url;
  let signal: AbortSignal | undefined;

  for (let hop = 0; hop <= SERP_REDIRECT_MAX_HOPS; hop++) {
    const candidate = googleRedirectCandidate(current);
    if (!candidate) {
      return current;
    }
    if (visited.has(current)) {
      return null;
    }
    visited.add(current);

    if (candidate.staticTarget !== null) {
      current = candidate.staticTarget;
      continue;
    }
    if (!candidate.hasTargetParam || hop === SERP_REDIRECT_MAX_HOPS) {
      return null;
    }

    signal ??= options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs);

    let response: SerpRedirectFetchResponse;
    try {
      response = await fetchImpl(current, {
        method: "GET",
        redirect: "manual",
        headers: REDIRECT_FETCH_HEADERS,
        signal,
      });
    } catch {
      return null;
    }

    const location = response.headers.get("location")?.trim();
    try {
      await response.body?.cancel?.();
    } catch {
      // Best-effort body cleanup.
    }
    if (!location || response.status < 300 || response.status >= 400) {
      return null;
    }

    let next: URL;
    try {
      next = new URL(location, current);
    } catch {
      return null;
    }
    if (next.protocol !== "http:" && next.protocol !== "https:") {
      return null;
    }
    current = next.href;
  }

  return null;
}

/**
 * Resolves Google redirect wrappers across a list of URLs, deduplicating
 * repeated wrappers and bounding concurrent redirect lookups.
 */
export async function resolveSerpRedirects(
  urls: ReadonlyArray<string>,
  options: SerpRedirectResolutionOptions = {},
): Promise<Map<string, string | null>> {
  const unique = [...new Set(urls)];
  const resolved = new Map<string, string | null>();
  let next = 0;
  const workers = Array.from(
    {
      length: Math.min(
        unique.length,
        Math.max(1, options.concurrency ?? SERP_REDIRECT_CONCURRENCY),
      ),
    },
    async () => {
      while (next < unique.length) {
        const url = unique[next++];
        resolved.set(url, await resolveSerpRedirect(url, options));
      }
    },
  );
  await Promise.all(workers);
  return resolved;
}

export function serpScrapeWarning(engine: SerpEngine): string {
  return `This URL is a ${engine} search results page. Firecrawl's /search endpoint returns ranked results for a query without the page's ads and layout, and can scrape each result in the same call: https://docs.firecrawl.dev/features/search`;
}

/**
 * Whether a team sees the SERP scrape warning. SERP_SCRAPE_WARNING turns it on
 * for every team, SERP_SCRAPE_WARNING_TEAM_IDS for listed teams, and
 * SERP_SCRAPE_WARNING_ROLLOUT_PERCENT for a stable share of teams.
 */
export function serpScrapeWarningEnabled(teamId: string): boolean {
  if (config.SERP_SCRAPE_WARNING) {
    return true;
  }
  if (config.SERP_SCRAPE_WARNING_TEAM_IDS?.includes(teamId)) {
    return true;
  }
  return sampled(`team:${teamId}`, config.SERP_SCRAPE_WARNING_ROLLOUT_PERCENT);
}
