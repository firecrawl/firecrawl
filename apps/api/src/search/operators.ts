import { domainToASCII } from "node:url";

/**
 * Query operators the search API enforces on returned results, because
 * providers apply site: combined with inurl: or intitle: inconsistently.
 */

export interface QueryOperators {
  sites: Array<string>;
  excludedSites: Array<string>;
  inurl: Array<string>;
  intitle: Array<string>;
  excludedInurl: Array<string>;
  excludedIntitle: Array<string>;
}

export interface OperatorPlan {
  /** The query sent to the provider. */
  query: string;
  operators: QueryOperators;
  /** inurl:/intitle: were stripped from the query and are enforced on results instead. */
  relaxed: boolean;
}

// A quoted phrase matches first, so operator-like text inside it is skipped.
const OPERATOR_TOKEN =
  /("[^"]*")|(^|[\s(])(-?)(site|inurl|intitle):(?:"([^"]*)"|([^\s()]+))(\)*)/gi;

const emptyOperators = (): QueryOperators => ({
  sites: [],
  excludedSites: [],
  inurl: [],
  intitle: [],
  excludedInurl: [],
  excludedIntitle: [],
});

function normalizeSite(value: string): string {
  const site = value
    .replace(/^[a-z]+:\/\//, "")
    .replace(/[?#].*$/, "")
    .replace(/^\.+(?=.)/, "")
    .replace(/\/+$/, "");
  const slash = site.indexOf("/");
  const host = slash === -1 ? site : site.slice(0, slash);
  return (
    (domainToASCII(host) || host) + (slash === -1 ? "" : site.slice(slash))
  );
}

/** True when OR joins anything other than site: operators, which the matcher cannot represent. */
function hasUnsupportedOr(query: string): boolean {
  const unquoted = query.replaceAll(/"[^"]*"/g, " ");
  const ors = unquoted.match(/(?:^|[\s(])(?:OR|\|)(?=[\s)(]|$)/g)?.length ?? 0;
  const siteOrs =
    unquoted.match(
      /(?<!-)site:[^\s()]+\)*\s+(?:OR|\|)\s+(?=\(*site:)/gi,
    )?.length ??
    0;
  return ors > siteOrs;
}

/**
 * True when the query uses search syntax: a quoted phrase, a `name:value`
 * token such as `site:` or `filetype:`, or an OR or `|` between terms. A
 * routed search sends the query text alone, so it carries none of these.
 */
export function usesSearchSyntax(query: string): boolean {
  if (query.includes('"')) {
    return true;
  }
  return (
    /(?:^|[\s(-])[a-z]+:\S/i.test(query) ||
    /(?:^|[\s(])(?:OR|\|)(?=[\s)(]|$)/.test(query)
  );
}

export function parseQueryOperators(query: string): QueryOperators {
  const operators = emptyOperators();
  for (const match of query.matchAll(OPERATOR_TOKEN)) {
    if (match[1] !== undefined) {
      continue;
    }
    const value = (match[5] ?? match[6] ?? "").trim().toLowerCase();
    if (!value) {
      continue;
    }
    const negated = match[3] === "-";
    switch (match[4].toLowerCase()) {
      case "site": {
        const site = normalizeSite(value);
        if (site) {
          (negated ? operators.excludedSites : operators.sites).push(site);
        }
        break;
      }
      case "inurl":
        (negated ? operators.excludedInurl : operators.inurl).push(value);
        break;
      case "intitle":
        (negated ? operators.excludedIntitle : operators.intitle).push(value);
        break;
    }
  }
  return operators;
}

export function stripSiteOperators(query: string): string {
  if (hasUnsupportedOr(query)) return query;

  const siteFilter = "\u0000SITE_FILTER\u0000";
  const stripped = query.replace(
    OPERATOR_TOKEN,
    (token, phrase, lead, _negated, name, quoted, bare, closing) => {
      if (phrase !== undefined || name.toLowerCase() !== "site") return token;

      // Structured domain filters cannot represent a path restriction.
      // Keep path-scoped operators in the provider query.
      const value = quoted ?? bare ?? "";
      if (value.includes("/")) return token;

      return lead + siteFilter + closing;
    },
  );

  // Drop parentheses that wrap nothing but a stripped filter, innermost first,
  // so `((site:b.com))` reads as a bare filter before connectors collapse.
  const wrapped = new RegExp(`\\(\\s*${siteFilter}\\s*\\)`, "g");
  let collapsed = stripped;
  let unwrapped = collapsed.replace(wrapped, siteFilter);
  while (unwrapped !== collapsed) {
    collapsed = unwrapped;
    unwrapped = collapsed.replace(wrapped, siteFilter);
  }

  return collapsed
    // Only remove OR connectors between site filters. Never rewrite ordinary
    // user text such as "rock OR roll" or "cats or dogs".
    .replace(
      /\u0000SITE_FILTER\u0000(?:\s+(?:OR|\|)\s+\u0000SITE_FILTER\u0000)+/gi,
      siteFilter,
    )
    .replace(/\u0000SITE_FILTER\u0000/g, "")
    // Remove groups emptied by stripping site-only filters after connectors
    // have been collapsed.
    .replace(/\(\s*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Providers return empty or partly filtered results when site: is combined
 * with inurl: or intitle:, so that combination is sent as site: plus plain
 * terms and the inurl:/intitle: filters are applied to the returned results.
 */
export function planOperatorQuery(query: string): OperatorPlan {
  if (hasUnsupportedOr(query)) {
    return { query, operators: emptyOperators(), relaxed: false };
  }
  const operators = parseQueryOperators(query);
  const relaxed =
    operators.sites.length > 0 &&
    operators.inurl.length +
      operators.intitle.length +
      operators.excludedInurl.length +
      operators.excludedIntitle.length >
      0;
  if (!relaxed) {
    return { query, operators, relaxed };
  }

  const rewritten = query
    .replaceAll(
      OPERATOR_TOKEN,
      (
        token: string,
        phrase: string | undefined,
        lead: string | undefined,
        negated: string | undefined,
        name: string | undefined,
        quoted: string | undefined,
        bare: string | undefined,
        closing: string | undefined,
      ): string => {
        if (
          phrase !== undefined ||
          name === undefined ||
          name.toLowerCase() === "site"
        ) {
          return token;
        }
        const prefix = lead ?? "";
        const suffix = closing ?? "";
        if (negated) {
          return prefix + suffix;
        }
        return (
          prefix +
          (quoted !== undefined ? `"${quoted}"` : (bare ?? "")) +
          suffix
        );
      },
    )
    .replaceAll(/\s+/g, " ")
    .trim();
  return { query: rewritten, operators, relaxed };
}

/** Hostnames from site: operators, for the provider-side domain filter. */
export function siteHostnames(sites: Array<string>): Array<string> {
  const hosts = new Set<string>();
  for (const site of sites) {
    const host = site.split("/")[0];
    if (host) {
      hosts.add(host);
    }
  }
  return [...hosts];
}

function matchesSite(url: URL, site: string, matchSitePath = true): boolean {
  const slash = site.indexOf("/");
  const host = slash === -1 ? site : site.slice(0, slash);
  const path = slash === -1 ? "" : site.slice(slash);
  const hostname = url.hostname.toLowerCase();
  if (hostname !== host && !hostname.endsWith("." + host)) {
    return false;
  }
  return !matchSitePath || !path || url.pathname.toLowerCase().startsWith(path);
}

/** True when the URL's host is, or is under, an included domain and no excluded one. */
export function matchesDomains(
  url: string | undefined,
  includeDomains: Array<string> = [],
  excludeDomains: Array<string> = [],
): boolean {
  if (includeDomains.length === 0 && excludeDomains.length === 0) {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(url ?? "");
  } catch {
    return false;
  }
  return (
    !excludeDomains.some(domain => matchesSite(parsed, domain)) &&
    (includeDomains.length === 0 ||
      includeDomains.some(domain => matchesSite(parsed, domain)))
  );
}

function decodedUrl(url: string): string {
  try {
    return decodeURI(url).toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

function inUrl(url: string, term: string): boolean {
  return term.split(/\s+/).every(word => url.includes(word));
}

export function matchesQueryOperators(
  result: { url?: string | null; title?: string | null },
  plan: OperatorPlan,
  options?: { matchSitePath?: boolean },
): boolean {
  const { operators, relaxed } = plan;
  const matchSitePath = options?.matchSitePath ?? true;
  const filtersSites =
    operators.sites.length > 0 || operators.excludedSites.length > 0;
  if (!filtersSites && !relaxed) {
    return true;
  }
  if (!result.url) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(result.url);
  } catch {
    return false;
  }
  if (operators.excludedSites.some(site => matchesSite(parsed, site))) {
    return false;
  }
  if (
    operators.sites.length > 0 &&
    !operators.sites.some(site => matchesSite(parsed, site, matchSitePath))
  ) {
    return false;
  }
  if (!relaxed) {
    return true;
  }

  const url = decodedUrl(result.url);
  const title = (result.title ?? "").toLowerCase();
  return (
    operators.inurl.every(term => inUrl(url, term)) &&
    !operators.excludedInurl.some(term => inUrl(url, term)) &&
    operators.intitle.every(term => title.includes(term)) &&
    !operators.excludedIntitle.some(term => title.includes(term))
  );
}

/**
 * Filters results against `plan`. When positive `site:host/path` constraints
 * eliminate every result, falls back to matching those `site:` hosts without
 * the path prefix while keeping `-site:`, `inurl:`, and `intitle:` strict.
 */
export function filterQueryOperatorMatches<
  T extends { url?: string | null; title?: string | null },
>(results: Array<T>, plan: OperatorPlan): Array<T> {
  const kept = results.filter(result => matchesQueryOperators(result, plan));
  if (
    kept.length > 0 ||
    results.length === 0 ||
    !plan.operators.sites.some(site => site.includes("/"))
  ) {
    return kept;
  }
  return results.filter(result =>
    matchesQueryOperators(result, plan, { matchSitePath: false }),
  );
}
