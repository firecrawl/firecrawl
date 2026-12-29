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

type FakeClient = {
  url: string;
  status: string;
  connect: ReturnType<typeof vi.fn>;
  ping: ReturnType<typeof vi.fn>;
  emitReady: () => void;
  emitEnd: () => void;
};

const fakes = vi.hoisted(() => ({ created: [] as Array<FakeClient> }));

vi.mock("ioredis", () => ({
  default: class FakeRedis implements FakeClient {
    // A lazy ioredis client starts here: connected to nothing.
    status = "wait";
    private handlers: Record<string, Array<() => void>> = {};

    readonly connect = vi.fn(async () => {
      this.status = "ready";
    });

    readonly ping = vi.fn(() => {
      // With the offline queue disabled, a real client rejects a command sent
      // while it is not connected.
      if (this.status !== "ready") {
        return Promise.reject(
          new Error(
            "Stream isn't writeable and enableOfflineQueue options is false",
          ),
        );
      }
      return this.url === QUEUE_URL ? pings.queue() : pings.rateLimit();
    });

    constructor(public readonly url: string) {
      fakes.created.push(this);
    }

    on(event: string, handler: () => void) {
      (this.handlers[event] ??= []).push(handler);
    }

    once(event: string, handler: () => void) {
      const wrapped = () => {
        this.off(event, wrapped);
        handler();
      };
      this.on(event, wrapped);
    }

    off(event: string, handler: () => void) {
      this.handlers[event] = (this.handlers[event] ?? []).filter(
        existing => existing !== handler,
      );
    }

    emitReady() {
      this.status = "ready";
      for (const handler of this.handlers.ready ?? []) {
        handler();
      }
    }

    emitEnd() {
      this.status = "end";
      for (const handler of this.handlers.end ?? []) {
        handler();
      }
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
  fakes.created.length = 0;
  const health: HealthModule = await import("./health.js");
  return health;
}

function app(health: HealthModule) {
  const instance = express();
  instance.get("/health/liveness", health.livenessController);
  instance.get("/health/readiness", health.readinessController);
  return instance;
}

function fakeFor(url: string): FakeClient {
  const client = fakes.created.find(candidate => candidate.url === url);
  if (client === undefined) {
    throw new Error(`no probe client created for ${url}`);
  }
  return client;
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

  it("connects a lazy client before the first ping", async () => {
    const health = await loadHealth();

    const response = await request(app(health)).get("/health/readiness");

    expect(response.status).toBe(200);
    const client = fakeFor(QUEUE_URL);
    expect(client.connect).toHaveBeenCalledTimes(1);
    expect(client.connect.mock.invocationCallOrder[0]).toBeLessThan(
      client.ping.mock.invocationCallOrder[0] ?? Infinity,
    );
  });

  it("waits for a reconnecting client instead of failing it", async () => {
    const health = await loadHealth();
    const server = app(health);
    // One probe to open the connections, then put the queue client back into a
    // reconnect and let it come back shortly after the next probe starts.
    await request(server).get("/health/readiness");
    pings.queue.mockClear();
    const client = fakeFor(QUEUE_URL);
    client.status = "reconnecting";
    setTimeout(() => client.emitReady(), 10);

    const response = await request(server).get("/health/readiness");

    expect(response.status).toBe(200);
    expect(pings.queue).toHaveBeenCalledTimes(1);
  }, 10_000);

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

  it("is unready when the connection never becomes ready", async () => {
    const health = await loadHealth();
    const server = app(health);
    await request(server).get("/health/readiness");
    pings.queue.mockClear();
    const client = fakeFor(QUEUE_URL);
    client.status = "reconnecting";

    const response = await request(server).get("/health/readiness");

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
    // Nothing is sent on a connection that is not ready.
    expect(pings.queue).not.toHaveBeenCalled();
  }, 10_000);

  it("shares one in-flight check between concurrent probes", async () => {
    const health = await loadHealth();

    // Arrival barrier: the first check's pings stay open until the second probe
    // has reached the handler, so the two checks overlap without a sleep.
    let arrivals = 0;
    let secondArrived!: () => void;
    const bothArrived = new Promise<void>(resolve => {
      secondArrived = resolve;
    });
    const server = express();
    server.use((_req, _res, next) => {
      arrivals += 1;
      if (arrivals === 2) {
        secondArrived();
      }
      next();
    });
    server.get("/health/readiness", health.readinessController);

    const queue = deferred();
    const rateLimit = deferred();
    pings.queue.mockImplementation(async () => {
      await bothArrived;
      return queue.promise;
    });
    pings.rateLimit.mockImplementation(async () => {
      await bothArrived;
      return rateLimit.promise;
    });

    // Attach the handlers so both requests are actually sent now, before the
    // barrier is awaited.
    const first = request(server)
      .get("/health/readiness")
      .then(response => response);
    const second = request(server)
      .get("/health/readiness")
      .then(response => response);
    await bothArrived;
    queue.release();
    rateLimit.release();
    const [a, b] = await Promise.all([first, second]);

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    // Two probes arriving together must not send two pings per dependency.
    expect(pings.queue).toHaveBeenCalledTimes(1);
    expect(pings.rateLimit).toHaveBeenCalledTimes(1);
  }, 10_000);
});
