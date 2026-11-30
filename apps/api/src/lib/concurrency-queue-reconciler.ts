import type { Logger } from "winston";
import { validate as isUUID } from "uuid";
import { getRedisConnection } from "../services/queue-service";
import { scrapeQueue } from "../services/worker/nuq";
import type { NuQJob } from "../services/worker/nuq";
import type { ScrapeJobData } from "../types";
import {
  getConcurrencyLimitActiveJobs,
  getNextConcurrentJob,
  MAX_BACKLOG_TIMEOUT_MS,
  observeJobEnqueued,
  pushConcurrencyLimitActiveJob,
  pushConcurrencyLimitedJob,
  pushConcurrencyLimitedJobs,
  pushCrawlConcurrencyLimitActiveJob,
  removeConcurrencyLimitActiveJob,
  removeCrawlConcurrencyLimitActiveJob,
} from "./concurrency-limit";
import { getCrawl } from "./crawl-redis";
import type { StoredCrawl } from "./crawl-redis";
import { recordCrawlStateMissing } from "./crawl-state-metrics";
import { logger as _logger } from "./logger";
import { currentLimits } from "./limits";

interface ReconcileOptions {
  teamId?: string;
  logger?: Logger;
}

interface ReconcileResult {
  teamsScanned: number;
  teamsWithDrift: number;
  jobsRequeued: number;
  jobsStarted: number;
}

function isExtractJob(data: ScrapeJobData): boolean {
  return "is_extract" in data && !!data.is_extract;
}

function getBacklogJobTimeout(jobData: ScrapeJobData): number {
  if (jobData.crawl_id) {
    return MAX_BACKLOG_TIMEOUT_MS;
  }

  if ("scrapeOptions" in jobData && jobData.scrapeOptions?.timeout) {
    return jobData.scrapeOptions.timeout;
  }

  return 60 * 1000;
}

async function requeueJob(
  ownerId: string,
  job: NuQJob<ScrapeJobData>,
): Promise<void> {
  await pushConcurrencyLimitedJob(
    ownerId,
    {
      id: job.id,
      data: job.data,
      priority: job.priority,
      listenable: job.listenChannelId !== undefined,
    },
    getBacklogJobTimeout(job.data),
  );
}

export const BACKLOG_PAGE_SIZE = 1000;
export const MAX_BACKLOG_IDS_PER_TEAM_PER_PASS = 50_000;

const backlogScanCursors = new Map<string, string>();

async function getIDsMissingFromQueue(
  teamId: string,
  ids: Array<string>,
): Promise<Array<string>> {
  const queueKey = `concurrency-limit-queue:${teamId}`;
  const pipeline = getRedisConnection().pipeline();
  for (const id of ids) {
    pipeline.zscore(queueKey, id);
  }
  const results = (await pipeline.exec()) ?? [];
  return ids.filter((_, i) => {
    const [error, score] = results[i] ?? [null, null];
    if (error) {
      throw error;
    }
    return score === null;
  });
}

interface TeamRecoveryState {
  maxCrawlConcurrency: number;
  maxExtractConcurrency: number;
  activeCrawlCount: number;
  activeExtractCount: number;
}

async function loadTeamRecoveryState(
  ownerId: string,
  teamLogger: Logger,
): Promise<TeamRecoveryState | null> {
  // Crawl and extract share the same per-team concurrency limit; null means unlimited.
  let teamConcurrency: number | null;
  try {
    teamConcurrency = await currentLimits().teamConcurrency(ownerId);
  } catch (error: unknown) {
    teamLogger.warn(
      "Failed to resolve team concurrency limit, skipping drift recovery for team",
      { error },
    );
    return null;
  }

  // Split active count by type so one type's active jobs don't gate the other
  const activeJobIds = await getConcurrencyLimitActiveJobs(ownerId);
  const activeJobs = await scrapeQueue.getJobs(activeJobIds, teamLogger);
  let activeCrawlCount = 0;
  let activeExtractCount = 0;
  for (const aj of activeJobs) {
    if (isExtractJob(aj.data)) {
      activeExtractCount++;
    } else {
      activeCrawlCount++;
    }
  }

  return {
    maxCrawlConcurrency: teamConcurrency ?? Infinity,
    maxExtractConcurrency: teamConcurrency ?? Infinity,
    activeCrawlCount,
    activeExtractCount,
  };
}

async function recoverJobs(
  ownerId: string,
  jobsToRecover: Array<NuQJob<ScrapeJobData>>,
  state: TeamRecoveryState,
  teamLogger: Logger,
): Promise<{ jobsStarted: number; jobsRequeued: number }> {
  const jobsToStart: typeof jobsToRecover = [];
  const jobsToQueue: typeof jobsToRecover = [];

  const crawls = new Map<string, StoredCrawl | null>();
  for (const job of jobsToRecover) {
    const crawlId = job.data.crawl_id;
    if (crawlId && !crawls.has(crawlId)) {
      const sc = await getCrawl(crawlId);
      crawls.set(crawlId, sc);
      if (!sc) {
        recordCrawlStateMissing("gate", crawlId, teamLogger, {
          teamId: ownerId,
        });
      }
    }
    if (crawlId && crawls.get(crawlId) === null) {
      // Back to the queue, where the gate caps a missing crawl at one job.
      jobsToQueue.push(job);
      continue;
    }

    const isExtract = isExtractJob(job.data);
    const teamLimit = isExtract
      ? state.maxExtractConcurrency
      : state.maxCrawlConcurrency;
    const activeCount = isExtract
      ? state.activeExtractCount
      : state.activeCrawlCount;

    if (activeCount < teamLimit) {
      jobsToStart.push(job);
      if (isExtract) {
        state.activeExtractCount++;
      } else {
        state.activeCrawlCount++;
      }
    } else {
      jobsToQueue.push(job);
    }
  }

  let jobsStarted = 0;
  let jobsRequeued = 0;

  await pushConcurrencyLimitedJobs(
    ownerId,
    jobsToQueue.map(job => ({
      job: {
        id: job.id,
        data: job.data,
        priority: job.priority,
        listenable: job.listenChannelId !== undefined,
      },
      timeout: getBacklogJobTimeout(job.data),
    })),
  );
  jobsRequeued += jobsToQueue.length;

  for (const job of jobsToStart) {
    const promoted = await scrapeQueue.promoteJobFromBacklogOrAdd(
      job.id,
      job.data,
      {
        priority: job.priority,
        listenable: job.listenChannelId !== undefined,
        ownerId: job.data.team_id ?? undefined,
        groupId: job.data.crawl_id ?? undefined,
      },
    );

    if (promoted !== null) {
      await pushConcurrencyLimitActiveJob(ownerId, job.id, 60 * 1000);

      if (job.data.crawl_id) {
        const sc = crawls.get(job.data.crawl_id);
        if (sc?.crawlerOptions?.delay || sc?.maxConcurrency) {
          await pushCrawlConcurrencyLimitActiveJob(
            job.data.crawl_id,
            job.id,
            60 * 1000,
          );
        }
      }

      observeJobEnqueued(job.id, job.data);
      jobsStarted++;
    } else {
      teamLogger.warn("Job promotion failed, re-queuing job", {
        jobId: job.id,
      });
      await requeueJob(ownerId, job);
      jobsRequeued++;
    }
  }

  return { jobsStarted, jobsRequeued };
}

async function reconcileTeam(
  ownerId: string,
  teamLogger: Logger,
): Promise<{ jobsStarted: number; jobsRequeued: number } | null> {
  let afterId = backlogScanCursors.get(ownerId) ?? null;
  let scanned = 0;
  let state: TeamRecoveryState | null = null;
  let missingJobs = 0;
  let recoveredJobs = 0;
  let jobsStarted = 0;
  let jobsRequeued = 0;

  while (true) {
    const backloggedJobIDs = await scrapeQueue.getBackloggedJobIDsOfOwner(
      ownerId,
      afterId,
      BACKLOG_PAGE_SIZE,
      teamLogger,
    );
    scanned += backloggedJobIDs.length;

    const missingJobIDs =
      backloggedJobIDs.length === 0
        ? []
        : await getIDsMissingFromQueue(ownerId, backloggedJobIDs);
    const jobsToRecover = await scrapeQueue.getJobsFromBacklog(
      missingJobIDs,
      teamLogger,
    );
    missingJobs += missingJobIDs.length;

    if (jobsToRecover.length > 0) {
      state ??= await loadTeamRecoveryState(ownerId, teamLogger);
      if (state === null) {
        return null;
      }
      recoveredJobs += jobsToRecover.length;
      const pageResult = await recoverJobs(
        ownerId,
        jobsToRecover,
        state,
        teamLogger,
      );
      jobsStarted += pageResult.jobsStarted;
      jobsRequeued += pageResult.jobsRequeued;
    }

    const lastId = backloggedJobIDs.at(-1);
    if (backloggedJobIDs.length < BACKLOG_PAGE_SIZE || lastId === undefined) {
      backlogScanCursors.delete(ownerId);
      break;
    }
    afterId = lastId;
    if (scanned >= MAX_BACKLOG_IDS_PER_TEAM_PER_PASS) {
      backlogScanCursors.set(ownerId, lastId);
      teamLogger.info("Backlog scan hit per-pass cap, resuming next pass", {
        scanned,
      });
      break;
    }
  }

  if (recoveredJobs === 0) {
    return null;
  }

  teamLogger.info("Recovered drift in concurrency queue", {
    missingJobs,
    recoveredJobs,
    requeuedJobs: jobsRequeued,
    startedJobs: jobsStarted,
  });

  return { jobsStarted, jobsRequeued };
}

async function drainQueue(
  ownerId: string,
  teamLogger: Logger,
): Promise<{ jobsPromoted: number; staleSkipped: number }> {
  // Crawl and extract share the same per-team concurrency limit; null means unlimited.
  let teamConcurrency: number | null;
  try {
    teamConcurrency = await currentLimits().teamConcurrency(ownerId);
  } catch (error: unknown) {
    teamLogger.warn(
      "Failed to resolve team concurrency limit, skipping queue drain for team",
      { error },
    );
    return { jobsPromoted: 0, staleSkipped: 0 };
  }
  const maxCrawlConcurrency = teamConcurrency ?? Infinity;
  const maxExtractConcurrency = teamConcurrency ?? Infinity;

  const activeIds = await getConcurrencyLimitActiveJobs(ownerId);
  const activeJobs = await scrapeQueue.getJobs(activeIds, teamLogger);
  let crawlCount = 0;
  let extractCount = 0;
  for (const aj of activeJobs) {
    if (isExtractJob(aj.data)) {
      extractCount++;
    } else {
      crawlCount++;
    }
  }

  let jobsPromoted = 0;
  let staleSkipped = 0;
  let typeBlocked = 0;

  while (staleSkipped + typeBlocked < 100) {
    if (
      crawlCount >= maxCrawlConcurrency &&
      extractCount >= maxExtractConcurrency
    ) {
      break;
    }

    const nextJob = await getNextConcurrentJob(ownerId);
    if (nextJob === null) {
      break;
    }

    const isExtract = isExtractJob(nextJob.job.data);
    const typeLimit = isExtract ? maxExtractConcurrency : maxCrawlConcurrency;
    const typeCount = isExtract ? extractCount : crawlCount;

    if (typeCount >= typeLimit) {
      await pushConcurrencyLimitedJob(
        ownerId,
        {
          id: nextJob.job.id,
          data: nextJob.job.data,
          priority: nextJob.job.priority,
          listenable: nextJob.job.listenable,
        },
        nextJob.timeout === Infinity ? MAX_BACKLOG_TIMEOUT_MS : nextJob.timeout,
      );
      typeBlocked++;
      continue;
    }

    await pushConcurrencyLimitActiveJob(ownerId, nextJob.job.id, 60 * 1000);
    if (nextJob.job.data.crawl_id) {
      await pushCrawlConcurrencyLimitActiveJob(
        nextJob.job.data.crawl_id,
        nextJob.job.id,
        60 * 1000,
      );
    }

    const promoted = await scrapeQueue.promoteJobFromBacklogOrAdd(
      nextJob.job.id,
      nextJob.job.data,
      {
        priority: nextJob.job.priority,
        listenable: nextJob.job.listenable,
        ownerId: nextJob.job.data.team_id ?? undefined,
        groupId: nextJob.job.data.crawl_id ?? undefined,
      },
    );

    if (promoted !== null) {
      observeJobEnqueued(nextJob.job.id, nextJob.job.data);
      if (isExtract) {
        extractCount++;
      } else {
        crawlCount++;
      }
      jobsPromoted++;
    } else {
      await removeConcurrencyLimitActiveJob(ownerId, nextJob.job.id);
      if (nextJob.job.data.crawl_id) {
        await removeCrawlConcurrencyLimitActiveJob(
          nextJob.job.data.crawl_id,
          nextJob.job.id,
        );
      }
      staleSkipped++;
    }
  }

  if (staleSkipped >= 100) {
    teamLogger.warn(
      "Queue drain hit 100 stale entries without fully draining",
      { ownerId },
    );
  }

  return { jobsPromoted, staleSkipped };
}

export async function reconcileConcurrencyQueue(
  options: ReconcileOptions = {},
): Promise<ReconcileResult> {
  const logger = (options.logger ?? _logger).child({
    module: "concurrencyQueueReconciler",
    scopedTeamId: options.teamId,
  });

  let ownerIds: Array<string>;
  if (options.teamId) {
    ownerIds = [options.teamId];
  } else {
    const backlogOwners = (
      await scrapeQueue.getBackloggedOwnerIDs(logger)
    ).filter((x): x is string => typeof x === "string");
    const queueKeys = await getRedisConnection().smembers(
      "concurrency-limit-queues",
    );
    const queueOwners = queueKeys
      .map(k => k.replace("concurrency-limit-queue:", ""))
      .filter(id => id.length > 0 && isUUID(id));
    ownerIds = [...new Set([...backlogOwners, ...queueOwners])];
    const ownerIdSet = new Set(ownerIds);
    for (const ownerId of backlogScanCursors.keys()) {
      if (!ownerIdSet.has(ownerId)) {
        backlogScanCursors.delete(ownerId);
      }
    }
  }

  const result: ReconcileResult = {
    teamsScanned: ownerIds.length,
    teamsWithDrift: 0,
    jobsRequeued: 0,
    jobsStarted: 0,
  };

  for (const ownerId of ownerIds) {
    const teamLogger = logger.child({ teamId: ownerId });

    try {
      const teamResult = await reconcileTeam(ownerId, teamLogger);
      if (teamResult !== null) {
        result.teamsWithDrift++;
        result.jobsStarted += teamResult.jobsStarted;
        result.jobsRequeued += teamResult.jobsRequeued;
      }

      const drainResult = await drainQueue(ownerId, teamLogger);
      if (drainResult.jobsPromoted > 0 || drainResult.staleSkipped > 0) {
        result.jobsStarted += drainResult.jobsPromoted;
        teamLogger.info("Queue drain promoted jobs", {
          jobsPromoted: drainResult.jobsPromoted,
          staleSkipped: drainResult.staleSkipped,
        });
      }
    } catch (error: unknown) {
      teamLogger.error("Failed to reconcile team, skipping", { error });
    }
  }

  return result;
}
