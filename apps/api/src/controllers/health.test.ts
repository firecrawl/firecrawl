import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";

const QUEUE_URL = "redis://queue.internal:6379";

/** Holds a value back until the test releases it, so calls can be made to overlap. */
function deferred() {
  let release!: () => void;
  const promise = new Promise<string>(resolve => {
    release = () => resolve("PONG");
  });
  return { promise, release };
}

const mockConfig = vi.hoisted(() => ({
  REDIS_URL: "redis://queue.internal:6379",
  REDIS_RATE_LIMIT_URL: "redis://ratelimit.internal:6379",
}));
vi.mock("../config", () => ({ config: mockConfig }));

const pings = vi.hoisted(() => ({
  queue: vi.fn<() => Promise<string>>(),
  rateLimit: vi.fn<() => Promise<string>>(),
}));

vi.mock("ioredis", () => ({
  default: class FakeRedis {
    readonly on = vi.fn();
    constructor(public readonly url: string) {}
    ping() {
      return this.url === QUEUE_URL ? pings.queue() : pings.rateLimit();
    }
  },
}));

const logStub = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("../lib/logger", () => ({
  logger: { warn: logStub.warn, info: vi.fn(), error: vi.fn() },
}));

type HealthModule = {
  livenessController: RequestHandler;
  readinessController: RequestHandler;
  PUBLIC_FAILURE_REASON: string;
  READINESS_CHECK_TIMEOUT_MS: number;
};

async function loadHealth(): Promise<HealthModule> {
  // The probe clients and the in-flight map live in module state, so each test
  // gets a fresh module graph.
  vi.resetModules();
  const health: HealthModule = await import("./health.js");
  return health;
}

function app(health: HealthModule) {
  const instance = express();
  instance.get("/health/liveness", health.livenessController);
  instance.get("/health/readiness", health.readinessController);
  return instance;
}

beforeEach(() => {
  pings.queue.mockReset();
  pings.rateLimit.mockReset();
  logStub.warn.mockClear();
  pings.queue.mockResolvedValue("PONG");
  pings.rateLimit.mockResolvedValue("PONG");
});

describe("GET /health/liveness", () => {
  it("answers ok without touching a dependency", async () => {
    const health = await loadHealth();

    const response = await request(app(health)).get("/health/liveness");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
    expect(pings.queue).not.toHaveBeenCalled();
    expect(pings.rateLimit).not.toHaveBeenCalled();
  });
});

describe("GET /health/readiness", () => {
  it("is ready when both Redis connections answer", async () => {
    const health = await loadHealth();

    const response = await request(app(health)).get("/health/readiness");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "ok",
      checks: { queueRedis: { ok: true }, rateLimitRedis: { ok: true } },
    });
  });

  it("reports a queue Redis failure without repeating what the client said", async () => {
    const health = await loadHealth();
    pings.queue.mockRejectedValue(
      new Error("connect ECONNREFUSED 10.0.0.5:6379"),
    );

    const response = await request(app(health)).get("/health/readiness");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: "unready",
      checks: {
        queueRedis: { ok: false, error: health.PUBLIC_FAILURE_REASON },
        rateLimitRedis: { ok: true },
      },
    });
    // The detail is kept, but only in the log.
    expect(JSON.stringify(response.body)).not.toContain("10.0.0.5");
    expect(logStub.warn).toHaveBeenCalledWith("Readiness check failed", {
      dependency: "queueRedis",
      error: "connect ECONNREFUSED 10.0.0.5:6379",
    });
  });

  it("is unready when the rate-limit Redis rejects", async () => {
    const health = await loadHealth();
    pings.rateLimit.mockRejectedValue(new Error("ECONNREFUSED"));

    const response = await request(app(health)).get("/health/readiness");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: "unready",
      checks: {
        queueRedis: { ok: true },
        rateLimitRedis: { ok: false, error: health.PUBLIC_FAILURE_REASON },
      },
    });
  });

  it("is unready when a Redis client never answers", async () => {
    const health = await loadHealth();
    // ioredis leaves a command pending on a connection that is up but not
    // answering, so the ping neither resolves nor rejects.
    pings.queue.mockReturnValue(new Promise(() => {}));

    const response = await request(app(health)).get("/health/readiness");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: "unready",
      checks: {
        queueRedis: {
          ok: false,
          error: `no answer within ${health.READINESS_CHECK_TIMEOUT_MS}ms`,
        },
        rateLimitRedis: { ok: true },
      },
    });
  }, 10_000);

  it("is unready when the rate-limit client never answers", async () => {
    const health = await loadHealth();
    pings.rateLimit.mockReturnValue(new Promise(() => {}));

    const response = await request(app(health)).get("/health/readiness");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: "unready",
      checks: {
        queueRedis: { ok: true },
        rateLimitRedis: {
          ok: false,
          error: `no answer within ${health.READINESS_CHECK_TIMEOUT_MS}ms`,
        },
      },
    });
  }, 10_000);

  it("shares one in-flight check between concurrent probes", async () => {
    const health = await loadHealth();
    const server = app(health);

    // Hold both pings open so the two probes really overlap in the handler.
    const queue = deferred();
    const rateLimit = deferred();
    pings.queue.mockReturnValue(queue.promise);
    pings.rateLimit.mockReturnValue(rateLimit.promise);

    const probes = Promise.all([
      request(server).get("/health/readiness"),
      request(server).get("/health/readiness"),
    ]);
    await new Promise<void>(resolve => {
      setTimeout(() => resolve(), 50);
    });
    queue.release();
    rateLimit.release();
    const [first, second] = await probes;

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    // Two probes arriving together must not send two pings per dependency.
    expect(pings.queue).toHaveBeenCalledTimes(1);
    expect(pings.rateLimit).toHaveBeenCalledTimes(1);
  });
});
