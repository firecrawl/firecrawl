import type { Response } from "express";
import { z } from "zod";
import type {
  BaseScrapeOptions,
  CrawlStatusParams,
  CrawlStatusResponse,
  RequestWithAuth,
  Document,
} from "./types";
import {
  getCrawl,
  getCrawlError,
  getCrawlExpiry,
  getLastDoneJobTimestamp,
  getCrawlRobotsBlockedCount,
} from "../../lib/crawl-redis";
import { configDotenv } from "dotenv";
import { logger } from "../../lib/logger";
import type { NuQJob, NuQJobStatus } from "../../services/worker/nuq-router";
import { scrapeQueue, crawlGroup } from "../../services/worker/nuq-router";
import type { ScrapeJobData } from "../../types";
import { isBaseDomain, extractBaseDomain } from "../../lib/url-utils";
import { storedZeroDataRetention } from "../../lib/request-context";
import { safeParseLogged } from "../../lib/zod-log";
import {
  redisEvictConnection,
  warnEvictReadFailure,
  warnEvictWriteFailure,
} from "../../services/redis";
import { service } from "../../service";
import type { StoredJob } from "../../service";
configDotenv();

export type PseudoJob<T> = {
  id: string;
  status: NuQJobStatus;
  returnvalue: T | null;
  timestamp: number;
  data: {
    scrapeOptions: BaseScrapeOptions | null;
    teamId?: string;
  };
  failedReason?: string;
};

interface CrawlStatusSummary {
  status?: "completed" | "scraping" | "cancelled" | "failed";
  completed?: number;
  total?: number;
  creditsUsed?: number;
}

const documentShapeSchema = z.looseObject({});

const documentSchema = z.custom<Document>(
  value =>
    safeParseLogged(documentShapeSchema, value, "crawl-status.document")
      .success,
);

// Stored crawls keep crawlEntireDomain as allowBackwardCrawling.
const crawlEntireDomainSchema = z.object({
  allowBackwardCrawling: z.literal(true),
});

function extractDocument(
  storedDoc: Document | undefined,
  rawReturnValue: unknown,
): Document | null {
  if (storedDoc) {
    return storedDoc;
  }
  const candidate: unknown = Array.isArray(rawReturnValue)
    ? rawReturnValue[0]
    : rawReturnValue;
  if (candidate === null || candidate === undefined) {
    return null;
  }
  const parsed = documentSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function readCrawlEntireDomain(crawlerOptions: unknown): boolean {
  return crawlEntireDomainSchema.safeParse(crawlerOptions).success;
}

const JOB_STORE_READ_CONCURRENCY = 20;
const DEFAULT_CRAWL_STATUS_LIMIT = 100;
const MAX_CRAWL_STATUS_LIMIT = 100;
const CRAWL_STATUS_BYTES_LIMIT = 10_485_760; // 10 MiB in bytes
const STORED_JOB_READ_BATCH_SIZE = 10;
const NON_NEGATIVE_INT_RE = /^\d+$/;

function parseNonNegativeIntQueryParam(
  value: unknown,
): { ok: true; value: number | undefined } | { ok: false } {
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof value !== "string" || !NON_NEGATIVE_INT_RE.test(value)) {
    return { ok: false };
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    return { ok: false };
  }
  return { ok: true, value: parsed };
}

async function readStoredJobs(
  ids: ReadonlyArray<string>,
): Promise<Map<string, StoredJob>> {
  if (ids.length === 0) {
    return new Map();
  }
  const store = service.modules.jobStore;
  if (store.readMany) {
    return store.readMany(ids, "scrape");
  }
  const result = new Map<string, StoredJob>();
  for (let i = 0; i < ids.length; i += JOB_STORE_READ_CONCURRENCY) {
    const batch = ids.slice(i, i + JOB_STORE_READ_CONCURRENCY);
    const entries = await Promise.all(
      batch.map(async id => [id, await store.read(id, "scrape")] as const),
    );
    for (const [id, job] of entries) {
      if (job) {
        result.set(id, job);
      }
    }
  }
  return result;
}

export async function getJob(
  id: string,
  _logger = logger,
): Promise<PseudoJob<Document> | null> {
  const store = service.modules.jobStore;
  const externalStore = store.storesResultsExternally?.() ?? false;
  const readStore = async (): Promise<{
    stored: StoredJob | null;
    error: Error | null;
  }> => {
    try {
      return { stored: await store.read(id, "scrape"), error: null };
    } catch (error: unknown) {
      _logger.warn("Job store read failed", {
        error,
        scrapeId: id,
      });
      return {
        stored: null,
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }
  };

  let nuqJob: NuQJob<ScrapeJobData | null, Document | null> | null;
  let stored: StoredJob | null = null;
  let storeReadError: Error | null = null;
  if (externalStore) {
    let storeResult: { stored: StoredJob | null; error: Error | null };
    [nuqJob, storeResult] = await Promise.all([
      scrapeQueue.getJob(id, _logger),
      readStore(),
    ]);
    stored = storeResult.stored;
    storeReadError = storeResult.error;
  } else {
    nuqJob = await scrapeQueue.getJob(id, _logger);
    if (!nuqJob) {
      const storeResult = await readStore();
      stored = storeResult.stored;
      storeReadError = storeResult.error;
    }
  }

  if (!nuqJob && !stored) {
    if (storeReadError) {
      throw storeReadError;
    }
    return null;
  }

  if (nuqJob && nuqJob.data && nuqJob.data.mode !== "single_urls") {
    return null;
  }

  if (
    !stored?.document &&
    storeReadError &&
    service.modules.jobStore.storesResultsExternally?.() &&
    nuqJob?.status === "completed" &&
    !nuqJob.returnvalue
  ) {
    throw storeReadError;
  }

  const scrapeOptions =
    nuqJob?.data && "scrapeOptions" in nuqJob.data
      ? nuqJob.data.scrapeOptions
      : null;
  const status: NuQJobStatus = stored
    ? stored.state
    : nuqJob
      ? nuqJob.status
      : "failed";

  const job: PseudoJob<Document> = {
    id,
    status,
    returnvalue: extractDocument(stored?.document, nuqJob?.returnvalue),
    data: {
      scrapeOptions,
    },
    timestamp:
      stored?.completedAtMs ?? nuqJob?.createdAt.valueOf() ?? Date.now(),
    failedReason: (stored?.error ?? nuqJob?.failedReason) || undefined,
  };

  return job;
}

export async function getJobs(
  ids: Array<string>,
  _logger = logger,
): Promise<Array<PseudoJob<Document>>> {
  const fetchExternal = Boolean(
    service.modules.jobStore.storesResultsExternally?.(),
  );
  const [nuqJobs, externalJobs] = await Promise.all([
    scrapeQueue.getJobs(ids, _logger),
    fetchExternal
      ? readStoredJobs(ids)
      : Promise.resolve(new Map<string, StoredJob>()),
  ]);

  const nuqJobMap = new Map<
    string,
    NuQJob<ScrapeJobData | null, Document | null>
  >();
  for (const job of nuqJobs) {
    nuqJobMap.set(job.id, job);
  }

  let storedJobMap = externalJobs;
  if (!fetchExternal) {
    const missingIds = nuqJobs
      .filter(
        job =>
          job.status === "completed" &&
          (job.returnvalue === null || job.returnvalue === undefined),
      )
      .map(job => job.id);
    if (missingIds.length > 0) {
      storedJobMap = await readStoredJobs(missingIds);
    }
  }

  const jobs: Array<PseudoJob<Document>> = [];

  for (const id of ids) {
    const nuqJob = nuqJobMap.get(id);
    const storedJob = storedJobMap.get(id);

    if (!nuqJob) {
      continue;
    }

    const scrapeOptions =
      nuqJob.data && "scrapeOptions" in nuqJob.data
        ? nuqJob.data.scrapeOptions
        : null;

    const job: PseudoJob<Document> = {
      id,
      status: nuqJob.status,
      returnvalue: extractDocument(storedJob?.document, nuqJob.returnvalue),
      data: {
        scrapeOptions,
      },
      timestamp: nuqJob.createdAt.valueOf(),
      failedReason: nuqJob.failedReason || undefined,
    };

    jobs.push(job);
  }

  return jobs;
}

const RUNNING_CREDITS_CACHE_TTL_MS = 2000;

/**
 * Credits for a job that is still running, shared between API processes for a
 * short time. The finished count is part of the key, so progress always causes
 * a fresh read. Finished jobs and billing must read `jobStore.usage` directly.
 */
async function readRunningCredits(
  jobId: string,
  requestId: string,
  finishedJobs: number,
): Promise<number | null> {
  const key = `crawl-status-credits:${jobId}:${finishedJobs}`;
  const cached = await redisEvictConnection.get(key).catch((error: unknown) => {
    warnEvictReadFailure("v2.crawl-status.runningCredits", error);
    return null;
  });
  if (cached !== null && NON_NEGATIVE_INT_RE.test(cached)) {
    return Number(cached);
  }

  const credits = await service.modules.jobStore.usage(requestId, {
    emptyAsZero: true,
  });
  if (credits !== null) {
    void redisEvictConnection
      .set(key, credits, "PX", RUNNING_CREDITS_CACHE_TTL_MS)
      .catch((error: unknown) => {
        warnEvictWriteFailure("v2.crawl-status.runningCredits", error);
      });
  }
  return credits;
}

export async function crawlStatusController(
  req: RequestWithAuth<CrawlStatusParams, undefined, CrawlStatusResponse>,
  res: Response<CrawlStatusResponse>,
  isBatch = false,
) {
  const uuidReg =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!req.params.jobId || !uuidReg.test(req.params.jobId)) {
    return res.status(400).json({
      success: false,
      error: "Invalid job ID",
    });
  }

  const parsedSkip = parseNonNegativeIntQueryParam(req.query.skip);
  if (
    !parsedSkip.ok ||
    (parsedSkip.value !== undefined &&
      parsedSkip.value > Number.MAX_SAFE_INTEGER - MAX_CRAWL_STATUS_LIMIT)
  ) {
    return res.status(400).json({
      success: false,
      error: "Invalid skip parameter: must be a non-negative integer",
    });
  }

  const parsedLimit = parseNonNegativeIntQueryParam(req.query.limit);
  if (!parsedLimit.ok) {
    return res.status(400).json({
      success: false,
      error: "Invalid limit parameter: must be a non-negative integer",
    });
  }

  const start = parsedSkip.value ?? 0;
  const pageSize =
    parsedLimit.value !== undefined
      ? Math.min(parsedLimit.value, MAX_CRAWL_STATUS_LIMIT)
      : DEFAULT_CRAWL_STATUS_LIMIT;

  const group = await crawlGroup.getGroup(req.params.jobId);
  const groupAnyJob = await scrapeQueue.getGroupAnyJob(
    req.params.jobId,
    req.auth.team_id,
  );
  const sc = await getCrawl(req.params.jobId);

  if (!group || (!groupAnyJob && (!sc || sc.team_id !== req.auth.team_id))) {
    return res.status(404).json({ success: false, error: "Job not found" });
  }

  const zeroDataRetention = !!(
    storedZeroDataRetention(groupAnyJob?.data) ?? storedZeroDataRetention(sc)
  );

  const numericStats = await scrapeQueue.getGroupNumericStats(
    req.params.jobId,
    logger.child({ zeroDataRetention }),
  );

  const requestId = sc?.requestId ?? req.params.jobId;
  const isRunning = group.status === "active" && !sc?.cancelled;
  const creditsBilled = isRunning
    ? await readRunningCredits(
        req.params.jobId,
        requestId,
        (numericStats.completed ?? 0) + (numericStats.failed ?? 0),
      )
    : await service.modules.jobStore.usage(requestId, { emptyAsZero: true });

  // check if the crawl failed during kickoff (e.g. queue full)
  const crawlError = await getCrawlError(req.params.jobId);

  const outputBulkA: CrawlStatusSummary = {
    status: sc?.cancelled
      ? "cancelled"
      : group.status === "active"
        ? "scraping"
        : group.status,
    completed: numericStats.completed ?? 0,
    total:
      (numericStats.completed ?? 0) +
      (numericStats.active ?? 0) +
      (numericStats.queued ?? 0) +
      (numericStats.backlog ?? 0),
    creditsUsed: creditsBilled ?? -1,
  };

  // if the crawl has a stored error and no jobs were ever created, mark as failed
  if (
    crawlError &&
    outputBulkA.total === 0 &&
    outputBulkA.status === "completed"
  ) {
    outputBulkA.status = "failed";
  }

  // if the crawl failed during kickoff, return immediately without fetching/processing jobs (there are none)
  if (outputBulkA.status === "failed" && crawlError) {
    const createdAtMs = sc?.createdAt;
    return res.status(200).json({
      success: false,
      error: crawlError,
      status: "failed",
      completed: 0,
      total: 0,
      creditsUsed: outputBulkA.creditsUsed ?? 0,
      expiresAt: (await getCrawlExpiry(req.params.jobId)).toISOString(),
      data: [],
      ...(createdAtMs && {
        createdAt: new Date(createdAtMs).toISOString(),
        completedAt: new Date(createdAtMs).toISOString(),
        duration: 0,
      }),
    });
  }

  const doneJobs =
    pageSize === 0
      ? []
      : await scrapeQueue.getGroupJobs(
          req.params.jobId,
          "completed",
          pageSize,
          start,
          logger.child({ zeroDataRetention }),
        );

  const scrapes: Array<Document> = [];
  let iteratedOver = 0;
  let bytes = 0;

  const appendScrape = (id: string, scrape: Document | null) => {
    if (scrape) {
      scrapes.push(scrape);
      bytes += Buffer.byteLength(JSON.stringify(scrape), "utf8");
    } else {
      logger.warn("Job was considered done, but returnvalue is undefined!", {
        jobId: id,
        returnvalue: scrape,
        zeroDataRetention,
      });
    }
    iteratedOver++;
  };

  let index = 0;
  while (index < doneJobs.length && bytes < CRAWL_STATUS_BYTES_LIMIT) {
    const job = doneJobs[index];
    if (job.returnvalue !== null && job.returnvalue !== undefined) {
      appendScrape(job.id, extractDocument(undefined, job.returnvalue));
      index++;
      continue;
    }

    const batchJobs: typeof doneJobs = [];
    while (
      index < doneJobs.length &&
      batchJobs.length < STORED_JOB_READ_BATCH_SIZE &&
      (doneJobs[index].returnvalue === null ||
        doneJobs[index].returnvalue === undefined)
    ) {
      batchJobs.push(doneJobs[index]);
      index++;
    }

    const storedById = await readStoredJobs(batchJobs.map(x => x.id));
    for (const batchJob of batchJobs) {
      appendScrape(
        batchJob.id,
        extractDocument(
          storedById.get(batchJob.id)?.document,
          batchJob.returnvalue,
        ),
      );
      if (bytes >= CRAWL_STATUS_BYTES_LIMIT) {
        break;
      }
    }
  }

  if (bytes > CRAWL_STATUS_BYTES_LIMIT && scrapes.length !== 1) {
    scrapes.splice(scrapes.length - 1, 1);
    iteratedOver--;
  }

  const limitQuery =
    parsedLimit.value !== undefined ? `&limit=${pageSize}` : "";
  const outputBulkB = {
    data: scrapes,
    // Only completed documents are paged, so a finished job's cursor ends after
    // its last one. `completed` is read before this page, so a full or
    // size-capped page keeps the cursor for jobs that finished meanwhile.
    next:
      pageSize > 0 &&
      (outputBulkA.status === "scraping" ||
        (outputBulkA.completed ?? 0) > start + iteratedOver ||
        doneJobs.length > iteratedOver ||
        (outputBulkA.status !== "completed" &&
          doneJobs.length > 0 &&
          doneJobs.length === pageSize))
        ? `${req.protocol}://${req.host}/v2/${isBatch ? "batch/scrape" : "crawl"}/${req.params.jobId}?skip=${start + iteratedOver}${limitQuery}`
        : undefined,
  };

  // Check for robots.txt blocked URLs and add warning if found
  let warning: string | undefined;
  try {
    const rbCount = await getCrawlRobotsBlockedCount(req.params.jobId);
    // Emit as separate simple logs so no meta is lost in sinks
    const statusNow = outputBulkA.status ?? "scraping";
    if (rbCount > 0 && statusNow !== "scraping") {
      warning = `One or more pages could not be crawled because the site's robots.txt disallows them. See the robotsBlocked list on GET /v2/${isBatch ? "batch/scrape" : "crawl"}/${req.params.jobId}/errors. Teams with the feature enabled can set ignoreRobotsTxt: true.`;
    }
  } catch (error: unknown) {
    // If we can't check robots blocked URLs, continue without warning
    logger.debug("Failed to check robots blocked URLs", {
      error,
      zeroDataRetention,
    });
  }

  // Check if we should warn about base domain for crawl results
  const resultCount =
    outputBulkA.completed ?? outputBulkA.total ?? outputBulkB.data.length;
  const currentStatus = outputBulkA.status ?? "scraping";
  if (!warning && currentStatus !== "scraping" && resultCount <= 1) {
    // Get the original crawl URL and options from stored crawl data
    const crawl = await getCrawl(req.params.jobId);
    if (crawl && crawl.originUrl && !isBaseDomain(crawl.originUrl)) {
      // Don't show warning if user is already using crawlEntireDomain
      const isUsingCrawlEntireDomain = readCrawlEntireDomain(
        crawl.crawlerOptions,
      );
      if (!isUsingCrawlEntireDomain) {
        const baseDomain = extractBaseDomain(crawl.originUrl);
        if (baseDomain) {
          warning = `Only ${resultCount} result(s) found. For broader coverage, try crawling with crawlEntireDomain=true or start from a higher-level path like ${baseDomain}`;
        }
      }
    }
  }

  const status = outputBulkA.status ?? "scraping";
  const createdAtMs = sc?.createdAt;
  const lastDoneMs =
    status !== "scraping"
      ? await getLastDoneJobTimestamp(req.params.jobId)
      : null;
  const completedAtMs =
    status === "completed" || status === "failed" || status === "cancelled"
      ? (lastDoneMs ?? createdAtMs ?? null)
      : null;
  const durationSeconds = createdAtMs
    ? Math.max(0, ((completedAtMs ?? Date.now()) - createdAtMs) / 1000)
    : undefined;

  return res.status(200).json({
    success: true,
    status,
    completed: outputBulkA.completed ?? 0,
    total: outputBulkA.total ?? 0,
    creditsUsed: outputBulkA.creditsUsed ?? 0,
    expiresAt: (await getCrawlExpiry(req.params.jobId)).toISOString(),
    next: outputBulkB.next,
    data: outputBulkB.data,
    ...(createdAtMs && { createdAt: new Date(createdAtMs).toISOString() }),
    ...(completedAtMs && {
      completedAt: new Date(completedAtMs).toISOString(),
    }),
    ...(durationSeconds !== undefined && { duration: durationSeconds }),
    ...(warning && { warning }),
  });
}
