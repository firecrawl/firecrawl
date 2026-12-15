const MOST_RECENT_SUCCESS_KEY_PREFIX = "most-recent-success:";
const MOST_RECENT_SUCCESS_TTL_SECONDS = 60 * 60 * 24;
const DEFAULT_MOST_RECENT_SUCCESS_THROTTLE_MS = 10_000;
const DEFAULT_MOST_RECENT_SUCCESS_MAX_ENTRIES = 10_000;

export interface MostRecentSuccessStore {
  set(
    key: string,
    value: string,
    expiryMode: "EX",
    ttlSeconds: number,
  ): Promise<string | null>;
}

interface MostRecentSuccessThrottleOptions {
  intervalMs?: number;
  maxEntries?: number;
  now?: () => number;
}

interface MostRecentSuccessThrottle {
  record(teamId: string, store: MostRecentSuccessStore): Promise<boolean>;
}

export function createMostRecentSuccessThrottle(
  options: MostRecentSuccessThrottleOptions = {},
): MostRecentSuccessThrottle {
  const intervalMs =
    options.intervalMs ?? DEFAULT_MOST_RECENT_SUCCESS_THROTTLE_MS;
  const maxEntries =
    options.maxEntries ?? DEFAULT_MOST_RECENT_SUCCESS_MAX_ENTRIES;
  const now = options.now ?? Date.now;

  if (!Number.isFinite(intervalMs) || intervalMs < 0) {
    throw new RangeError("intervalMs must be a non-negative finite number");
  }
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new RangeError("maxEntries must be a positive integer");
  }

  const lastWrittenAt = new Map<string, number>();
  const inFlight = new Set<string>();

  const setLastWrittenAt = (teamId: string, timestamp: number) => {
    lastWrittenAt.delete(teamId);
    lastWrittenAt.set(teamId, timestamp);
    if (lastWrittenAt.size > maxEntries) {
      const oldest = lastWrittenAt.keys().next();
      if (!oldest.done) {
        lastWrittenAt.delete(oldest.value);
      }
    }
  };

  return {
    async record(teamId, store) {
      const startedAt = now();

      if (intervalMs === 0) {
        await store.set(
          MOST_RECENT_SUCCESS_KEY_PREFIX + teamId,
          new Date(startedAt).toISOString(),
          "EX",
          MOST_RECENT_SUCCESS_TTL_SECONDS,
        );
        return true;
      }

      if (inFlight.has(teamId)) {
        return false;
      }

      const previous = lastWrittenAt.get(teamId);
      if (
        previous !== undefined &&
        startedAt >= previous &&
        startedAt - previous < intervalMs
      ) {
        return false;
      }

      inFlight.add(teamId);
      try {
        await store.set(
          MOST_RECENT_SUCCESS_KEY_PREFIX + teamId,
          new Date(startedAt).toISOString(),
          "EX",
          MOST_RECENT_SUCCESS_TTL_SECONDS,
        );
        setLastWrittenAt(teamId, startedAt);
        return true;
      } finally {
        inFlight.delete(teamId);
      }
    },
  };
}
