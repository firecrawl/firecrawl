import { EventEmitter } from "node:events";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";
import { createService, replaceService } from "../../../service/service";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  getCrawl: vi.fn(),
  getCrawlError: vi.fn(),
  getCrawlExpiry: vi.fn(),
  getCrawlJobs: vi.fn(),
  getDoneJobsOrdered: vi.fn(),
  getConcurrencyLimitedJobs: vi.fn(),
  getJobs: vi.fn(),
  getQueueJobs: vi.fn(),
  getJobsWithStatuses: vi.fn(),
  loggerWarn: vi.fn(),
}));

vi.mock("../../../lib/crawl-redis", () => ({
  getCrawl: mocks.getCrawl,
  getCrawlError: mocks.getCrawlError,
  getCrawlExpiry: mocks.getCrawlExpiry,
  getCrawlJobs: mocks.getCrawlJobs,
  getDoneJobsOrdered: mocks.getDoneJobsOrdered,
}));

vi.mock("../../../lib/concurrency-limit", () => ({
  getConcurrencyLimitedJobs: mocks.getConcurrencyLimitedJobs,
}));

vi.mock("../../../services/worker/nuq-router", () => ({
  scrapeQueue: {
    getJobs: mocks.getQueueJobs,
    getJobsWithStatuses: mocks.getJobsWithStatuses,
  },
}));

vi.mock("../crawl-status", () => ({
  getJobs: mocks.getJobs,
}));

vi.mock("../../../lib/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: mocks.loggerWarn,
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnThis(),
  },
}));

import type { CrawlStatusSocket } from "../crawl-status-ws";
import { crawlStatusWSController } from "../crawl-status-ws";
import type { CrawlStatusParams, RequestWithAuth } from "../types";

const TEAM_ID = "11111111-1111-1111-1111-111111111111";
const JOB_ID = "22222222-2222-4222-8222-222222222222";

class MockWebSocket extends EventEmitter implements CrawlStatusSocket {
  readyState: 0 | 1 | 2 | 3 = 1;
  sent: Array<unknown> = [];
  closedWith: Array<{ code: number; reason: unknown }> = [];
  nextSendError: Error | undefined;

  send(data: string, cb?: (err?: Error) => void) {
    if (this.nextSendError) {
      const err = this.nextSendError;
      this.nextSendError = undefined;
      cb?.(err);
      return;
    }
    this.sent.push(JSON.parse(data));
    cb?.();
  }

  close(code = 1000, reason?: string) {
    this.closedWith.push({
      code,
      reason: reason ? JSON.parse(reason) : undefined,
    });
    this.readyState = 3;
    this.emit("close");
  }
}

async function createCrawlReq(): Promise<
  RequestWithAuth<CrawlStatusParams, undefined, undefined>
> {
  const app = express();
  let captured:
    | RequestWithAuth<CrawlStatusParams, undefined, undefined>
    | undefined;
  app.get("/v2/crawl/:jobId", (req, res) => {
    captured = Object.assign(req, {
      auth: { team_id: TEAM_ID },
    });
    res.end();
  });
  await request(app).get(`/v2/crawl/${JOB_ID}`);
  if (!captured) {
    throw new Error("Expected express request");
  }
  return captured;
}

function makeDoc(url: string) {
  return {
    id: url,
    returnvalue: { markdown: url, metadata: { sourceURL: url } },
  };
}

let baseReq: RequestWithAuth<CrawlStatusParams, undefined, undefined>;

beforeAll(async () => {
  baseReq = await createCrawlReq();
  replaceService(
    createService(
      {
        modules: {
          auth: {
            authenticate: mocks.authenticate,
          },
        },
      },
      { core: { name: "core" }, logger: { error: vi.fn() } },
    ),
  );
});

afterAll(() => {
  replaceService(undefined);
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();

  mocks.authenticate.mockResolvedValue({
    ok: true,
    caller: { teamId: TEAM_ID, orgId: null },
  });
  mocks.getCrawl.mockResolvedValue({
    team_id: TEAM_ID,
    cancelled: false,
    createdAt: Date.now(),
  });
  mocks.getCrawlError.mockResolvedValue(null);
  mocks.getCrawlExpiry.mockResolvedValue(new Date("2026-12-10T00:00:00.000Z"));
  mocks.getDoneJobsOrdered.mockResolvedValue([]);
  mocks.getCrawlJobs.mockResolvedValue(["job-1", "job-2"]);
  mocks.getConcurrencyLimitedJobs.mockResolvedValue(new Set());
  mocks.getQueueJobs.mockResolvedValue([
    { id: "job-1", status: "queued" },
    { id: "job-2", status: "queued" },
  ]);
  mocks.getJobsWithStatuses.mockResolvedValue([]);
  mocks.getJobs.mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("crawlStatusWSController", () => {
  it("streams completed documents and stops polling once the crawl finishes", async () => {
    const ws = new MockWebSocket();

    await crawlStatusWSController(ws, baseReq);

    expect(ws.sent).toHaveLength(1);
    expect(ws.sent[0]).toMatchObject({
      type: "catchup",
      data: { status: "scraping", total: 2, completed: 0 },
    });

    mocks.getJobsWithStatuses.mockResolvedValueOnce([
      { id: "job-1" },
      { id: "job-2" },
    ]);
    mocks.getJobs.mockResolvedValueOnce([
      makeDoc("https://example.com/1"),
      makeDoc("https://example.com/2"),
    ]);

    await vi.advanceTimersByTimeAsync(1000);

    expect(ws.sent).toHaveLength(3);
    expect(ws.sent[1]).toMatchObject({ type: "document" });
    expect(ws.sent[2]).toMatchObject({ type: "document" });
    expect(ws.closedWith).toEqual([]);

    await vi.advanceTimersByTimeAsync(1000);

    expect(ws.closedWith).toEqual([{ code: 1000, reason: { type: "done" } }]);

    const crawlCallsAfterDone = mocks.getCrawlJobs.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.getCrawlJobs.mock.calls.length).toBe(crawlCallsAfterDone);
  });

  it("stops polling when the client closes the WebSocket", async () => {
    const ws = new MockWebSocket();

    await crawlStatusWSController(ws, baseReq);
    expect(ws.sent).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1000);
    const pollCallsBeforeClose = mocks.getCrawlJobs.mock.calls.length;
    expect(pollCallsBeforeClose).toBe(2);

    ws.readyState = 3;
    ws.emit("close");

    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.getCrawlJobs.mock.calls.length).toBe(pollCallsBeforeClose);
    expect(vi.getTimerCount()).toBe(0);
    expect(ws.listenerCount("close")).toBe(0);
    expect(ws.listenerCount("error")).toBe(0);
  });

  it("stops polling when readyState moves past OPEN without a close event", async () => {
    const ws = new MockWebSocket();

    await crawlStatusWSController(ws, baseReq);
    const callsAfterCatchup = mocks.getCrawlJobs.mock.calls.length;

    ws.readyState = 2; // CLOSING
    await vi.advanceTimersByTimeAsync(5000);

    expect(mocks.getCrawlJobs.mock.calls.length).toBe(callsAfterCatchup);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops polling on WebSocket error", async () => {
    const ws = new MockWebSocket();

    await crawlStatusWSController(ws, baseReq);
    const callsAfterCatchup = mocks.getCrawlJobs.mock.calls.length;

    ws.emit("error", new Error("socket reset"));
    await vi.advanceTimersByTimeAsync(5000);

    expect(mocks.getCrawlJobs.mock.calls.length).toBe(callsAfterCatchup);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start polling if the client disconnects during authentication", async () => {
    let resolveAuth: ((value: unknown) => void) | undefined;
    mocks.authenticate.mockReturnValue(
      new Promise(resolve => {
        resolveAuth = resolve;
      }),
    );

    const ws = new MockWebSocket();
    const pending = crawlStatusWSController(ws, baseReq);

    ws.readyState = 3;
    ws.emit("close");

    resolveAuth?.({
      ok: true,
      caller: { teamId: TEAM_ID, orgId: null },
    });
    await pending;

    expect(mocks.getCrawl).not.toHaveBeenCalled();
    expect(mocks.getCrawlJobs).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops without rescheduling if the client disconnects mid-poll", async () => {
    const ws = new MockWebSocket();

    await crawlStatusWSController(ws, baseReq);

    let resolveStatuses: ((value: Array<{ id: string }>) => void) | undefined;
    mocks.getJobsWithStatuses.mockReturnValueOnce(
      new Promise(resolve => {
        resolveStatuses = resolve;
      }),
    );

    await vi.advanceTimersByTimeAsync(1000);
    const pollCalls = mocks.getCrawlJobs.mock.calls.length;

    ws.readyState = 3;
    ws.emit("close");

    resolveStatuses?.([{ id: "job-1" }]);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(5000);

    expect(mocks.getJobs).toHaveBeenCalledTimes(1); // catchup only
    expect(mocks.getCrawlJobs.mock.calls.length).toBe(pollCalls);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("treats a crawl cancelled during polling as finished", async () => {
    const ws = new MockWebSocket();

    await crawlStatusWSController(ws, baseReq);
    expect(ws.closedWith).toEqual([]);

    mocks.getCrawl.mockResolvedValue({
      team_id: TEAM_ID,
      cancelled: true,
      createdAt: Date.now(),
    });

    await vi.advanceTimersByTimeAsync(1000);

    expect(ws.closedWith).toEqual([{ code: 1000, reason: { type: "done" } }]);
    const callsAfterCancel = mocks.getCrawlJobs.mock.calls.length;

    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.getCrawlJobs.mock.calls.length).toBe(callsAfterCancel);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("closes immediately without polling when the crawl is already cancelled", async () => {
    mocks.getCrawl.mockResolvedValue({
      team_id: TEAM_ID,
      cancelled: true,
      createdAt: Date.now(),
    });

    const ws = new MockWebSocket();
    await crawlStatusWSController(ws, baseReq);

    expect(ws.sent).toHaveLength(1);
    expect(ws.sent[0]).toMatchObject({
      type: "catchup",
      data: { status: "cancelled" },
    });
    expect(ws.closedWith).toEqual([{ code: 1000, reason: { type: "done" } }]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("treats an expired crawl during polling as finished", async () => {
    const ws = new MockWebSocket();

    await crawlStatusWSController(ws, baseReq);

    mocks.getCrawl.mockResolvedValue(null);
    await vi.advanceTimersByTimeAsync(1000);

    expect(ws.closedWith).toEqual([{ code: 1000, reason: { type: "done" } }]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("logs document send failures with logger.warn", async () => {
    const ws = new MockWebSocket();

    await crawlStatusWSController(ws, baseReq);

    const sendError = new Error("broken pipe");
    ws.nextSendError = sendError;
    mocks.getJobsWithStatuses.mockResolvedValueOnce([{ id: "job-1" }]);
    mocks.getJobs.mockResolvedValueOnce([makeDoc("https://example.com/1")]);

    await vi.advanceTimersByTimeAsync(1000);

    expect(mocks.loggerWarn).toHaveBeenCalledWith(
      "Failed to send crawl document over WebSocket",
      {
        error: sendError,
        jobId: JOB_ID,
      },
    );
  });

  it("aborts catchup and skips polling if the client disconnects during catchup", async () => {
    let resolveDoneJobs: ((value: Array<string>) => void) | undefined;
    mocks.getDoneJobsOrdered.mockReturnValueOnce(
      new Promise(resolve => {
        resolveDoneJobs = resolve;
      }),
    );

    const ws = new MockWebSocket();
    const pending = crawlStatusWSController(ws, baseReq);
    await Promise.resolve();
    await Promise.resolve();

    ws.readyState = 3;
    ws.emit("close");

    resolveDoneJobs?.([]);
    await pending;

    const crawlJobCallsAfterAbort = mocks.getCrawlJobs.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);

    expect(mocks.getQueueJobs).not.toHaveBeenCalled();
    expect(mocks.getJobs).not.toHaveBeenCalled();
    expect(mocks.getCrawlExpiry).not.toHaveBeenCalled();
    expect(mocks.getCrawlJobs.mock.calls.length).toBe(crawlJobCallsAfterAbort);
    expect(ws.sent).toEqual([]);
    expect(ws.closedWith).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    expect(ws.listenerCount("close")).toBe(0);
    expect(ws.listenerCount("error")).toBe(0);
  });

  it("closes with 1011 and stops polling when a poll iteration fails", async () => {
    const ws = new MockWebSocket();

    await crawlStatusWSController(ws, baseReq);
    mocks.getCrawlJobs.mockRejectedValueOnce(new Error("redis unavailable"));

    await vi.advanceTimersByTimeAsync(1000);

    expect(ws.closedWith).toEqual([
      { code: 1011, reason: { type: "error", error: "Polling failed" } },
    ]);
    expect(ws.listenerCount("close")).toBe(0);
    expect(ws.listenerCount("error")).toBe(0);

    const callsAfterError = mocks.getCrawlJobs.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.getCrawlJobs.mock.calls.length).toBe(callsAfterError);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("crawl status WebSocket close reason", () => {
  const errorId = "0193e1c2-7b3a-7def-8a12-3456789abcde";

  it("fits in 123 bytes and keeps the error ID", async () => {
    mocks.authenticate.mockResolvedValue({
      ok: false,
      refusal: {
        body: {
          error: `An error occurred. Please check your logs for more details. Error ID: ${errorId}`,
        },
      },
    });
    const ws = new MockWebSocket();

    await crawlStatusWSController(ws, baseReq);

    const reason = ws.closedWith[0].reason;
    expect(Buffer.byteLength(JSON.stringify(reason))).toBeLessThanOrEqual(123);
    expect(reason).toMatchObject({
      error: expect.stringContaining(`... Error ID: ${errorId}`),
    });
  });

  it("leaves a short message unchanged", async () => {
    mocks.authenticate.mockResolvedValue({
      ok: false,
      refusal: { body: { error: "Unauthorized" } },
    });
    const ws = new MockWebSocket();

    await crawlStatusWSController(ws, baseReq);

    expect(ws.closedWith[0].reason).toEqual({
      type: "error",
      error: "Unauthorized",
    });
  });
});
