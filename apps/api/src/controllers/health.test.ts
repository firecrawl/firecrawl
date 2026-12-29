import express from "express";
import request from "supertest";

const pings = vi.hoisted(() => ({
  queue: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock("../services/queue-service", () => ({
  getRedisConnection: () => ({ ping: pings.queue }),
}));

vi.mock("../services/redis", () => ({
  redisRateLimitClient: { ping: pings.rateLimit },
}));

const logStub = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("../lib/logger", () => ({
  logger: { warn: logStub.warn, info: vi.fn(), error: vi.fn() },
}));

import {
  READINESS_CHECK_TIMEOUT_MS,
  livenessController,
  readinessController,
} from "./health";

function app() {
  const instance = express();
  instance.get("/health/liveness", livenessController);
  instance.get("/health/readiness", readinessController);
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
    const response = await request(app()).get("/health/liveness");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
    expect(pings.queue).not.toHaveBeenCalled();
    expect(pings.rateLimit).not.toHaveBeenCalled();
  });
});

describe("GET /health/readiness", () => {
  it("is ready when both Redis connections answer", async () => {
    const response = await request(app()).get("/health/readiness");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "ok",
      checks: { queueRedis: { ok: true }, rateLimitRedis: { ok: true } },
    });
  });

  it("is unready and names the failing dependency when the queue Redis rejects", async () => {
    pings.queue.mockRejectedValue(new Error("Connection is closed"));

    const response = await request(app()).get("/health/readiness");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: "unready",
      checks: {
        queueRedis: { ok: false, error: "Connection is closed" },
        rateLimitRedis: { ok: true },
      },
    });
    expect(logStub.warn).toHaveBeenCalledWith("Readiness check failed", {
      dependency: "queueRedis",
      error: "Connection is closed",
    });
  });

  it("is unready when the rate-limit Redis rejects", async () => {
    pings.rateLimit.mockRejectedValue(new Error("ECONNREFUSED"));

    const response = await request(app()).get("/health/readiness");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: "unready",
      checks: {
        queueRedis: { ok: true },
        rateLimitRedis: { ok: false, error: "ECONNREFUSED" },
      },
    });
  });

  it("is unready when a Redis client never answers", async () => {
    // ioredis queues commands while it reconnects, so a dead connection can
    // leave the ping pending instead of rejecting it.
    pings.queue.mockReturnValue(new Promise(() => {}));

    const response = await request(app()).get("/health/readiness");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: "unready",
      checks: {
        queueRedis: {
          ok: false,
          error: `no answer within ${READINESS_CHECK_TIMEOUT_MS}ms`,
        },
        rateLimitRedis: { ok: true },
      },
    });
  }, 10_000);
});
