import { fetch as undiciFetch } from "undici";
import type { Response as UndiciResponse } from "undici";
import { config } from "../../config";
import { JSDOM } from "jsdom";
import type { SearchV2Response, WebSearchResult } from "../../lib/entities";
import { logger } from "../../lib/logger";
import { getSecureDispatcher } from "../../scraper/scrapeURL/engines/utils/safeFetch";

class DDGAntiBotError extends Error {
  constructor() {
    super("Blocked by DuckDuckGo Anti-Bot measures");
  }
}

class DDGRateLimitError extends Error {
  readonly status: number;
  readonly statusText: string;

  constructor(status: number, statusText: string) {
    super("DuckDuckGo: Too many requests, try again later.");
    this.status = status;
    this.statusText = statusText;
  }
}

const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:120.0) Gecko/20100101 Firefox/120.0",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:120.0) Gecko/20100101 Firefox/120.0",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
];

const DDG_MIN_OPEN_DATE = "1970-01-01";

export type DdgDateFilter =
  | { kind: "none" }
  | { kind: "range"; value: string }
  | { kind: "empty" };

function parseDdgCdrDate(raw: string): string | undefined {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  if (!match) {
    return undefined;
  }
  const [month, day, year] = match.slice(1).map(Number);
  if (year < 1000) {
    return undefined;
  }
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    return undefined;
  }
  return parsed.toISOString().slice(0, 10);
}

// Google-style relative filter (the part after "qdr:"): a unit of hours,
// days, weeks, months or years, with an optional count ("d3" = past 3 days).
function formatDdgQdrFilter(qdr: string, now: Date): DdgDateFilter | undefined {
  const match = /^([hdwmy])(\d*)$/.exec(qdr);
  if (!match) {
    return undefined;
  }
  const [, unit, rawCount] = match;
  if (rawCount === "") {
    // DuckDuckGo has no past-hour filter, so the past day is the closest.
    return { kind: "range", value: unit === "h" ? "d" : unit };
  }
  const count = Number(rawCount);
  if (count < 1) {
    return undefined;
  }
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  let start: Date;
  if (unit === "h") {
    start = new Date(now.getTime() - count * 60 * 60 * 1000);
  } else if (unit === "d" || unit === "w") {
    const days = unit === "w" ? count * 7 : count;
    start = new Date(Date.UTC(year, month, day - days));
  } else {
    const months = unit === "y" ? count * 12 : count;
    // A month before March 31 is the last day of February, not March 3.
    const lastDay = new Date(
      Date.UTC(year, month - months + 1, 0),
    ).getUTCDate();
    start = new Date(Date.UTC(year, month - months, Math.min(day, lastDay)));
  }
  // Start no earlier than DDG_MIN_OPEN_DATE. A count too large for a Date
  // gives an invalid start, which fails the comparison and is clamped too.
  const from =
    start.getTime() >= Date.parse(DDG_MIN_OPEN_DATE)
      ? start.toISOString().slice(0, 10)
      : DDG_MIN_OPEN_DATE;
  return { kind: "range", value: `${from}..${now.toISOString().slice(0, 10)}` };
}

export function formatDdgDateFilter(
  tbs: string | undefined,
  now: Date = new Date(),
): DdgDateFilter {
  if (!tbs) {
    return { kind: "none" };
  }
  const parts = tbs.split(",");
  // A recognised qdr: part wins, alone or combined with other values, so it
  // is checked before tbs can be passed through as-is.
  const qdr = parts.find(part => part.startsWith("qdr:"));
  if (qdr !== undefined) {
    const qdrFilter = formatDdgQdrFilter(qdr.slice("qdr:".length), now);
    if (qdrFilter) {
      return qdrFilter;
    }
  }
  if (["d", "w", "m", "y"].includes(tbs) || tbs.includes("..")) {
    return { kind: "range", value: tbs };
  }
  if (!parts.includes("cdr:1")) {
    return { kind: "none" };
  }
  const field = (name: string): string | undefined =>
    parts.find(part => part.startsWith(`${name}:`))?.slice(name.length + 1);
  const rawMin = field("cd_min");
  const rawMax = field("cd_max");
  const hasMin = rawMin !== undefined && rawMin.length > 0;
  const hasMax = rawMax !== undefined && rawMax.length > 0;
  if (!hasMin && !hasMax) {
    return { kind: "none" };
  }
  const parsedMin = hasMin ? parseDdgCdrDate(rawMin) : undefined;
  const parsedMax = hasMax ? parseDdgCdrDate(rawMax) : undefined;
  if ((hasMin && !parsedMin) || (hasMax && !parsedMax)) {
    return { kind: "none" };
  }
  const from = parsedMin ?? DDG_MIN_OPEN_DATE;
  const to = parsedMax ?? now.toISOString().slice(0, 10);
  return from <= to
    ? { kind: "range", value: `${from}..${to}` }
    : { kind: "empty" };
}

interface SearchOptions {
  tbs?: string;
  lang?: string;
  country?: string;
  location?: string;
  proxy?: string;
  timeout?: number;
}

function cleanUrl(href: string): string {
  if (href.includes("uddg=")) {
    const url = new URL(href, "https://duckduckgo.com");
    const uddg = url.searchParams.get("uddg");
    return uddg ? decodeURIComponent(uddg) : href;
  }
  return href;
}

function extractResults(
  document: Document,
  seenUrls: Set<string>,
): Array<WebSearchResult> {
  const anomalyModal = document.querySelector(".anomaly-modal__modal");
  if (anomalyModal) {
    throw new DDGAntiBotError();
  }

  const results: Array<WebSearchResult> = [];
  const blocks = Array.from(document.querySelectorAll(".result.web-result"));

  for (const block of blocks) {
    const titleLink = block.querySelector<HTMLAnchorElement>(".result__a");
    const snippet = block.querySelector(".result__snippet");

    if (!titleLink || !snippet) {
      continue;
    }

    const rawUrl = titleLink.href?.trim();
    const title = titleLink.textContent?.trim();
    const description = snippet.textContent?.trim();

    if (rawUrl && title && description) {
      const url = cleanUrl(rawUrl);
      if (!seenUrls.has(url)) {
        seenUrls.add(url);
        results.push({ url, title, description });
      }
    }
  }

  return results;
}

function getNextPageData(document: Document): URLSearchParams | null {
  const nextButton = document.querySelector<HTMLInputElement>(
    'input[type="submit"][class="btn btn--alt"][value="Next"]',
  );

  if (!nextButton) {
    return null;
  }

  const nextForm = nextButton.closest<HTMLFormElement>("form");
  if (!nextForm) {
    return null;
  }

  const formData = new URLSearchParams();
  const inputs = Array.from(nextForm.querySelectorAll("input"));

  for (const input of inputs) {
    const name = input.getAttribute("name");
    const value = input.getAttribute("value");
    if (name && value !== null) {
      formData.set(name, value);
    }
  }

  return formData;
}

export async function ddgSearch(
  term: string,
  num_results = 5,
  options: SearchOptions = {},
): Promise<SearchV2Response> {
  const {
    lang = "en",
    country = "us",
    location,
    tbs,
    timeout = 5000,
  } = options;

  try {
    const userAgent =
      USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];

    const params = new URLSearchParams({ q: term, kp: "1" });

    if (location) {
      params.set("kl", location);
    } else if (country && lang) {
      params.set("kl", `${country.toLowerCase()}-${lang.toLowerCase()}`);
    }

    const ddgDf = formatDdgDateFilter(tbs);
    if (ddgDf.kind === "empty") {
      return {};
    }
    if (ddgDf.kind === "range") {
      params.set("df", ddgDf.value);
    }

    const results: Array<WebSearchResult> = [];
    const seenUrls = new Set<string>();
    const dispatcher = getSecureDispatcher(false);
    let isFirstPage = true;
    let nextPageData: URLSearchParams | null = params;

    let antiBotRetries = 0;
    while (results.length < num_results && nextPageData) {
      const abortController = new AbortController();
      const timeoutHandle = setTimeout(() => {
        if (abortController) {
          abortController.abort();
        }
      }, timeout);

      try {
        let response: UndiciResponse;

        if (isFirstPage) {
          response = await undiciFetch(
            `https://html.duckduckgo.com/html?${params.toString()}`,
            {
              dispatcher,
              redirect: "follow",
              headers: {
                "User-Agent": userAgent,
                Accept:
                  "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "en-US,en;q=0.5",
                "Accept-Encoding": "gzip, deflate, br",
                "Upgrade-Insecure-Requests": "1",
              },
              signal: abortController.signal,
            },
          );
        } else {
          response = await undiciFetch(`https://html.duckduckgo.com/html`, {
            method: "POST",
            body: nextPageData.toString(),
            dispatcher,
            redirect: "follow",
            headers: {
              "User-Agent": userAgent,
              Accept:
                "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
              "Accept-Language": "en-US,en;q=0.5",
              "Accept-Encoding": "gzip, deflate, br",
              "Upgrade-Insecure-Requests": "1",
            },
            signal: abortController.signal,
          });
        }

        if (response.status === 429) {
          await response.body?.cancel();
          if (results.length > 0) {
            break;
          }
          throw new DDGRateLimitError(response.status, response.statusText);
        }

        const buf = Buffer.from(await response.arrayBuffer());
        const dom = new JSDOM(buf.toString("utf8"));
        const doc = dom.window.document;

        const newResults = extractResults(doc, seenUrls);

        isFirstPage = false;
        antiBotRetries = 0;

        results.push(...newResults);

        if (newResults.length === 0) {
          break;
        }

        nextPageData = getNextPageData(doc);
      } catch (error: unknown) {
        if (error instanceof DDGAntiBotError) {
          if (antiBotRetries++ > 3) {
            throw error;
          }

          logger.warn(
            "DuckDuckGo: Encountered anti-bot measures, retrying...",
            {
              attempt: antiBotRetries,
              term,
            },
          );
        } else {
          throw error;
        }
      } finally {
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
        }
      }

      await new Promise<void>(resolve => {
        setTimeout(resolve, 1000);
      });
    }

    if (results.length === 0) {
      logger.warn("DuckDuckGo: No results found", { term });
      return {};
    }

    return { web: results.slice(0, num_results) };
  } catch (error: unknown) {
    if (error instanceof DDGAntiBotError) {
      if (config.TEST_SUITE_SELF_HOSTED) {
        logger.warn(
          "DuckDuckGo: Blocked by anti-bot measures, returning dummy page for test suite...",
          { term },
        );

        return {
          web: [
            {
              url: "https://example.com",
              title: "DDG Anti-Bot Test Page",
              description:
                "DDG Anti-Bot triggered, returning dummy page for test suite",
              position: 1,
              category: "web",
              html: "<html><body><h1>Hello, World!</h1></body></html>",
              rawHtml:
                "<html><head><title>Hello!</title></head><body><h1>Hello, World!</h1></body></html>",
              links: [],
            },
          ],
        };
      }

      logger.error("DuckDuckGo: Blocked by anti-bot measures", { term });
      throw new Error("DuckDuckGo: Blocked by anti-bot measures.", {
        cause: error,
      });
    }

    if (error instanceof DDGRateLimitError) {
      logger.warn("DuckDuckGo: Too many requests, try again later.", {
        status: error.status,
        statusText: error.statusText,
      });
      throw error;
    }
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error("DuckDuckGo search error", { error: errorMessage, term });
    throw error;
  }
}
