import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

async function loadRedis(url: string) {
  vi.resetModules();
  vi.stubEnv("REDIS_EVICT_URL", url);
  vi.stubEnv("REDIS_CRAWL_STATE_URL", "");
  return await import("./redis.js");
}

async function listenWithoutAnswering(cleanups: Array<() => void>) {
  const sockets: Array<net.Socket> = [];
  const server = net.createServer(socket => sockets.push(socket));
  await new Promise<void>(resolve => {
    server.listen(0, "127.0.0.1", resolve);
  });
  cleanups.push(() => {
    sockets.forEach(socket => socket.destroy());
    server.close();
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected a TCP address");
  }
  return `redis://127.0.0.1:${address.port}`;
}

async function timeRejection(promise: Promise<unknown>): Promise<number> {
  const started = Date.now();
  await expect(promise).rejects.toThrow();
  return Date.now() - started;
}

describe("redisEvictConnection", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    cleanups.splice(0).forEach(cleanup => cleanup());
    vi.unstubAllEnvs();
  });

  it("fails fast when the store refuses connections", async () => {
    const { redisEvictConnection } = await loadRedis("redis://127.0.0.1:1");
    cleanups.push(() => redisEvictConnection.disconnect());

    expect(await timeRejection(redisEvictConnection.get("key"))).toBeLessThan(
      2000,
    );
  });

  it("gives up after the configured timeout when the store never answers", async () => {
    vi.stubEnv("REDIS_EVICT_COMMAND_TIMEOUT_MS", "200");
    const { redisEvictConnection } = await loadRedis(
      await listenWithoutAnswering(cleanups),
    );
    cleanups.push(() => redisEvictConnection.disconnect());

    expect(await timeRejection(redisEvictConnection.get("key"))).toBeLessThan(
      1000,
    );
  });

  it("defaults to a 2s command timeout", async () => {
    const { redisEvictConnection } = await loadRedis("redis://127.0.0.1:1");

    expect(redisEvictConnection.options.commandTimeout).toBe(2000);
  });
});

describe("redisEvictBulkConnection", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    cleanups.splice(0).forEach(cleanup => cleanup());
    vi.unstubAllEnvs();
  });

  it("does not give up on a slow command", async () => {
    const { redisEvictBulkConnection } = await loadRedis(
      await listenWithoutAnswering(cleanups),
    );
    cleanups.push(() => redisEvictBulkConnection.disconnect());

    const settled = await Promise.race([
      redisEvictBulkConnection.lpop("queue", 10).then(
        () => "settled",
        () => "settled",
      ),
      new Promise<string>(resolve => {
        setTimeout(() => resolve("pending"), 1000);
      }),
    ]);
    expect(settled).toBe("pending");
  });
});

describe("redisCrawlStateConnection", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses its own client when it shares the cache store", async () => {
    const { redisCrawlStateConnection, redisEvictConnection } = await loadRedis(
      "redis://127.0.0.1:1",
    );

    expect(redisCrawlStateConnection).not.toBe(redisEvictConnection);
    expect(redisCrawlStateConnection.options.commandTimeout).toBeUndefined();
  });
});
