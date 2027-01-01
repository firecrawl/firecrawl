import {
  pushConcurrencyLimitActiveJob,
  removeConcurrencyLimitActiveJob,
} from "../../lib/concurrency-limit";
import { config } from "../../config";
import { isFdbTeam } from "./nuq-router";
import { externalSlotsFdb, nuqFdbHealthCheck, withFdbTimeout } from "./nuq-fdb";
import type { RequestContext } from "../../service/request-context";
import {
  ClientDisconnectedError,
  ConcurrencyQueueTimeoutError,
  TransportableError,
} from "../../lib/error";
import { logger as _logger } from "../../lib/logger";
import { nuqRedis, semaphoreKeys } from "./redis";
import { Gauge, Histogram, register } from "prom-client";

const activeSemaphores = new Gauge({
  name: "noq_semaphore_active",
  help: "Number of active semaphore holders",
});

const semaphoreAcquireDuration = new Histogram({
  name: "noq_semaphore_acquire_duration_seconds",
  help: "Semaphore acquire time",
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
});

const semaphoreHoldDuration = new Histogram({
  name: "noq_semaphore_hold_duration_seconds",
  help: "Semaphore hold time",
  buckets: [
    0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 10, 15, 20, 30, 60, 120, 300,
  ],
});

const { scripts, runScript, ensure } = nuqRedis;

const SEMAPHORE_TTL = 30 * 1000;
const FDB_OPTIONAL_SLOT_TIMEOUT_MS = 500;
type MirrorBackend = "pg" | "fdb";
type MirrorState = { backend?: MirrorBackend; touched: Set<MirrorBackend> };

function fdbForced(): boolean {
  return config.NUQ_BACKEND === "fdb";
}

async function optionalFdbSlot<T>(operation: () => Promise<T>): Promise<T> {
  if (fdbForced()) {
    return operation();
  }
  if (!(await nuqFdbHealthCheck(FDB_OPTIONAL_SLOT_TIMEOUT_MS))) {
    throw new Error("FDB health check failed before optional slot operation");
  }
  return await withFdbTimeout(operation(), FDB_OPTIONAL_SLOT_TIMEOUT_MS);
}

function parseAcquireResult(value: unknown): [number, number, number] {
  if (
    !Array.isArray(value) ||
    value.length < 3 ||
    typeof value[0] !== "number" ||
    typeof value[1] !== "number" ||
    typeof value[2] !== "number"
  ) {
    throw new Error("Unexpected semaphore acquire script result");
  }
  return [value[0], value[1], value[2]];
}

function parseNumberResult(value: unknown): number {
  if (typeof value !== "number") {
    throw new Error("Unexpected semaphore script number result");
  }
  return value;
}

async function acquire(
  teamId: string,
  holderId: string,
  limit: number,
): Promise<{ granted: boolean; count: number; removed: number }> {
  await ensure();

  const keys = semaphoreKeys(teamId);
  const [granted, count, removed] = await runScript(
    scripts.semaphore.acquire,
    [keys.leases],
    [holderId, limit, SEMAPHORE_TTL],
    parseAcquireResult,
  );

  return {
    granted: granted === 1,
    count,
    removed,
  };
}

async function acquireBlocking(
  teamId: string,
  holderId: string,
  limit: number,
  options: {
    base_delay_ms: number;
    max_delay_ms: number;
    timeout_ms: number;
    signal: AbortSignal;
  },
): Promise<{ limited: boolean; removed: number }> {
  await ensure();

  const deadline = Date.now() + options.timeout_ms;
  const keys = semaphoreKeys(teamId);

  let delay = options.base_delay_ms;
  let totalRemoved = 0;
  let failedOnce = false;

  const endTimer = semaphoreAcquireDuration.startTimer();

  while (!options.signal.aborted && deadline >= Date.now()) {
    const [granted, _count, _removed] = await runScript(
      scripts.semaphore.acquire,
      [keys.leases],
      [holderId, limit, SEMAPHORE_TTL],
      parseAcquireResult,
    );

    totalRemoved++;

    if (granted === 1) {
      endTimer();
      return { limited: failedOnce, removed: totalRemoved };
    }

    failedOnce = true;

    const jitter = Math.floor(
      Math.random() * Math.max(1, Math.floor(delay / 4)),
    );
    await new Promise<void>(r => {
      setTimeout(r, delay + jitter);
    });

    delay = Math.min(options.max_delay_ms, Math.floor(delay * 1.5));
  }

  // The client left the queue, so the queue did not time out.
  if (options.signal.reason instanceof ClientDisconnectedError) {
    throw options.signal.reason;
  }
  throw new ConcurrencyQueueTimeoutError();
}

async function heartbeat(teamId: string, holderId: string): Promise<boolean> {
  await ensure();

  const keys = semaphoreKeys(teamId);
  return (
    (await runScript(
      scripts.semaphore.heartbeat,
      [keys.leases],
      [holderId, SEMAPHORE_TTL],
      parseNumberResult,
    )) === 1
  );
}

async function release(teamId: string, holderId: string): Promise<void> {
  await ensure();

  const keys = semaphoreKeys(teamId);
  await runScript(
    scripts.semaphore.release,
    [keys.leases],
    [holderId],
    parseNumberResult,
  );
}

async function count(teamId: string): Promise<number> {
  await ensure();

  const keys = semaphoreKeys(teamId);
  const count = await nuqRedis.zcard(keys.leases);
  return count;
}

function startHeartbeat(
  teamId: string,
  holderId: string,
  limit: number,
  intervalMs: number,
  mirrorState: MirrorState,
  ctx: RequestContext,
) {
  let stopped = false;
  let wake: (() => void) | null = null;

  const sleep = (ms: number) =>
    new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        wake = null;
        resolve();
      }, ms);
      wake = () => {
        clearTimeout(timer);
        wake = null;
        resolve();
      };
    });

  const promise = (async (): Promise<never> => {
    try {
      while (!stopped) {
        await mirrorSlotAcquire(teamId, holderId, mirrorState, ctx).catch(
          () => {
            _logger.warn("Failed to update concurrency limit active job", {
              teamId,
              jobId: holderId,
            });
          },
        );
        if (stopped) {
          break;
        }

        const ok = await heartbeat(teamId, holderId);
        if (!ok) {
          // The lease lapsed, which happens when this process stalls for
          // longer than the TTL. The work is still running, so take the slot
          // back if the team has room instead of failing it.
          const { granted } = await acquire(teamId, holderId, limit);
          if (!granted) {
            throw new TransportableError("SCRAPE_TIMEOUT", "heartbeat_failed");
          }
          _logger.warn("Semaphore lease lapsed and was re-acquired", {
            teamId,
            jobId: holderId,
          });
        }
        if (stopped) {
          break;
        }
        await sleep(intervalMs);
      }
    } catch (error: unknown) {
      if (!stopped) {
        _logger.error("Error in semaphore heartbeat loop", { error });
      }
    }

    throw new Error("heartbeat loop stopped unexpectedly");
  })();

  return {
    promise,
    async stop() {
      stopped = true;
      wake?.();
      await promise.catch(() => {});
    },
  };
}

// Sync scrapes occupy queue capacity so async jobs see the team's real load.
// PG-backed teams mirror into the Redis ZSET; FDB-backed teams consume an
// external slot on the FDB ledger.
async function resolveMirrorBackend(
  teamId: string,
  ctx: RequestContext,
): Promise<MirrorBackend> {
  if (!(await isFdbTeam(teamId, ctx))) {
    return "pg";
  }
  if (fdbForced()) {
    return "fdb";
  }
  return (await nuqFdbHealthCheck(FDB_OPTIONAL_SLOT_TIMEOUT_MS)) ? "fdb" : "pg";
}

async function releaseMirrorBackend(
  teamId: string,
  holderId: string,
  backend: MirrorBackend,
): Promise<void> {
  if (backend === "fdb") {
    await optionalFdbSlot(() => externalSlotsFdb.release(teamId, holderId));
  } else {
    await removeConcurrencyLimitActiveJob(teamId, holderId);
  }
}

async function mirrorSlotAcquire(
  teamId: string,
  holderId: string,
  state: MirrorState,
  ctx: RequestContext,
): Promise<void> {
  const backend = await resolveMirrorBackend(teamId, ctx);
  if (backend === "fdb") {
    await optionalFdbSlot(() =>
      externalSlotsFdb.acquire(teamId, holderId, 60 * 1000),
    );
  } else {
    await pushConcurrencyLimitActiveJob(teamId, holderId, 60 * 1000);
  }
  const previous = state.backend;
  state.backend = backend;
  state.touched.add(backend);
  if (previous && previous !== backend) {
    await releaseMirrorBackend(teamId, holderId, previous);
    state.touched.delete(previous);
  }
}

async function mirrorSlotRelease(
  teamId: string,
  holderId: string,
  state: MirrorState,
): Promise<void> {
  const backends = Array.from(state.touched);
  const results = await Promise.allSettled(
    backends.map(backend => releaseMirrorBackend(teamId, holderId, backend)),
  );
  const failed = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (failed) {
    throw failed.reason;
  }
  state.backend = undefined;
  state.touched.clear();
}

async function withSemaphore<T>(
  teamId: string,
  holderId: string,
  limit: number | null,
  signal: AbortSignal,
  timeoutMs: number,
  func: (limited: boolean) => Promise<T>,
  ctx: RequestContext,
): Promise<T> {
  if (limit === null) {
    _logger.debug(`Bypassing concurrency limit for ${teamId}`, {
      teamId,
      jobId: holderId,
    });
    return await func(false);
  }

  const { limited } = await acquireBlocking(teamId, holderId, limit, {
    base_delay_ms: 25,
    max_delay_ms: 250,
    timeout_ms: timeoutMs,
    signal,
  });

  const endTimer = semaphoreHoldDuration.startTimer();
  const mirrorState: MirrorState = { touched: new Set() };
  let hb: ReturnType<typeof startHeartbeat> | null = null;

  activeSemaphores.inc();
  try {
    await mirrorSlotAcquire(teamId, holderId, mirrorState, ctx);
    hb = startHeartbeat(
      teamId,
      holderId,
      limit,
      SEMAPHORE_TTL / 2,
      mirrorState,
      ctx,
    );

    const result = await Promise.race([func(limited), hb.promise]);
    return result;
  } finally {
    await hb?.stop();

    await mirrorSlotRelease(teamId, holderId, mirrorState).catch(() => {
      _logger.warn("Failed to remove concurrency limit active job", {
        teamId,
        jobId: holderId,
      });
    });

    activeSemaphores.dec();
    endTimer();

    await release(teamId, holderId).catch(() => {});
  }
}

const getMetrics = async () => {
  return register.metrics();
};

export const teamConcurrencySemaphore = {
  acquire,
  release,
  withSemaphore,
  count,
  getMetrics,
};
