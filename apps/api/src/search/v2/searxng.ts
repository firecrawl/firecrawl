import axios from "axios";
import { config } from "../../config";
import type { SearchV2Response, WebSearchResult } from "../../lib/entities";
import { logger } from "../../lib/logger";

interface SearchOptions {
  tbs?: string;
  filter?: string;
  lang?: string;
  country?: string;
  location?: string;
  safe?: boolean;
  num_results: number;
  page?: number;
}

interface SearxngApiResult {
  url: string;
  title: string;
  content: string;
}

interface SearxngApiResponse {
  results?: Array<SearxngApiResult>;
}

type SearxngTimeRange = "day" | "week" | "month" | "year";

interface SearxngParams {
  q: string;
  language: string | undefined;
  engines: string;
  categories: string;
  pageno: number;
  format: string;
  safesearch?: number;
  time_range?: SearxngTimeRange;
}

type SearxngDateFilter =
  | { kind: "none" }
  | { kind: "range"; timeRange: SearxngTimeRange }
  | { kind: "empty" };

const DAY_MS = 24 * 60 * 60 * 1000;

// The longest span, in days, that each time range covers, smallest first.
const TIME_RANGE_DAYS: ReadonlyArray<[SearxngTimeRange, number]> = [
  ["day", 1],
  ["week", 7],
  ["month", 31],
  ["year", 365],
];

// The smallest time range that covers the past `count` hours, days, weeks,
// months or years, or undefined if that is longer than a year.
function smallestTimeRange(
  unit: string,
  count: number,
): SearxngTimeRange | undefined {
  if (unit === "m" || unit === "y") {
    const months = unit === "y" ? count * 12 : count;
    if (months <= 1) {
      return "month";
    }
    return months <= 12 ? "year" : undefined;
  }
  let days = count;
  if (unit === "h") {
    days = Math.ceil(count / 24);
  } else if (unit === "w") {
    days = count * 7;
  }
  return TIME_RANGE_DAYS.find(([, maxDays]) => days <= maxDays)?.[0];
}

function withoutDateFilter(tbs: string, reason: string): SearxngDateFilter {
  logger.debug(
    "SearXNG cannot express this date filter, searching without it",
    {
      module: "search/searxng",
      tbs,
      reason,
    },
  );
  return { kind: "none" };
}

// MM/DD/YYYY, as in cd_min and cd_max, to YYYY-MM-DD.
function parseCdrDate(raw: string): string | undefined {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  if (!match) {
    return undefined;
  }
  const [month, day, year] = match.slice(1).map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1000 ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return undefined;
  }
  return parsed.toISOString().slice(0, 10);
}

// Google-style relative filter (the part after "qdr:"): a unit of hours,
// days, weeks, months or years, with an optional count ("d3" = past 3 days).
function formatSearxngQdrFilter(
  qdr: string,
  tbs: string,
): SearxngDateFilter | undefined {
  const match = /^([hdwmy])(\d*)$/.exec(qdr);
  if (!match) {
    return undefined;
  }
  const [, unit, rawCount] = match;
  const count = rawCount === "" ? 1 : Number(rawCount);
  if (count < 1) {
    return undefined;
  }
  const timeRange = smallestTimeRange(unit, count);
  return timeRange
    ? { kind: "range", timeRange }
    : withoutDateFilter(tbs, "longer than a year");
}

// Google-style date range: cdr:1 with cd_min and/or cd_max as MM/DD/YYYY.
function formatSearxngCdrFilter(
  parts: Array<string>,
  tbs: string,
  now: Date,
): SearxngDateFilter {
  const field = (name: string): string | undefined =>
    parts.find(part => part.startsWith(`${name}:`))?.slice(name.length + 1);
  const rawMin = field("cd_min");
  const rawMax = field("cd_max");
  const hasMin = rawMin !== undefined && rawMin.length > 0;
  const hasMax = rawMax !== undefined && rawMax.length > 0;
  const from = hasMin ? parseCdrDate(rawMin) : undefined;
  const to = hasMax ? parseCdrDate(rawMax) : undefined;
  if ((hasMin && !from) || (hasMax && !to)) {
    return { kind: "none" };
  }
  const today = now.toISOString().slice(0, 10);
  if (from !== undefined && (from > today || (to !== undefined && from > to))) {
    // The range starts after today or after its own end: nothing can match.
    return { kind: "empty" };
  }
  if (to !== undefined && to < today) {
    return withoutDateFilter(tbs, "the range ends before today");
  }
  if (from === undefined) {
    // Open-ended up to today or later: nothing to filter.
    return { kind: "none" };
  }
  const days = (Date.parse(today) - Date.parse(from)) / DAY_MS + 1;
  const timeRange = smallestTimeRange("d", days);
  return timeRange
    ? { kind: "range", timeRange }
    : withoutDateFilter(tbs, "longer than a year");
}

// SearXNG's time_range for a Google-style tbs value. In a combined value such
// as qdr:w,sbd:1 the qdr: part is used and the rest is ignored.
function formatSearxngDateFilter(
  tbs: string | undefined,
  now: Date = new Date(),
): SearxngDateFilter {
  if (!tbs) {
    return { kind: "none" };
  }
  const parts = tbs.split(",");
  const qdr = parts.find(part => part.startsWith("qdr:"));
  if (qdr !== undefined) {
    const qdrFilter = formatSearxngQdrFilter(qdr.slice("qdr:".length), tbs);
    if (qdrFilter) {
      return qdrFilter;
    }
  }
  if (!parts.includes("cdr:1")) {
    return { kind: "none" };
  }
  return formatSearxngCdrFilter(parts, tbs, now);
}

export async function searxng_search(
  q: string,
  options: SearchOptions,
): Promise<SearchV2Response> {
  const resultsPerPage = 20;
  const requestedResults = Math.max(options.num_results, 0);
  const startPage = options.page ?? 1;

  const url = config.SEARXNG_ENDPOINT;
  if (!url) {
    return {};
  }
  const cleanedUrl = url.endsWith("/") ? url.slice(0, -1) : url;
  const finalUrl = cleanedUrl + "/search";

  const dateFilter = formatSearxngDateFilter(options.tbs);
  if (dateFilter.kind === "empty") {
    return {};
  }

  const fetchPage = async (page: number): Promise<Array<WebSearchResult>> => {
    const params: SearxngParams = {
      q,
      language: options.lang,
      // gl: options.country, //not possible with SearXNG
      // location: options.location, //not possible with SearXNG
      // num: options.num_results, //not possible with SearXNG
      engines: config.SEARXNG_ENGINES ?? "",
      categories: config.SEARXNG_CATEGORIES ?? "",
      pageno: page,
      format: "json",
    };
    if (options.safe) {
      // 2 = strict; omitted otherwise so the instance default applies
      params.safesearch = 2;
    }
    if (dateFilter.kind === "range") {
      params.time_range = dateFilter.timeRange;
    }

    const response = await axios.get<SearxngApiResponse>(finalUrl, {
      headers: {
        "Content-Type": "application/json",
      },
      params,
    });

    const data = response.data;

    if (data && Array.isArray(data.results)) {
      return data.results.map(a => ({
        url: a.url,
        title: a.title,
        description: a.content,
      }));
    }

    return [];
  };

  try {
    if (requestedResults === 0) {
      return {};
    }

    const pagesToFetch = Math.max(
      1,
      Math.ceil(requestedResults / resultsPerPage),
    );
    let webResults: Array<WebSearchResult> = [];

    for (let pageOffset = 0; pageOffset < pagesToFetch; pageOffset += 1) {
      const pageResults = await fetchPage(startPage + pageOffset);
      if (pageResults.length === 0) {
        break;
      }
      webResults = webResults.concat(pageResults);
      if (webResults.length >= requestedResults) {
        break;
      }
    }

    return webResults.length > 0
      ? {
          web: webResults.slice(0, requestedResults),
        }
      : {};
  } catch (error: unknown) {
    logger.error(`There was an error searching for content`, { error });
    return {};
  }
}
