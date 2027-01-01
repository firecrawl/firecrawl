import { once } from "node:events";
import { request } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import { json } from "node:stream/consumers";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runScript: vi.fn(),
  processJobInternal: vi.fn(),
  setSpanAttributes: vi.fn(),
}));

vi.mock("geoip-country", () => ({ lookup: vi.fn(() => null) }));
vi.mock("../../../lib/otel-tracer", () => ({
  SpanKind: {},
  withSpan: async <T>(
    _name: string,
    fn: (span: unknown) => Promise<T>,
  ): Promise<T> => fn({}),
  setSpanAttributes: mocks.setSpanAttributes,
}));
vi.mock("../../../services/worker/redis", () => ({
  nuqRedis: {
    scripts: { semaphore: {} },
    ensure: async () => {},
    runScript: mocks.runScript,
  },
  semaphoreKeys: () => ({ leases: "leases" }),
}));
vi.mock("../../../services/worker/scrape-worker", () => ({
  processJobInternal: mocks.processJobInternal,
}));

import { ConcurrencyQueueTimeoutError } from "../../../lib/error";
import { httpRequestErrorsTotal } from "../../../lib/http-metrics";
import { logger } from "../../../lib/logger";
import { requestTimingMiddleware } from "../../../routes/shared";
import { coreParts, createService } from "../../../service";
import { noLimits } from "../../../service/defaults";
import { replaceService } from "../../../service/service";
import { parseController } from "../parse";
import { scrapeController } from "../scrape";

const auth = { team_id: "team-1" };
const file = {
  buffer: Buffer.from("<p>hi</p>"),
  filename: "page.html",
  kind: "html",
};

function appUnderTest() {
  const app = express();
  const v2 = express.Router();
  v2.use(requestTimingMiddleware("v2"), express.json());
  v2.post("/scrape", (req, res, next) => {
    scrapeController(Object.assign(req, { auth }), res).catch(next);
  });
  v2.post("/parse", (req, res, next) => {
    const body = { ...req.body, file };
    parseController(Object.assign(req, { auth, body }), res).catch(next);
  });
  return app.use("/v2", v2);
}

async function recordedErrors() {
  const { values } = await httpRequestErrorsTotal.get();
  return values.map(({ labels, value }) => ({
    route: labels.route,
    status: labels.status,
    code: labels.code,
    count: value,
  }));
}

describe.each([
  ["scrape", { url: "https://example.com" }],
  ["parse", {}],
])("a %s request waiting for a concurrency slot", (name, body) => {
  let server: Server;

  beforeEach(async () => {
    vi.clearAllMocks();
    httpRequestErrorsTotal.reset();
    // Every slot is taken, so the request waits until something ends the wait.
    mocks.runScript.mockResolvedValue([0, 0, 1]);
    replaceService(
      createService(
        { modules: { limits: { ...noLimits(), concurrency: async () => 1 } } },
        coreParts(),
      ),
    );
    server = appUnderTest().listen(0, "127.0.0.1");
    await once(server, "listening");
  });

  afterEach(() => {
    replaceService(undefined);
    server.closeAllConnections();
    server.close();
    vi.restoreAllMocks();
  });

  function send(timeout: number) {
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected a TCP address");
    }
    const client = request({
      host: "127.0.0.1",
      port: address.port,
      path: `/v2/${name}`,
      method: "POST",
      headers: { "content-type": "application/json" },
    });
    client.on("error", () => {});
    client.end(JSON.stringify({ ...body, timeout }));
    return client;
  }

  it("records a client disconnect apart from a queue timeout", async () => {
    const logError = vi.spyOn(logger, "error");
    // Long enough that only the disconnect can end the wait.
    const client = send(60_000);
    await vi.waitFor(() => expect(mocks.runScript).toHaveBeenCalled(), 10_000);

    client.destroy();

    await vi.waitFor(
      async () =>
        expect(await recordedErrors()).toEqual([
          {
            route: `/${name}`,
            status: "499",
            code: "CLIENT_DISCONNECTED",
            count: 1,
          },
        ]),
      10_000,
    );
    expect(mocks.setSpanAttributes).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        [`${name}.error_type`]: "CLIENT_DISCONNECTED",
      }),
    );
    expect(logError).not.toHaveBeenCalled();
    expect(mocks.processJobInternal).not.toHaveBeenCalled();
  });

  it("still answers a queue timeout with CONCURRENCY_QUEUE_TIMEOUT", async () => {
    const [response]: Array<IncomingMessage> = await once(
      send(1000),
      "response",
    );

    expect(response.statusCode).toBe(408);
    expect(await json(response)).toEqual({
      success: false,
      code: "CONCURRENCY_QUEUE_TIMEOUT",
      error: new ConcurrencyQueueTimeoutError().message,
      jobId: expect.any(String),
    });
    expect(await recordedErrors()).toEqual([
      {
        route: `/${name}`,
        status: "408",
        code: "CONCURRENCY_QUEUE_TIMEOUT",
        count: 1,
      },
    ]);
    expect(mocks.processJobInternal).not.toHaveBeenCalled();
  });
});
