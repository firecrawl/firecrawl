import IORedis from "ioredis";
import type { RedisOptions } from "ioredis";
import { config } from "../config";
import { logger } from "../lib/logger";

function createRedisClient(
  url: string | undefined,
  overrides: RedisOptions = {},
): IORedis {
  const options: RedisOptions = {
    lazyConnect: true,
    enableAutoPipelining: true,
    ...overrides,
  };
  return url ? new IORedis(url, options) : new IORedis(options);
}

export const redisRateLimitClient = createRedisClient(
  config.REDIS_RATE_LIMIT_URL,
);

// Listen to 'error' events to the Redis connection
redisRateLimitClient.on("error", error => {
  try {
    if (error.message === "ECONNRESET") {
      logger.error("Connection to Redis Session Rate Limit Store timed out.");
    } else if (error.message === "ECONNREFUSED") {
      logger.error("Connection to Redis Session Rate Limit Store refused!");
    } else {
      logger.error(error);
    }
  } catch {
    // Ignore logging failures in Redis lifecycle listeners.
  }
});

// Listen to 'reconnecting' event to Redis
redisRateLimitClient.on("reconnecting", () => {
  try {
    if (redisRateLimitClient.status === "reconnecting") {
      logger.info("Reconnecting to Redis Session Rate Limit Store...");
    } else {
      logger.error("Error reconnecting to Redis Session Rate Limit Store.");
    }
  } catch {
    // Ignore logging failures in Redis lifecycle listeners.
  }
});

// Listen to the 'connect' event to Redis
redisRateLimitClient.on("connect", (err?: unknown) => {
  try {
    if (!err) {
      logger.info("Connected to Redis Session Rate Limit Store!");
    }
  } catch {
    // Ignore logging failures in Redis lifecycle listeners.
  }
});

/**
 * Set a value in Redis with an optional expiration time.
 * @param {string} key The key under which to store the value.
 * @param {string} value The value to store.
 * @param {number} [expire] Optional expiration time in seconds.
 */
const setValue = async (
  key: string,
  value: string,
  expire?: number,
  nx = false,
) => {
  if (expire && nx) {
    await redisRateLimitClient.set(key, value, "EX", expire, "NX");
  } else if (expire) {
    await redisRateLimitClient.set(key, value, "EX", expire);
  } else if (nx) {
    await redisRateLimitClient.set(key, value, "NX");
  } else {
    await redisRateLimitClient.set(key, value);
  }
};

/**
 * Get a value from Redis.
 * @param {string} key The key of the value to retrieve.
 * @returns {Promise<string|null>} The value, if found, otherwise null.
 */
const getValue = async (key: string): Promise<string | null> => {
  const value = await redisRateLimitClient.get(key);
  return value;
};

/**
 * Delete a key from Redis.
 * @param {string} key The key to delete.
 */
const deleteKey = async (key: string) => {
  await redisRateLimitClient.del(key);
};

export { setValue, getValue, deleteKey };

const redisEvictURL = config.REDIS_EVICT_URL ?? config.REDIS_RATE_LIMIT_URL;

// Backstop for a store that accepts connections but stops answering.
const REDIS_EVICT_COMMAND_TIMEOUT_MS = 5000;

/**
 * Cache store client. Commands fail at once while the store is unreachable
 * and are never retried, so callers must treat an error as a miss. Service
 * processes connect it at startup with connectCacheStore.
 */
export const redisEvictConnection = createRedisClient(redisEvictURL, {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 0,
  commandTimeout: REDIS_EVICT_COMMAND_TIMEOUT_MS,
});

// Reconnects back off from 100ms to 1s apart, with up to 100ms of jitter. A
// queued bulk command fails after 65 failed reconnects, about 55-60s, so it
// outlasts a store restart.
const REDIS_EVICT_BULK_MAX_RETRIES = 64;
const REDIS_EVICT_BULK_MAX_RECONNECT_DELAY_MS = 1000;
const REDIS_EVICT_BULK_CONNECT_TIMEOUT_MS = 2000;

/**
 * Same store for writes and list pops that should wait out a reconnect rather
 * than fail. It has no command timeout: a pop the client gives up on is still
 * applied by the server, and its items are lost.
 */
export const redisEvictBulkConnection = createRedisClient(redisEvictURL, {
  maxRetriesPerRequest: REDIS_EVICT_BULK_MAX_RETRIES,
  retryStrategy: times =>
    Math.max(
      100,
      Math.min(times * 100, REDIS_EVICT_BULK_MAX_RECONNECT_DELAY_MS) -
        Math.random() * 100,
    ),
  connectTimeout: REDIS_EVICT_BULK_CONNECT_TIMEOUT_MS,
});

/** Starts connecting the cache store client; reconnects stay automatic. */
export function connectCacheStore(): void {
  if (redisEvictConnection.status === "wait") {
    redisEvictConnection.connect().catch(() => {});
  }
}

const evictReadFailureLastWarn = new Map<string, number>();
const evictConnectionErrorLastWarn = new Map<IORedis, number>();

for (const client of [redisEvictConnection, redisEvictBulkConnection]) {
  client.on("error", error => {
    const now = Date.now();
    if (now - (evictConnectionErrorLastWarn.get(client) ?? 0) < 60_000) {
      return;
    }
    evictConnectionErrorLastWarn.set(client, now);
    try {
      logger.warn("Cache store connection error", {
        module: "redis-evict",
        error,
      });
    } catch {
      // Ignore logging failures in Redis lifecycle listeners.
    }
  });
}

/** Logs a failed cache store read at most once a minute per operation. */
export function warnEvictReadFailure(operation: string, error: unknown): void {
  const now = Date.now();
  if (now - (evictReadFailureLastWarn.get(operation) ?? 0) < 60_000) {
    return;
  }
  evictReadFailureLastWarn.set(operation, now);
  logger.warn("Cache store read failed, treating it as a miss", {
    module: "redis-evict",
    operation,
    error,
  });
}

const evictWriteFailureLastWarn = new Map<string, number>();

/** Logs a failed cache store write at most once a minute per operation. */
export function warnEvictWriteFailure(operation: string, error: unknown): void {
  const now = Date.now();
  if (now - (evictWriteFailureLastWarn.get(operation) ?? 0) < 60_000) {
    return;
  }
  evictWriteFailureLastWarn.set(operation, now);
  logger.warn("Cache store write failed", {
    module: "redis-evict",
    operation,
    error,
  });
}

const redisCrawlStateURL = config.REDIS_CRAWL_STATE_URL || redisEvictURL;

/** Store for crawl and batch scrape state. It must not evict live keys. */
export const redisCrawlStateConnection = createRedisClient(redisCrawlStateURL);

/**
 * Previous crawl state store, read while REDIS_CRAWL_STATE_URL moves to a new
 * store so crawls already running on the old one keep their state.
 */
export const redisCrawlStateFallbackConnection: IORedis | null =
  config.REDIS_CRAWL_STATE_FALLBACK_URL &&
  config.REDIS_CRAWL_STATE_FALLBACK_URL !== redisCrawlStateURL
    ? createRedisClient(config.REDIS_CRAWL_STATE_FALLBACK_URL)
    : null;
