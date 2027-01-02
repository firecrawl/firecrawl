import "dotenv/config";
import { config } from "../../config";
import { shutdownLogs, shutdownTracing } from "../../otel";
import { recordError } from "../../lib/otel-errors";
import {
  scrapeQueue,
  nuqGetLocalMetrics,
  nuqHealthCheck,
  nuqShutdown,
  crawlFinishedQueue,
} from "./nuq";
import { createQueueHealthProbe } from "./nuq-health";
import Express from "express";
import { logger } from "../../lib/logger";
import { startRole } from "../../main";
import { runProcessStop } from "../../service/service";

export async function start() {
  const app = Express();

  app.get("/metrics", (_, res) =>
    res.contentType("text/plain").send(nuqGetLocalMetrics()),
  );
  const isHealthy = createQueueHealthProbe(
    "nuq-prefetch-worker",
    nuqHealthCheck,
  );
  app.get("/health", async (_, res) => {
    if (await isHealthy()) {
      res.status(200).send("OK");
    } else {
      res.status(500).send("Not OK");
    }
  });

  const server = app.listen(
    config.NUQ_PREFETCH_WORKER_PORT,
    (error?: Error) => {
      if (error) {
        logger.error("Failed to start NuQ prefetch worker metrics server", {
          error,
          port: config.NUQ_PREFETCH_WORKER_PORT,
        });
        throw error;
      }

      logger.info("NuQ prefetch worker metrics server started");
    },
  );

  async function shutdown() {
    server.close();
    try {
      await nuqShutdown();
    } finally {
      await runProcessStop("nuq-prefetch-worker");
    }
    await Promise.all([shutdownTracing(), shutdownLogs()]);
    process.exit(0);
  }

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });

  try {
    await Promise.all([
      (async () => {
        while (true) {
          await crawlFinishedQueue.prefetchJobs();
          await new Promise<void>(resolve => {
            setTimeout(resolve, 250);
          });
        }
      })(),
      (async () => {
        while (true) {
          if (config.NUQ_PREFETCH_WORKER_HEARTBEAT_URL) {
            fetch(config.NUQ_PREFETCH_WORKER_HEARTBEAT_URL).catch(() => {});
          }
          await scrapeQueue.prefetchJobs();
          await new Promise<void>(resolve => {
            setTimeout(resolve, 250);
          });
        }
      })(),
    ]);
  } catch (error: unknown) {
    recordError(error, {
      source: "worker",
      worker: "nuq-prefetch-worker",
      zdr: true,
      severity: "fatal",
    });
    logger.error("Error in prefetch worker", { error });
    await Promise.all([shutdownTracing(2000), shutdownLogs(2000)]);
    process.exit(1);
  }

  logger.info("All prefetch workers exited. Shutting down...");
  await shutdown();
}

if (require.main === module) {
  void startRole("nuq-prefetch-worker");
}
