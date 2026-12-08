import { once } from "node:events";
import net from "node:net";
import type { Redis } from "ioredis";
import { afterEach, describe, expect, it, vi } from "vitest";

async function loadRedis(url: string) {
  vi.resetModules();
  vi.stubEnv("REDIS_EVICT_URL", url);
  vi.stubEnv("REDIS_CRAWL_STATE_URL", "");
  return await import("./redis.js");
}

// A TCP server that answers the client's ready check like Redis, and then
// either never answers (hang) or drops the connection (drop).
async function listen(
  cleanups: Array<() => void>,
  mode: "silent" | "hang" | "drop",
) {
  const sockets: Array<net.Socket> = [];
  const server = net.createServer(socket => {
    sockets.push(socket);
    socket.on("data", data => {
      if (mode === "silent") {
        return;
      }
      if (data.toString().toLowerCase().includes("info")) {
        socket.write("$0\r\n\r\n");
      } else if (mode === "drop") {
        socket.destroy();
      }
    });
  });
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

async function waitUntilReady(client: Redis): Promise<void> {
  if (client.status === "ready") {
    return;
  }
  if (client.status === "wait") {
    await client.connect();
    return;
  }
  await once(client, "ready");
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

  it("fails fast instead of queueing or retrying", async () => {
    const { redisEvictConnection } = await loadRedis("redis://127.0.0.1:1");

    expect(redisEvictConnection.options.enableOfflineQueue).toBe(false);
    expect(redisEvictConnection.options.maxRetriesPerRequest).toBe(0);
    expect(redisEvictConnection.options.commandTimeout).toBe(5000);
  });

  it("rejects at once when the store refuses connections", async () => {
    const { redisEvictConnection } = await loadRedis("redis://127.0.0.1:1");
    cleanups.push(() => redisEvictConnection.disconnect());

    expect(await timeRejection(redisEvictConnection.get("key"))).toBeLessThan(
      500,
    );
    expect(await timeRejection(redisEvictConnection.get("key"))).toBeLessThan(
      500,
    );
  });

  it("rejects at once while the connection is not ready", async () => {
    const { redisEvictConnection } = await loadRedis(
      await listen(cleanups, "silent"),
    );
    cleanups.push(() => redisEvictConnection.disconnect());

    expect(await timeRejection(redisEvictConnection.get("key"))).toBeLessThan(
      500,
    );
  });

  it("rejects an in-flight command when the connection drops", async () => {
    const { redisEvictConnection } = await loadRedis(
      await listen(cleanups, "drop"),
    );
    cleanups.push(() => redisEvictConnection.disconnect());
    await waitUntilReady(redisEvictConnection);

    expect(await timeRejection(redisEvictConnection.get("key"))).toBeLessThan(
      1000,
    );
  });

  it("gives up after 5s when a connected store stops answering", async () => {
    const { redisEvictConnection } = await loadRedis(
      await listen(cleanups, "hang"),
    );
    cleanups.push(() => redisEvictConnection.disconnect());
    await waitUntilReady(redisEvictConnection);

    const elapsed = await timeRejection(redisEvictConnection.get("key"));
    expect(elapsed).toBeGreaterThanOrEqual(4500);
    expect(elapsed).toBeLessThan(7000);
  }, 15_000);
});

describe("redisEvictBulkConnection", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    cleanups.splice(0).forEach(cleanup => cleanup());
    vi.unstubAllEnvs();
  });

  it("waits for a slow command instead of giving up", async () => {
    const { redisEvictBulkConnection } = await loadRedis(
      await listen(cleanups, "hang"),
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

  it("queues a command while the store restarts and runs it once back", async () => {
    const probe = net.createServer();
    await new Promise<void>(resolve => {
      probe.listen(0, "127.0.0.1", resolve);
    });
    const address = probe.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected a TCP address");
    }
    await new Promise<void>(resolve => {
      probe.close(() => resolve());
    });

    const { redisEvictBulkConnection } = await loadRedis(
      `redis://127.0.0.1:${address.port}`,
    );
    cleanups.push(() => redisEvictBulkConnection.disconnect());
    const pop = redisEvictBulkConnection.lpop("queue", 10);

    const sockets: Array<net.Socket> = [];
    const server = net.createServer(socket => {
      sockets.push(socket);
      socket.on("data", data => {
        socket.write(
          data.toString().toLowerCase().includes("info")
            ? "$0\r\n\r\n"
            : "*-1\r\n",
        );
      });
    });
    cleanups.push(() => {
      sockets.forEach(socket => socket.destroy());
      server.close();
    });
    await new Promise<void>(resolve => {
      setTimeout(resolve, 2000);
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(address.port, "127.0.0.1", resolve);
    });

    await expect(pop).resolves.toBeNull();
  }, 15_000);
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
    expect(redisCrawlStateConnection.options.enableOfflineQueue).toBe(true);
  });
});
