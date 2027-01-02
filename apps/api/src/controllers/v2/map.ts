import type { Response } from "express";
import { z } from "zod";
import type {
  DefaultRequestParams,
  MapResponse,
  RequestWithAuth,
} from "./types";
import { getV2RequestSchemas } from "./types";
import type { MapRequest } from "../../service/request";
import { configDotenv } from "dotenv";
import { requestContext } from "../../lib/request-context";
import type {} from "../../lib/billing-state";
import { finalizeResponse, service } from "../../service";
import type { RequestContext, ResponsePayload } from "../../service";
import { logger as _logger } from "../../lib/logger";
import { MapTimeoutError, UnsupportedSiteError } from "../../lib/error";
import type { MapResult } from "../../lib/map-utils";
import { getMapResults } from "../../lib/map-utils";
import { v7 as uuidv7 } from "uuid";
import { isBaseDomain, extractBaseDomain } from "../../lib/url-utils";
import { installedService } from "../../service/service";
import { readOptionalBooleanField } from "./agent-interop";

configDotenv();

const rawIncludeSubdomainsSchema = z.object({
  includeSubdomains: z.boolean(),
});

const rawRequestRecordSchema = z.looseObject({});

// Inherited from the crawl options schema, but /map never applies them.
const IGNORED_CRAWL_OPTIONS = [
  "includePaths",
  "excludePaths",
  "regexOnFullURL",
  "crawlEntireDomain",
  "deduplicateSimilarURLs",
  "delay",
  "ignoreRobotsTxt",
  "maxDiscoveryDepth",
] as const;

export function getIgnoredMapCrawlOptions(
  rawBody: unknown,
): ReadonlyArray<string> | undefined {
  if (
    typeof rawBody !== "object" ||
    rawBody === null ||
    Array.isArray(rawBody)
  ) {
    return undefined;
  }
  const parsed = rawRequestRecordSchema.safeParse(rawBody);
  if (!parsed.success) {
    return undefined;
  }
  const sent = IGNORED_CRAWL_OPTIONS.filter(
    key => Object.hasOwn(rawBody, key) && parsed.data[key] !== undefined,
  );
  return sent.length > 0 ? sent : undefined;
}

export function formatIgnoredMapCrawlOptionsWarning(
  ignoredCrawlOptions: ReadonlyArray<string>,
): string {
  return `These parameters only apply to /crawl and have no effect on /map, so remove them from the request: ${ignoredCrawlOptions.join(", ")}.`;
}

export async function mapController(
  req: RequestWithAuth<DefaultRequestParams, MapResponse, MapRequest>,
  res: Response<MapResponse | ResponsePayload>,
) {
  const zeroDataRetention = req.ctx?.zeroDataRetention === true;
  const mapId = req.requestId ?? uuidv7();
  req.requestId ??= mapId;
  const logger = _logger.child({
    jobId: mapId,
    teamId: req.auth.team_id,
    module: "api/v2",
    method: "mapController",
    zeroDataRetention,
  });
  // Get timing data from middleware (includes all middleware processing time)
  const middlewareStartTime =
    req.requestTiming?.startTime || new Date().getTime();
  const controllerStartTime = new Date().getTime();

  const originalRequest = req.rawRequestBody ?? req.body;
  const rawRequestForIgnored =
    req.rawRequestBody !== undefined
      ? req.rawRequestBody
      : !req.ctx
        ? req.body
        : undefined;
  const includeSubdomainsExplicit =
    rawIncludeSubdomainsSchema.safeParse(originalRequest).success;
  const ignoredCrawlOptions = getIgnoredMapCrawlOptions(rawRequestForIgnored);
  const ignoredCrawlOptionsWarning = ignoredCrawlOptions
    ? formatIgnoredMapCrawlOptionsWarning(ignoredCrawlOptions)
    : undefined;
  if (!req.ctx) {
    req.body = getV2RequestSchemas().map.parse(req.body);
  }
  const useIndex = readOptionalBooleanField(req.body, "useIndex");
  const ignoreCache = readOptionalBooleanField(req.body, "ignoreCache");

  const middlewareTime = controllerStartTime - middlewareStartTime;

  const billing = req.ctx?.billing ?? {
    endpoint: "map" as const,
    jobId: mapId,
    hostedMcp: req.auth.hostedMcp,
  };
  const ctx: RequestContext = req.ctx
    ? req.ctx.billing
      ? req.ctx
      : { ...req.ctx, billing }
    : requestContext({
        teamId: req.auth.team_id,
        zeroDataRetention,
        flags: req.acuc?.flags ?? null,
        orgId: req.acuc?.org_id ?? null,
        apiKeyId: req.acuc?.api_key_id ?? null,
        billing,
      });
  req.ctx = ctx;

  logger.info("Map request", {
    request: req.body,
    originalRequest,
    teamId: req.auth.team_id,
    mapId,
  });

  let result: MapResult;
  let timeoutHandle: NodeJS.Timeout | null = null;

  const abort = new AbortController();
  // Discovery runs only when no hosted map.collect extension owns discovery.
  const discoverStartPage = !installedService()?.hooks.has("map.collect");
  let abortedOnDisconnect = false;
  const cancelOnClose = () => {
    if (!res.writableEnded) {
      abortedOnDisconnect = true;
      abort.abort();
    }
  };
  if (discoverStartPage) {
    res.once("close", cancelOnClose);
    if (res.destroyed) {
      cancelOnClose();
    }
  }
  try {
    const mapPromise = getMapResults({
      url: req.body.url,
      search: req.body.search,
      limit: req.body.limit,
      includeSubdomains: req.body.includeSubdomains,
      includeSubdomainsExplicit,
      crawlerOptions: {
        ...req.body,
        sitemap: req.body.sitemap,
      },
      origin: req.body.origin,
      teamId: req.auth.team_id,
      orgId: req.acuc?.org_id ?? null,
      allowExternalLinks: req.body.allowExternalLinks,
      abort: abort.signal,
      mock: req.body.useMock,
      filterByPath: req.body.filterByPath !== false,
      flags: req.acuc?.flags ?? null,
      useIndex,
      ignoreCache,
      location: req.body.location,
      headers: req.body.headers,
      id: mapId,
      ctx,
      startPageDiscovery: discoverStartPage,
    });
    if (req.body.timeout !== undefined) {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          abort.abort(new MapTimeoutError());
          reject(new MapTimeoutError());
        }, req.body.timeout);
      });
      result = await Promise.race([mapPromise, timeoutPromise]);
    } else {
      result = await mapPromise;
    }
  } catch (error: unknown) {
    if (res.destroyed) {
      if (error !== abort.signal.reason) {
        logger.warn("Map failed after client disconnected", { mapId, error });
      }
      return;
    }
    if (error instanceof MapTimeoutError) {
      return res.status(408).json({
        success: false,
        code: error.code,
        error: error.message,
        jobId: mapId,
      });
    } else if (error instanceof UnsupportedSiteError) {
      return res.status(403).json({
        success: false,
        code: error.code,
        error: error.message,
        jobId: mapId,
      });
    } else {
      throw error;
    }
  } finally {
    if (discoverStartPage) {
      res.off("close", cancelOnClose);
    }
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }

  if (abortedOnDisconnect) {
    return;
  }

  const creditsToBill = await service.modules.billing
    .charge({
      kind: "map",
      ctx,
      requestId: mapId,
      urls: result.mapResults.length,
      state: result.state ?? {},
    })
    .catch((error: unknown) => {
      logger.error("Failed to bill team for map credits", {
        teamId: req.auth.team_id,
        mapId,
        error,
      });
      return undefined;
    });

  const hooks = installedService()?.hooks;
  if (hooks?.has("map.finished")) {
    hooks.observe("map.finished", {
      id: result.job_id,
      requestId: result.job_id,
      url: req.body.url,
      ctx,
      urls: result.mapResults.length,
      links: result.mapResults,
      charged: creditsToBill,
      options: {
        search: req.body.search,
        sitemap: req.body.sitemap,
        includeSubdomains: req.body.includeSubdomains,
        ignoreQueryParameters: req.body.ignoreQueryParameters,
        limit: req.body.limit,
        timeout: req.body.timeout,
        location: req.body.location,
        ...(ignoredCrawlOptions && { ignoredCrawlOptions }),
      },
      timeTakenMs: Date.now() - middlewareStartTime,
      state: result.state,
    });
  }

  // Log final timing information
  const totalRequestTime = new Date().getTime() - middlewareStartTime;
  const controllerTime = new Date().getTime() - controllerStartTime;

  logger.info("Request metrics", {
    version: "v2",
    jobId: result.job_id,
    mode: "map",
    middlewareStartTime,
    controllerStartTime,
    middlewareTime,
    controllerTime,
    totalRequestTime,
    linksCount: result.mapResults.length,
  });

  const warnings: Array<string> = ignoredCrawlOptionsWarning
    ? [ignoredCrawlOptionsWarning]
    : [];
  // Only show warning if results <= 1 AND user didn't explicitly request limit=1 AND URL is not base domain
  if (
    result.mapResults.length <= 1 &&
    req.body.limit !== 1 &&
    !isBaseDomain(req.body.url)
  ) {
    const baseDomain = extractBaseDomain(req.body.url);
    if (baseDomain) {
      warnings.push(
        `Only ${result.mapResults.length} result(s) found. For broader coverage, try mapping the base domain: ${baseDomain}`,
      );
    }
  }

  const response = await finalizeResponse(req, "map", {
    success: true as const,
    id: result.job_id,
    links: result.mapResults,
    ...(result.sitemapFound !== undefined && {
      sitemapFound: result.sitemapFound,
    }),
    ...(warnings.length > 0 && { warning: warnings.join(" ") }),
  });

  if (!res.destroyed) {
    if (result.discovery) {
      res.setHeader?.("X-Firecrawl-Map-Outcome", result.discovery.outcome);
      if (result.discovery.statusCode !== undefined) {
        res.setHeader?.(
          "X-Firecrawl-Map-Status-Code",
          String(result.discovery.statusCode),
        );
      }
      if (result.discovery.landedUrl) {
        res.setHeader?.(
          "X-Firecrawl-Map-Landed-Url",
          result.discovery.landedUrl,
        );
      }
    }
    return res.status(200).json(response);
  }
}
