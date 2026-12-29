import { vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCrawl: vi.fn(),
  getGroup: vi.fn(),
  getGroupNumericStats: vi.fn(),
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
  usage: vi.fn(),
}));

vi.mock("../../../lib/crawl-redis", () => ({
  getCrawl: mocks.getCrawl,
  getCrawlError: vi.fn().mockResolvedValue(null),
  getCrawlExpiry: vi.fn().mockResolvedValue(new Date(0)),
  getLastDoneJobTimestamp: vi.fn().mockResolvedValue(null),
  getCrawlRobotsBlockedCount: vi.fn().mockResolvedValue(0),
}));

vi.mock("../../../services/worker/nuq-router", () => ({
  crawlGroup: { getGroup: mocks.getGroup },
  scrapeQueue: {
    getGroupAnyJob: vi.fn().mockResolvedValue(null),
    getGroupNumericStats: mocks.getGroupNumericStats,
    getGroupJobs: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock("../../../services/redis", () => ({
  redisEvictConnection: { get: mocks.cacheGet, set: mocks.cacheSet },
  warnEvictReadFailure: vi.fn(),
  warnEvictWriteFailure: vi.fn(),
}));

vi.mock("../../../lib/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnThis(),
  },
}));

import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { jsonObjectSchema } from "../../../lib/json-types";
import type { JsonObject } from "../../../lib/json-types";
import { queueJobStore } from "../../../service/defaults";
import { createService, replaceService } from "../../../service/service";
import { crawlStatusController } from "../crawl-status";

const TEAM_ID = "11111111-1111-1111-1111-111111111111";
const JOB_ID = "22222222-2222-4222-8222-222222222222";

beforeAll(() => {
  replaceService(
    createService(
      { modules: { jobStore: { ...queueJobStore(), usage: mocks.usage } } },
      { core: { name: "core" }, logger: { error: vi.fn() } },
    ),
  );
});

afterAll(() => {
  replaceService(undefined);
});

beforeEach(() => {
  const cache = new Map<string, string>();
  mocks.cacheGet
    .mockReset()
    .mockImplementation(async (key: string) => cache.get(key) ?? null);
  mocks.cacheSet
    .mockReset()
    .mockImplementation(async (key: string, value: number) => {
      cache.set(key, String(value));
      return "OK";
    });
  mocks.usage.mockReset();
});

function mockJob(options: {
  groupStatus: string;
  completed: number;
  failed?: number;
  cancelled?: boolean;
}) {
  mocks.getGroup.mockResolvedValue({ status: options.groupStatus });
  mocks.getCrawl.mockResolvedValue({
    team_id: TEAM_ID,
    cancelled: options.cancelled ?? false,
    createdAt: Date.now(),
  });
  mocks.getGroupNumericStats.mockResolvedValue({
    completed: options.completed,
    failed: options.failed ?? 0,
    active: 1,
  });
}

async function getStatus(): Promise<JsonObject> {
  const app = express();
  app.get("/v2/batch/scrape/:jobId", async (req, res) => {
    const authedReq = Object.assign(req, { auth: { team_id: TEAM_ID } });
    await crawlStatusController(authedReq, res, true);
  });
  const response = await request(app).get(`/v2/batch/scrape/${JOB_ID}`);
  const parsed: unknown = JSON.parse(response.text);
  return jsonObjectSchema.parse(parsed);
}

describe("crawl status credits", () => {
  it("reads usage once for repeated polls of a running job, including zero credits", async () => {
    mockJob({ groupStatus: "active", completed: 0 });
    mocks.usage.mockResolvedValue(0);

    expect((await getStatus()).creditsUsed).toBe(0);
    expect((await getStatus()).creditsUsed).toBe(0);
    expect(mocks.usage).toHaveBeenCalledTimes(1);
  });

  it("reads usage again as soon as another URL completes or fails", async () => {
    mockJob({ groupStatus: "active", completed: 1 });
    mocks.usage.mockResolvedValueOnce(1);
    expect((await getStatus()).creditsUsed).toBe(1);

    mockJob({ groupStatus: "active", completed: 2 });
    mocks.usage.mockResolvedValueOnce(6);
    expect((await getStatus()).creditsUsed).toBe(6);

    mockJob({ groupStatus: "active", completed: 2, failed: 1 });
    mocks.usage.mockResolvedValueOnce(7);
    expect((await getStatus()).creditsUsed).toBe(7);
  });

  it.each([
    { groupStatus: "completed", cancelled: false },
    { groupStatus: "active", cancelled: true },
  ])(
    "never serves cached credits once the job has ended ($groupStatus, cancelled: $cancelled)",
    async ended => {
      mockJob({ groupStatus: "active", completed: 2 });
      mocks.usage.mockResolvedValueOnce(2);
      expect((await getStatus()).creditsUsed).toBe(2);

      mocks.cacheGet.mockClear();
      mocks.cacheSet.mockClear();
      mockJob({ ...ended, completed: 2 });
      mocks.usage.mockResolvedValueOnce(5);
      expect((await getStatus()).creditsUsed).toBe(5);
      expect(mocks.cacheGet).not.toHaveBeenCalled();
      expect(mocks.cacheSet).not.toHaveBeenCalled();
    },
  );

  it.each(["", "oops"])(
    "ignores a malformed cached value (%j)",
    async value => {
      mockJob({ groupStatus: "active", completed: 1 });
      mocks.cacheGet.mockResolvedValue(value);
      mocks.usage.mockResolvedValue(4);

      expect((await getStatus()).creditsUsed).toBe(4);
    },
  );

  it("reads usage directly when the cache store is unavailable", async () => {
    mockJob({ groupStatus: "active", completed: 1 });
    mocks.cacheGet.mockRejectedValue(new Error("unavailable"));
    mocks.cacheSet.mockRejectedValue(new Error("unavailable"));
    mocks.usage.mockResolvedValue(4);

    expect((await getStatus()).creditsUsed).toBe(4);
    expect((await getStatus()).creditsUsed).toBe(4);
    expect(mocks.usage).toHaveBeenCalledTimes(2);
  });
});
