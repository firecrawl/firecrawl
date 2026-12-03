import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

async function loadEvictConnection(url: string) {
  vi.resetModules();
  vi.stubEnv("REDIS_EVICT_URL", url);
  const { redisEvictConnection } = await import("./redis.js");
  return redisEvictConnection;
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
    const client = await loadEvictConnection("redis://127.0.0.1:1");
    cleanups.push(() => client.disconnect());

    expect(await timeRejection(client.get("key"))).toBeLessThan(2000);
  });

  it("fails fast when the store accepts connections but never answers", async () => {
    const sockets: Array<net.Socket> = [];
    const server = net.createServer(socket => sockets.push(socket));
    await new Promise<void>(resolve => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected a TCP address");
    }
    const { port } = address;
    cleanups.push(() => {
      sockets.forEach(socket => socket.destroy());
      server.close();
    });

    const client = await loadEvictConnection(`redis://127.0.0.1:${port}`);
    cleanups.push(() => client.disconnect());

    expect(await timeRejection(client.get("key"))).toBeLessThan(2000);
  });
});
