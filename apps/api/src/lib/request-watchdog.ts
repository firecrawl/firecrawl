import { EventEmitter } from "node:events";
import { Worker } from "node:worker_threads";
import type { NextFunction, Request, Response } from "express";
import { validate as isUuid } from "uuid";
import { getMatchedRoutePattern } from "./http-metrics";
import { logger } from "./logger";
import { runTracked } from "./request-steps";
import type { TrackedRequest } from "./request-steps";

const DEFAULTS = {
  tickMs: 500,
  stallMs: 3000,
  memoryBytes: 4_000_000_000,
  /** Growth since the last memory report that is worth another one. */
  memoryStepBytes: 500_000_000,
  minIntervalMs: 60_000,
  /** How long work left running after its response is still listed. */
  abandonedMs: 600_000,
  logFd: 1,
};

/** What the worker knows about a request; `done` removes it. */
interface RequestState {
  key: number;
  done: boolean;
  id: string | undefined;
  endpoint: string;
  step: string;
  startedAt: number;
  stepAt: number;
  changedAt: number;
  respondedAt: number | undefined;
}

// Writes to the descriptor itself: `console` and `process.stdout` in a worker
// go through the main thread, which is the one that may be stuck. Lines stay
// under 4096 bytes so that a pipe never interleaves them with other output.
const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const { writeSync } = require("node:fs");
const { beat, options } = workerData;
const REQUESTS_PER_LINE = 14;
const requests = new Map();
const sleeper = new Int32Array(new SharedArrayBuffer(4));

parentPort.on("message", state => {
  if (state.done) requests.delete(state.key);
  else requests.set(state.key, state);
});

function writeLine(entry) {
  const line = Buffer.from(JSON.stringify(entry) + "\\n");
  let offset = 0;
  for (let attempt = 0; offset < line.length && attempt < 50; attempt++) {
    try {
      offset += writeSync(options.logFd, line, offset);
    } catch (error) {
      if (error.code !== "EAGAIN") return;
      Atomics.wait(sleeper, 0, 0, 10);
    }
  }
}

function report(reason, stalledMs, rss) {
  const now = Date.now();
  const inFlight = [...requests.values()]
    .sort((a, b) => b.changedAt - a.changedAt)
    .map(r => ({
      id: r.id,
      endpoint: r.endpoint.slice(0, 60),
      step: r.step.slice(0, 60),
      stepMs: now - r.stepAt,
      ageMs: now - r.startedAt,
      responded: r.respondedAt === undefined ? undefined : true,
    }));
  const parts = Math.max(1, Math.ceil(inFlight.length / REQUESTS_PER_LINE));
  for (let part = 1; part <= parts; part++) {
    writeLine({
      level: "warn",
      message: "Requests in flight: " + reason,
      module: "request-watchdog",
      reason,
      stalledMs: Math.round(stalledMs),
      rssMb: Math.round(rss / 1e6),
      inFlight: inFlight.length,
      part,
      parts,
      requests: inFlight.slice((part - 1) * REQUESTS_PER_LINE, part * REQUESTS_PER_LINE),
    });
  }
}

let lastBeat = Atomics.load(beat, 0);
let lastTick = performance.now();
let stalledMs = 0;
let reportedAt = -Infinity;
let nextMemoryBytes = options.memoryBytes;

setInterval(() => {
  const now = performance.now();
  // Capped, so a pause of the whole process does not count as a stall.
  const elapsed = Math.min(now - lastTick, options.tickMs * 2);
  lastTick = now;
  const currentBeat = Atomics.load(beat, 0);
  stalledMs = currentBeat === lastBeat ? stalledMs + elapsed : 0;
  lastBeat = currentBeat;

  for (const [key, r] of requests) {
    if (r.respondedAt !== undefined && Date.now() - r.changedAt > options.abandonedMs) {
      requests.delete(key);
    }
  }

  const rss = process.memoryUsage.rss();
  if (rss < options.memoryBytes) nextMemoryBytes = options.memoryBytes;
  const reason =
    stalledMs > options.stallMs ? "main thread stalled"
    : rss >= nextMemoryBytes ? "high memory"
    : undefined;
  if (!reason || now - reportedAt < options.minIntervalMs) return;
  reportedAt = now;
  if (rss >= options.memoryBytes) nextMemoryBytes = rss + options.memoryStepBytes;
  report(reason, stalledMs, rss);
}, options.tickMs);
`;

let watchdog: Worker | undefined;
let nextKey = 0;

/**
 * Starts a thread that logs every request in flight when the main thread stops
 * responding or the process uses a lot of memory. If the thread fails, the API
 * carries on without it.
 */
export function startRequestWatchdog(
  overrides: Partial<typeof DEFAULTS> = {},
): () => Promise<void> {
  if (watchdog) {
    return () => Promise.resolve();
  }
  const options = { ...DEFAULTS, ...overrides };
  try {
    const beat = new Int32Array(new SharedArrayBuffer(4));
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      name: "request-watchdog",
      workerData: { beat, options },
      resourceLimits: { maxOldGenerationSizeMb: 64 },
    });
    const heartbeat = setInterval(() => {
      Atomics.add(beat, 0, 1);
    }, options.tickMs);
    const stop = () => {
      clearInterval(heartbeat);
      if (watchdog === worker) {
        watchdog = undefined;
      }
    };
    worker.on("error", (error: unknown) => {
      stop();
      logger.warn("Request watchdog stopped", { error });
    });
    worker.on("exit", stop);
    heartbeat.unref();
    worker.unref();
    watchdog = worker;
    return async () => {
      stop();
      await worker.terminate();
    };
  } catch (error: unknown) {
    logger.warn("Request watchdog did not start", { error });
    return () => Promise.resolve();
  }
}

// The route pattern, never the path, which can hold request content.
function endpointOf(req: Request): string {
  const route = getMatchedRoutePattern(req);
  if (route === undefined) {
    return req.method;
  }
  const version = req.requestTiming?.version;
  return version === undefined || route.startsWith(`/${version}/`)
    ? `${req.method} ${route}`
    : `${req.method} /${version}${route}`;
}

function jobIdParam(req: Request): string | undefined {
  const jobId: unknown = req.params?.jobId;
  return typeof jobId === "string" && isUuid(jobId) ? jobId : undefined;
}

/** Reports a request to the watchdog until it closes and its steps have ended. */
export function trackRequest(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!watchdog) {
    next();
    return;
  }
  const key = nextKey++;
  const startedAt = Date.now();
  let respondedAt: number | undefined;

  const request: TrackedRequest = {
    steps: [],
    onChange: () => {
      const step = request.steps.at(-1);
      const now = Date.now();
      try {
        const state: RequestState = {
          key,
          done: respondedAt !== undefined && step === undefined,
          id: req.requestId ?? jobIdParam(req) ?? request.id,
          endpoint: endpointOf(req),
          step: step?.name ?? "handler",
          startedAt,
          stepAt: step?.startedAt ?? now,
          changedAt: now,
          respondedAt,
        };
        watchdog?.postMessage(state);
      } catch {
        // Following a request must never fail it.
      }
    },
  };

  // A WebSocket request gets a placeholder response that never closes.
  const connection =
    "ws" in req && req.ws instanceof EventEmitter ? req.ws : res;
  connection.once("close", () => {
    respondedAt = Date.now();
    request.onChange();
  });
  request.onChange();
  runTracked(request, next);
}
