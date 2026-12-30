import { RateLimiterMode } from "../../types";
import type {
  CrawlStatusParams,
  CrawlStatusResponse,
  Document,
  ErrorResponse,
  RequestWithAuth,
} from "./types";
import { v7 as uuidv7 } from "uuid";
import { logger } from "../../lib/logger";
import {
  getCrawl,
  getCrawlError,
  getCrawlExpiry,
  getCrawlJobs,
  getDoneJobsOrdered,
} from "../../lib/crawl-redis";
import type { PseudoJob } from "./crawl-status";
import { getJobs } from "./crawl-status";
import { getConcurrencyLimitedJobs } from "../../lib/concurrency-limit";
import type { NuQJobStatus } from "../../services/worker/nuq-router";
import { scrapeQueue } from "../../services/worker/nuq-router";
import { z } from "zod";
import { service } from "../../service";

const callerOrgSchema = z.object({ orgId: z.string().nullable() });

type ErrorMessage = {
  type: "error";
  error: string;
};

type CatchupMessage = {
  type: "catchup";
  data: CrawlStatusResponse;
};

type DocumentMessage = {
  type: "document";
  data: Document;
};

type DoneMessage = { type: "done" };

type Message = ErrorMessage | CatchupMessage | DoneMessage | DocumentMessage;

export type CrawlStatusSocket = {
  readonly readyState: number;
  send(data: string, cb?: (err?: Error) => void): void;
  close(code?: number, data?: string): void;
  once(event: "close" | "error", listener: () => void): void;
  off(event: "close" | "error", listener: () => void): void;
};

function send(ws: CrawlStatusSocket, msg: Message): Promise<void> | undefined {
  if (ws.readyState === 1) {
    return new Promise<void>((resolve, reject) => {
      ws.send(JSON.stringify(msg), err => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
  }
}

const MAX_WS_CLOSE_REASON_BYTES = 123;

function formatCloseReason(msg: Message): string {
  const serialized = JSON.stringify(msg);
  if (Buffer.byteLength(serialized, "utf8") <= MAX_WS_CLOSE_REASON_BYTES) {
    return serialized;
  }

  if (msg.type === "error") {
    const chars = Array.from(msg.error);
    let low = 0;
    let high = chars.length;
    let best = JSON.stringify({ type: "error", error: "" });

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const suffix = mid < chars.length ? "..." : "";
      const candidate = JSON.stringify({
        type: "error",
        error: chars.slice(0, mid).join("") + suffix,
      });
      if (Buffer.byteLength(candidate, "utf8") <= MAX_WS_CLOSE_REASON_BYTES) {
        best = candidate;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    return best;
  }

  const fallback = JSON.stringify({ type: msg.type });
  return Buffer.byteLength(fallback, "utf8") <= MAX_WS_CLOSE_REASON_BYTES
    ? fallback
    : "";
}

function close(ws: CrawlStatusSocket, code: number, msg: Message) {
  if (ws.readyState <= 1) {
    ws.close(code, formatCloseReason(msg));
  }
}

async function crawlStatusWS(
  ws: CrawlStatusSocket,
  req: RequestWithAuth<CrawlStatusParams, undefined, undefined>,
) {
  let doneJobIDs: Array<string> = [];
  let finished = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    finished = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    ws.off("close", stop);
    ws.off("error", stop);
  };

  const isStopped = () => finished || ws.readyState > 1;

  const finish = (code: number, msg: Message) => {
    stop();
    close(ws, code, msg);
  };

  ws.once("close", stop);
  ws.once("error", stop);

  if (isStopped()) {
    stop();
    return;
  }

  const sc = await getCrawl(req.params.jobId);
  if (isStopped()) {
    stop();
    return;
  }

  if (!sc) {
    return finish(1008, { type: "error", error: "Job not found" });
  }

  if (sc.team_id !== req.auth.team_id) {
    return finish(3003, { type: "error", error: "Forbidden" });
  }

  const scheduleLoop = () => {
    if (isStopped()) {
      stop();
      return;
    }

    timer = setTimeout(() => {
      timer = undefined;
      if (isStopped()) {
        stop();
        return;
      }

      loop().catch((error: unknown) => {
        logger.error("Crawl status WS polling failed", {
          error,
          jobId: req.params.jobId,
        });
        finish(1011, { type: "error", error: "Polling failed" });
      });
    }, 1000);
  };

  const loop = async () => {
    if (isStopped()) {
      stop();
      return;
    }

    const [currentCrawl, jobIDs] = await Promise.all([
      getCrawl(req.params.jobId),
      getCrawlJobs(req.params.jobId),
    ]);

    if (isStopped()) {
      stop();
      return;
    }

    if (!currentCrawl || currentCrawl.cancelled) {
      return finish(1000, { type: "done" });
    }

    const notDoneJobIDs = jobIDs.filter(x => !doneJobIDs.includes(x));
    if (notDoneJobIDs.length === 0) {
      return finish(1000, { type: "done" });
    }

    const newlyDoneJobIDs: Array<string> = (
      await scrapeQueue.getJobsWithStatuses(notDoneJobIDs, [
        "completed",
        "failed",
      ])
    ).map(x => x.id);

    if (isStopped()) {
      stop();
      return;
    }

    if (newlyDoneJobIDs.length > 0) {
      const newlyDoneJobs: Array<PseudoJob<Document>> = await getJobs(
        newlyDoneJobIDs,
        logger,
      );

      if (isStopped()) {
        stop();
        return;
      }

      for (const job of newlyDoneJobs) {
        if (isStopped()) {
          stop();
          return;
        }

        if (job.returnvalue) {
          void send(ws, {
            type: "document",
            data: job.returnvalue,
          })?.catch((error: unknown) => {
            logger.warn("Failed to send crawl document over WebSocket", {
              error,
              jobId: req.params.jobId,
            });
          });
        } else {
          // Crawl errors are ignored.
        }
      }

      doneJobIDs.push(...newlyDoneJobIDs);
    }

    scheduleLoop();
  };

  const [_doneJobIDs, initialJobIDs, throttledJobsSet] = await Promise.all([
    getDoneJobsOrdered(req.params.jobId),
    getCrawlJobs(req.params.jobId),
    getConcurrencyLimitedJobs(req.auth.team_id),
  ]);
  if (isStopped()) {
    stop();
    return;
  }

  let jobIDs = initialJobIDs;

  doneJobIDs = _doneJobIDs;
  const jobs = new Map((await scrapeQueue.getJobs(jobIDs)).map(x => [x.id, x]));
  if (isStopped()) {
    stop();
    return;
  }

  const validJobStatuses: Array<[string, NuQJobStatus]> = [];
  const validJobIDs: Array<string> = [];

  for (const id of jobIDs) {
    if (throttledJobsSet.has(id)) {
      validJobStatuses.push([id, "queued"]);
      validJobIDs.push(id);
    } else {
      const job = jobs.get(id);
      if (job && job.status !== "failed") {
        validJobStatuses.push([id, job.status]);
        validJobIDs.push(id);
      }
    }
  }

  // Check if the crawl failed during kickoff (e.g. queue full)
  const crawlError = await getCrawlError(req.params.jobId);
  if (isStopped()) {
    stop();
    return;
  }

  let status: Exclude<CrawlStatusResponse, ErrorResponse>["status"] =
    sc.cancelled
      ? "cancelled"
      : validJobStatuses.every(x => x[1] === "completed")
        ? "completed"
        : "scraping";

  if (crawlError && jobIDs.length === 0 && status === "completed") {
    status = "failed";
  }

  jobIDs = validJobIDs; // Use validJobIDs instead of jobIDs for further processing

  const doneJobs = await getJobs(doneJobIDs, logger);
  if (isStopped()) {
    stop();
    return;
  }

  const data = doneJobs
    .map(x => x.returnvalue)
    .filter((doc): doc is Document => doc !== null);

  if (status === "failed" && crawlError) {
    const expiresAt = (await getCrawlExpiry(req.params.jobId)).toISOString();
    if (isStopped()) {
      stop();
      return;
    }

    await send(ws, {
      type: "catchup",
      data: {
        success: false,
        error: crawlError,
        status: "failed",
        total: 0,
        completed: 0,
        creditsUsed: 0,
        expiresAt,
        data: [],
      },
    });
    return finish(1000, { type: "done" });
  }

  const expiresAt = (await getCrawlExpiry(req.params.jobId)).toISOString();
  if (isStopped()) {
    stop();
    return;
  }

  await send(ws, {
    type: "catchup",
    data: {
      success: true,
      status,
      total: jobIDs.length,
      completed: doneJobIDs.length,
      creditsUsed: jobIDs.length,
      expiresAt,
      data,
    },
  });

  if (isStopped()) {
    stop();
    return;
  }

  if (status !== "scraping") {
    return finish(1000, { type: "done" });
  }

  scheduleLoop();
}

// Basically just middleware and error wrapping
export async function crawlStatusWSController(
  ws: CrawlStatusSocket,
  req: RequestWithAuth<CrawlStatusParams, undefined, undefined>,
) {
  let closed = ws.readyState > 1;
  const onClose = () => {
    closed = true;
  };
  ws.once("close", onClose);
  ws.once("error", onClose);

  try {
    if (closed || ws.readyState > 1) {
      return;
    }

    const auth = await service.modules.auth.authenticate(req, {
      kind: RateLimiterMode.CrawlStatus,
    });

    if (closed || ws.readyState > 1) {
      return;
    }

    if (!auth.ok) {
      return close(ws, 3000, {
        type: "error",
        error: auth.refusal.body.error,
      });
    }

    const orgParsed = callerOrgSchema.safeParse(auth.caller);
    req.caller = auth.caller;
    req.auth = {
      team_id: auth.caller.teamId,
      org_id: orgParsed.success ? orgParsed.data.orgId : null,
    };

    await crawlStatusWS(ws, req);
  } catch (error) {
    const id = uuidv7();
    let verbose = JSON.stringify(error);
    if (verbose === "{}") {
      if (error instanceof Error) {
        verbose = JSON.stringify({
          message: error.message,
          name: error.name,
          stack: error.stack,
        });
      }
    }

    logger.error(
      "Error occurred in WebSocket! (" +
        req.path +
        ") -- ID " +
        id +
        " -- " +
        verbose,
    );
    return close(ws, 1011, {
      type: "error",
      error: service.modules.messages.errorContact(id),
    });
  } finally {
    ws.off("close", onClose);
    ws.off("error", onClose);
  }
}
