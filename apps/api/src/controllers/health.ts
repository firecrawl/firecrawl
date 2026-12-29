import type { Request, Response } from "express";
import { logger } from "../lib/logger";
import { redisRateLimitClient } from "../services/redis";
import { getRedisConnection } from "../services/queue-service";

/**
 * How long a readiness probe waits for one dependency before calling it down.
 * Probes run every few seconds, so a dependency that is not answering must not
 * hold the probe open.
 */
export const READINESS_CHECK_TIMEOUT_MS = 1000;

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

async function checkDependency(
  name: string,
  client: () => PingableClient,
  timeoutMs: number,
): Promise<DependencyCheck> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const ping = client().ping();
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`no answer within ${timeoutMs}ms`)),
        timeoutMs,
      );
      timer.unref?.();
    });
    await Promise.race([ping, timeout]);
    return { ok: true };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn("Readiness check failed", {
      dependency: name,
      error: message,
    });
    return { ok: false, error: message };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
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
    checkDependency(
      "queueRedis",
      getRedisConnection,
      READINESS_CHECK_TIMEOUT_MS,
    ),
    checkDependency(
      "rateLimitRedis",
      () => redisRateLimitClient,
      READINESS_CHECK_TIMEOUT_MS,
    ),
  ]);

  const checks: ReadinessChecks = { queueRedis, rateLimitRedis };
  const ready = checks.queueRedis.ok && checks.rateLimitRedis.ok;
  res.status(ready ? 200 : 503).json({
    status: ready ? "ok" : "unready",
    checks,
  });
}
