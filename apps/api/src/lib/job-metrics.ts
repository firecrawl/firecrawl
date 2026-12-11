import { Counter, Histogram } from "prom-client";
import { isTransportableError, JobCancelledError } from "./error";
import { countries } from "./validate-country";

export const jobDurationSeconds = new Histogram({
  name: "job_duration_seconds",
  help: "Duration of background jobs in seconds",
  labelNames: ["type", "status"],
  buckets: [0.1, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600, 900, 1800, 3600],
});

// Fixed labels only: never put URLs, team IDs, or free-form options here.
const scrapeJobsFinishedTotal = new Counter({
  name: "scrape_jobs_finished_total",
  help: "Finished scrape jobs by requested location country, proxy mode after request defaults (unset when the job carries none) and final result: success, a known error code, or other",
  labelNames: ["country", "proxy", "result"],
});

const KNOWN_COUNTRIES = new Set([
  ...Object.keys(countries).map(code => code.toLowerCase()),
  "us-generic",
  "us-whitelist",
]);

const KNOWN_PROXIES = new Set(["basic", "auto", "enhanced"]);

const KNOWN_ERROR_RESULTS = new Set([
  "SCRAPE_ALL_ENGINES_FAILED",
  "SCRAPE_TIMEOUT",
  "SCRAPE_SITE_ERROR",
  "SCRAPE_SSL_ERROR",
  "SCRAPE_DNS_RESOLUTION_ERROR",
  "SCRAPE_UNSAFE_DESTINATION",
  "SCRAPE_PROXY_SELECTION_ERROR",
  "SCRAPE_JOB_CANCELLED",
  "SCRAPE_RACED_REDIRECT_ERROR",
  "SCRAPE_ACTION_ERROR",
  "SCRAPE_UNSUPPORTED_FILE_ERROR",
  "UNKNOWN_ERROR",
]);

function countryLabel(country: string | undefined) {
  if (!country) {
    return "none";
  }
  const lower = country.toLowerCase();
  return KNOWN_COUNTRIES.has(lower) ? lower : "other";
}

function proxyLabel(proxy: string | undefined) {
  if (!proxy) {
    return "unset";
  }
  const mode = proxy === "stealth" ? "enhanced" : proxy;
  return KNOWN_PROXIES.has(mode) ? mode : "other";
}

function resultLabel(error: unknown) {
  if (error === undefined) {
    return "success";
  }
  if (error instanceof JobCancelledError) {
    return "SCRAPE_JOB_CANCELLED";
  }
  if (isTransportableError(error) && KNOWN_ERROR_RESULTS.has(error.code)) {
    return error.code;
  }
  return "other";
}

/** Counts one finished scrape job. Pass the error for a failed job. */
export function recordScrapeJobFinished(
  scrapeOptions:
    | { location?: { country?: string }; proxy?: string }
    | undefined,
  error?: unknown,
) {
  scrapeJobsFinishedTotal.inc({
    country: countryLabel(scrapeOptions?.location?.country),
    proxy: proxyLabel(scrapeOptions?.proxy),
    result: resultLabel(error),
  });
}
