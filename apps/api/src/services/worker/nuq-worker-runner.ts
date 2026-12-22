import type { Logger } from "winston";
import { config } from "../../config";
import { withZeroDataRetention } from "../../lib/otel-tracer";
import { recordError } from "../../lib/otel-errors";
import { classifyRequestOutcome, isTransportableError } from "../../lib/error";
import { shutdownLogs, shutdownTracing } from "../../otel";
import { logger as _logger } from "../../lib/logger";
import { jobDurationSeconds } from "../../lib/job-metrics";
import { storedZeroDataRetention } from "../../lib/request-context";
import { processJobInternal } from "./scrape-worker";
import type { NuQJob } from "./nuq";
import type { ScrapeJobData } from "../../types";
import { register } from "prom-client";
import Express from "express";
import { startNodeRuntimeMetrics } from "../../lib/node-runtime-metrics";
import { service } from "../../service";
import { initializeEngineForcing } from "../../scraper/WebScraper/utils/engine-forcing";
import { runProcessStop } from "../../service/service";

export type WorkerQueue = {
  getJobToProcess(
    logger?: Logger,
  ): Promise<NuQJob<ScrapeJobData, unknown> | null>;
  renewLock(id: string, lock: string, logger?: Logger): Promise<boolean>;
  jobFinish(
    id: string,
    lock: string,
    returnvalue: unknown,
    logger?: Logger,
  ): Promise<boolean>;
  jobFail(
    id: string,
    lock: string,
    failedReason: string,
    logger?: Logger,
  ): Promise<boolean>;
};

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export async function runNuqWorker(options: {
  serviceName: string;
  queue: WorkerQueue;
  healthCheck: () => Promise<boolean>;
  metrics?: () => string | Promise<string>;
  beforeStart?: () => void | Promise<void>;
  beforeShutdown?: () => void | Promise<void>;
  shutdown?: () => void | Promise<void>;
}) {
  try {
    await service.modules.blocklist.init();
    initializeEngineForcing();
    await options.beforeStart?.();
  } catch (error: unknown) {
    recordError(error, {
      source: "worker",
      worker: options.serviceName,
      zdr: true,
      severity: "fatal",
    });
    _logger.error("Failed to initialize NuQ worker", {
      module: options.serviceName,
      error,
    });
    await Promise.all([shutdownTracing(2000), shutdownLogs(2000)]);
    process.exit(1);
  }

  let isShuttingDown = false;
  let shutdownStartedAt: number | undefined;

  const app = Express();
  startNodeRuntimeMetrics();

  app.get("/metrics", async (_, res) => {
    const localMetrics = options.metrics ? await options.metrics() : "";
    res
      .contentType("text/plain")
      .send(localMetrics + "\n" + (await register.metrics()));
  });
  app.get("/health", async (_, res) => {
    try {
      if (await withTimeout(options.healthCheck(), 1000, "NuQ health check")) {
        res.status(200).send("OK");
      } else {
        res.status(500).send("Not OK");
      }
    } catch (error: unknown) {
      _logger.warn("NuQ worker health check failed", {
        module: options.serviceName,
        error,
      });
      res.status(500).send("Not OK");
    }
  });

  const server = app.listen(config.NUQ_WORKER_PORT, (error?: Error) => {
    if (error) {
      _logger.error("Failed to start NuQ worker metrics server", {
        module: options.serviceName,
        error,
        port: config.NUQ_WORKER_PORT,
      });
      throw error;
    }

    _logger.info("NuQ worker metrics server started", {
      module: options.serviceName,
    });
  });

  function shutdown() {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;
    shutdownStartedAt = Date.now();
    _logger.info("NuQ worker stopping after active work", {
      module: options.serviceName,
    });
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  let noJobTimeout = 1500;

  while (!isShuttingDown) {
    const job = await options.queue.getJobToProcess();

    if (job === null) {
      _logger.info("No jobs to process", { module: "nuq/metrics" });
      await new Promise<void>(resolve => {
        setTimeout(resolve, noJobTimeout);
      });
      if (!config.NUQ_RABBITMQ_URL) {
        noJobTimeout = Math.min(noJobTimeout * 2, 10_000);
      }
      continue;
    }

    noJobTimeout = 500;

    const logger = _logger.child({
      module: options.serviceName,
      scrapeId: job.id,
      zeroDataRetention: storedZeroDataRetention(job.data) ?? false,
    });

    const jobLock = job.lock;
    if (!jobLock) {
      logger.warn("Acquired job without lock");
      continue;
    }

    logger.info("Acquired job");

    const lockRenewInterval = setInterval(() => {
      void (async () => {
        try {
          logger.info("Renewing lock");
          if (!(await options.queue.renewLock(job.id, jobLock, logger))) {
            logger.warn("Failed to renew lock");
            clearInterval(lockRenewInterval);
            return;
          }
          logger.info("Renewed lock");
        } catch (error: unknown) {
          logger.warn("Failed to renew lock", { error });
        }
      })();
    }, 15_000);

    let processResult:
      | { ok: true; data: Awaited<ReturnType<typeof processJobInternal>> }
      | { ok: false; error: unknown };

    const endJobTimer = jobDurationSeconds.startTimer({ type: job.data.mode });

    try {
      processResult = { ok: true, data: await processJobInternal(job) };
    } catch (error: unknown) {
      processResult = { ok: false, error };
    }

    clearInterval(lockRenewInterval);

    // The job span has ended by now; keep the queue bookkeeping (which records
    // the failure reason) unrecorded for zero-data-retention jobs too.
    const zeroDataRetention = storedZeroDataRetention(job.data) === true;

    await withZeroDataRetention(zeroDataRetention, async () => {
      if (processResult.ok) {
        endJobTimer({ status: "success" });
        if (
          !(await options.queue.jobFinish(
            job.id,
            jobLock,
            processResult.data,
            logger,
          ))
        ) {
          logger.warn("Could not update job status");
        }
      } else {
        endJobTimer({ status: "failed" });
        const underlying =
          processResult.error instanceof Error &&
          processResult.error.cause !== undefined
            ? processResult.error.cause
            : processResult.error;
        const isExpectedOutcome =
          isTransportableError(underlying) &&
          classifyRequestOutcome(500, underlying.code) !== "platform_error";
        if (!isExpectedOutcome) {
          recordError(underlying, {
            source: "worker",
            worker: options.serviceName,
            jobId: job.id,
            scrapeId: job.id,
            teamId: job.data.team_id,
            zdr: zeroDataRetention,
          });
        }
        if (
          !(await options.queue.jobFail(
            job.id,
            jobLock,
            processResult.error instanceof Error
              ? processResult.error.message
              : typeof processResult.error === "string"
                ? processResult.error
                : JSON.stringify(processResult.error),
            logger,
          ))
        ) {
          logger.warn("Could not update job status");
        }
      }
    });
  }

  _logger.info("NuQ worker shutting down", {
    module: options.serviceName,
    workDrainMs:
      shutdownStartedAt !== undefined ? Date.now() - shutdownStartedAt : 0,
  });

  server.close(() => {
    void (async () => {
      try {
        await options.beforeShutdown?.();
        await options.shutdown?.();
      } finally {
        await runProcessStop(options.serviceName);
      }
      await Promise.all([shutdownTracing(), shutdownLogs()]);
      _logger.info("NuQ worker shut down", { module: options.serviceName });
      process.exit(0);
    })();
  });
}
