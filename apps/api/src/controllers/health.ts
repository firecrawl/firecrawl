import type { Request, Response } from "express";
import IORedis from "ioredis";
import { config } from "../config";
import { logger } from "../lib/logger";

/**
 * How long a readiness probe waits for one dependency before calling it down.
 * Probes run every few seconds, so a dependency that is not answering must not
 * hold the probe open.
 */
export const READINESS_CHECK_TIMEOUT_MS = 1000;

/** What a failed check reports publicly, whatever the client said. */
export const PUBLIC_FAILURE_REASON = "Redis ping failed";

export type DependencyCheck = {
  ok: boolean;
  error?: string;
};

/** The dependencies a request needs before this instance can serve traffic. */
export type ReadinessChecks = {
  queueRedis: DependencyCheck;
  rateLimitRedis: DependencyCheck;
};

type PingableClient = { ping: () => Promise<string> };

/** A dependency that did not answer inside the budget. */
class ReadinessTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`no answer within ${timeoutMs}ms`);
    this.name = "ReadinessTimeoutError";
  }
}

/**
 * Probes get their own connections, deliberately.
 *
 * The clients the request path uses queue commands while they are disconnected
 * and retry them afterwards. A probe riding those clients would pile up pings
 * during an outage and replay them on recovery, which is load in exactly the
 * wrong moment. These connections refuse to queue (a command on a disconnected
 * client fails immediately), retry a command once, and give up connecting
 * after the probe budget; reconnection itself keeps running in the background,
 * so the next probe after Redis comes back succeeds.
 */
function probeClient(url: string | undefined): IORedis {
  const client = new IORedis(url ?? "", {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: READINESS_CHECK_TIMEOUT_MS,
  });
  // ioredis emits "error" on connection failures; without a listener that
  // would be an unhandled event and would take the process down.
  client.on("error", () => {});
  return client;
}

const probeClients: Partial<Record<keyof ReadinessChecks, IORedis>> = {};

function clientFor(name: keyof ReadinessChecks): PingableClient {
  probeClients[name] ??= probeClient(
    name === "queueRedis" ? config.REDIS_URL : config.REDIS_RATE_LIMIT_URL,
  );
  return probeClients[name];
}

/** One in-flight check per dependency, shared by concurrent probes. */
const inFlight: Partial<
  Record<keyof ReadinessChecks, Promise<DependencyCheck>>
> = {};

async function runCheck(
  name: keyof ReadinessChecks,
  timeoutMs: number,
): Promise<DependencyCheck> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const ping = clientFor(name).ping();
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new ReadinessTimeoutError(timeoutMs)),
        timeoutMs,
      );
      timer.unref?.();
    });
    await Promise.race([ping, timeout]);
    return { ok: true };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn("Readiness check failed", { dependency: name, error: message });
    // The endpoint is unauthenticated, and a client error can name internal
    // hosts and ports, so only our own timeout message is repeated publicly.
    return {
      ok: false,
      error:
        error instanceof ReadinessTimeoutError
          ? message
          : PUBLIC_FAILURE_REASON,
    };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function checkDependency(
  name: keyof ReadinessChecks,
  timeoutMs: number,
): Promise<DependencyCheck> {
  const pending = inFlight[name];
  if (pending !== undefined) {
    return pending;
  }
  const check = runCheck(name, timeoutMs).finally(() => {
    delete inFlight[name];
  });
  inFlight[name] = check;
  return check;
}

/**
 * Liveness answers whether this process is running, and nothing else.
 *
 * It deliberately checks no dependency: restarting the process does not fix an
 * unreachable Redis, and a restart loop turns a dependency outage into a wider
 * one. Dependency state belongs in the readiness probe.
 */
export async function livenessController(_req: Request, res: Response) {
  res.status(200).json({ status: "ok" });
}

/**
 * Readiness answers whether this instance can serve a request right now: both
 * Redis connections (queue state and rate limiting) have to answer a ping.
 * Anything else gets 503 with the failing dependency named, so a load balancer
 * or Kubernetes takes the instance out of rotation instead of sending it work
 * it cannot finish.
 */
export async function readinessController(_req: Request, res: Response) {
  const [queueRedis, rateLimitRedis] = await Promise.all([
    checkDependency("queueRedis", READINESS_CHECK_TIMEOUT_MS),
    checkDependency("rateLimitRedis", READINESS_CHECK_TIMEOUT_MS),
  ]);

  const checks: ReadinessChecks = { queueRedis, rateLimitRedis };
  const ready = checks.queueRedis.ok && checks.rateLimitRedis.ok;
  res.status(ready ? 200 : 503).json({
    status: ready ? "ok" : "unready",
    checks,
  });
}
