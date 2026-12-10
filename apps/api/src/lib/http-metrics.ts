import { Counter, Histogram } from "prom-client";
import type { Request, Response } from "express";
import { z } from "zod";
import { redactAdminKey } from "./admin-auth";
import { SiteError } from "../scraper/scrapeURL/error";

const UUID_REGEX =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export const httpRequestDurationSeconds = new Histogram({
  name: "http_request_duration_seconds",
  help: "Duration of HTTP requests in seconds",
  labelNames: ["version", "method", "route", "status"],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60],
});

/**
 * Responses with status 400 or above, by error code. A counter beside the
 * histogram so the code label does not multiply every latency bucket.
 */
export const httpRequestErrorsTotal = new Counter({
  name: "http_request_errors_total",
  help: "HTTP responses with status 400 or above, by error code",
  labelNames: ["version", "method", "route", "status", "code"],
});

/** `code` for a SCRAPE_SITE_ERROR caused by the proxy instead of the site. */
const PROXY_SITE_ERROR_METRIC_CODE = "SCRAPE_SITE_ERROR_PROXY";

const NO_ERROR_CODE = "none";
const UNREGISTERED_ERROR_CODE = "other";

const ERROR_METRIC_CODE = Symbol.for("firecrawl.httpMetrics.errorCode");

const bodyWithCodeSchema = z.object({ code: z.string().min(1) });

/**
 * Called by a controller before it answers with an error, so the metric can
 * tell apart failures that share one response code.
 */
export function markErrorForMetrics(res: Response, error: unknown): void {
  if (error instanceof SiteError && error.isProxyError) {
    Reflect.set(res, ERROR_METRIC_CODE, PROXY_SITE_ERROR_METRIC_CODE);
  }
}

/**
 * The bounded `code` label for an error response: a registered error code, or
 * one of a few constants. Never free text.
 */
export function getErrorMetricCode(
  res: Response,
  body: unknown,
  isRegisteredCode: (code: string) => boolean,
): string {
  if (
    ERROR_METRIC_CODE in res &&
    res[ERROR_METRIC_CODE] === PROXY_SITE_ERROR_METRIC_CODE
  ) {
    return PROXY_SITE_ERROR_METRIC_CODE;
  }
  const parsed = bodyWithCodeSchema.safeParse(body);
  if (!parsed.success) {
    return NO_ERROR_CODE;
  }
  return isRegisteredCode(parsed.data.code)
    ? parsed.data.code
    : UNREGISTERED_ERROR_CODE;
}

/**
 * Single `route` label for every request that matched no route. Without it the
 * fallback below would mint a new time series per scanned URL, since unmatched
 * requests reach the terminal handler and answer with `res.json`, which the
 * timing middleware observes.
 */
const UNMATCHED_ROUTE = "unmatched";

const UNMATCHED_FLAG = Symbol.for("firecrawl.httpMetrics.unmatchedRoute");

const routeWithPathSchema = z.object({
  path: z.union([
    z.string().min(1),
    z.instanceof(RegExp),
    z.array(z.union([z.string(), z.instanceof(RegExp)])).min(1),
  ]),
});

/** Called by the terminal not-found handler before it answers. */
export function markRouteUnmatched(req: Request): void {
  Reflect.set(req, UNMATCHED_FLAG, true);
}

/** The matched route pattern, or undefined when no route has matched yet. Never the request path. */
export function getMatchedRoutePattern(req: Request): string | undefined {
  const route = routeWithPathSchema.safeParse(req.route);
  if (route.success) {
    return String(route.data.path);
  }
  if (UNMATCHED_FLAG in req && req[UNMATCHED_FLAG] === true) {
    return UNMATCHED_ROUTE;
  }
  return undefined;
}

export function getRoutePattern(req: Request): string {
  return (
    getMatchedRoutePattern(req) ??
    redactAdminKey(req.path).replaceAll(UUID_REGEX, ":id")
  );
}
