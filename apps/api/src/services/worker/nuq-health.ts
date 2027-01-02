import { logger } from "../../lib/logger";

const CHECK_TIMEOUT_MS = 1000;
const MAX_UNREACHABLE_MS = 5 * 60 * 1000;

/**
 * Health probe for queue workers. The queue database is shared, so a slow spell
 * fails every worker's check at once and restarting them cannot end it. Only
 * report unhealthy after five minutes without a successful check.
 */
export function createQueueHealthProbe(
  workerName: string,
  check: () => Promise<boolean>,
): () => Promise<boolean> {
  let lastHealthyAt = Date.now();
  let pending: Promise<void> | undefined;

  async function runCheck(): Promise<void> {
    try {
      if (!(await check())) {
        throw new Error("Queue health check returned no result");
      }
      lastHealthyAt = Date.now();
    } catch (error: unknown) {
      logger.warn("NuQ worker health check failed", {
        module: workerName,
        error,
      });
    } finally {
      pending = undefined;
    }
  }

  return async () => {
    // Reuse a check that is still waiting, so probes don't pile up queries.
    pending ??= runCheck();

    let timer: NodeJS.Timeout | undefined;
    const timedOut = await Promise.race([
      pending.then(() => false),
      new Promise<boolean>(resolve => {
        timer = setTimeout(() => resolve(true), CHECK_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(timer);

    const unreachableMs = Date.now() - lastHealthyAt;
    if (timedOut) {
      logger.warn("NuQ worker health check is slow", {
        module: workerName,
        unreachableMs,
      });
    }

    return unreachableMs < MAX_UNREACHABLE_MS;
  };
}
