import { vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCrawl: vi.fn(),
  getGroup: vi.fn(),
  getGroupNumericStats: vi.fn(),
  getGroupJobs: vi.fn(),
  getCrawlError: vi.fn(),
}));

vi.mock("../../../lib/crawl-redis", () => ({
  getCrawl: mocks.getCrawl,
  getCrawlError: mocks.getCrawlError,
  getCrawlExpiry: vi.fn().mockResolvedValue(new Date(0)),
  getCrawlQualifiedJobCount: vi.fn(),
  getDoneJobsOrderedLength: vi.fn(),
  getDoneJobsOrderedUntil: vi.fn(),
  getLastDoneJobTimestamp: vi.fn().mockResolvedValue(null),
  isCrawlKickoffFinished: vi.fn(),
  getCrawlRobotsBlockedCount: vi.fn().mockResolvedValue(0),
}));

vi.mock("../../../services/worker/nuq-router", () => ({
  crawlGroup: { getGroup: mocks.getGroup },
  scrapeQueue: {
    getGroupAnyJob: vi.fn().mockResolvedValue(null),
    getGroupNumericStats: mocks.getGroupNumericStats,
    getGroupJobs: mocks.getGroupJobs,
  },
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
import { afterAll, beforeAll } from "vitest";
import { jsonObjectSchema } from "../../../lib/json-types";
import type { JsonObject } from "../../../lib/json-types";
import { queueJobStore } from "../../../service/defaults";
import { createService, replaceService } from "../../../service/service";
import { crawlStatusController } from "../crawl-status";

beforeAll(() => {
  replaceService(
    createService(
      {
        modules: {
          jobStore: {
            ...queueJobStore(),
            usage: vi.fn().mockResolvedValue(3),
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

const TEAM_ID = "11111111-1111-1111-1111-111111111111";
const JOB_ID = "22222222-2222-4222-8222-222222222222";

const doc = (url: string) => ({
  id: url,
  returnvalue: { markdown: url, metadata: { sourceURL: url } },
});

// Two completed pages. Pages 0-1 are returned by the first request and the
// page past them (skip=2) is empty. `pending` jobs are still queued or running.
function mockCrawl(options: {
  cancelled: boolean;
  groupStatus: string;
  pending?: number;
  completed?: number;
  crawlError?: string;
  originUrl?: string;
  crawlerOptions?: { allowBackwardCrawling?: boolean } | null;
}) {
  mocks.getCrawlError.mockResolvedValue(options.crawlError ?? null);
  mocks.getGroup.mockResolvedValue({ status: options.groupStatus });
  mocks.getCrawl.mockResolvedValue({
    team_id: TEAM_ID,
    cancelled: options.cancelled,
    createdAt: Date.now(),
    ...(options.originUrl !== undefined && { originUrl: options.originUrl }),
    ...(options.crawlerOptions !== undefined && {
      crawlerOptions: options.crawlerOptions,
    }),
  });
  mocks.getGroupNumericStats.mockResolvedValue({
    completed: options.completed ?? 2,
    active: options.pending ?? 0,
  });
  mocks.getGroupJobs.mockImplementation(
    async (_id: string, _status: string, limit: number, offset: number) =>
      [doc("https://example.com/a"), doc("https://example.com/b")].slice(
        offset,
        offset + limit,
      ),
  );
}

async function getStatusResponse(
  query: Record<string, string | Array<string>> = {},
): Promise<{ status: number; body: JsonObject }> {
  const app = express();
  app.get("/v2/crawl/:jobId", async (req, res) => {
    const authedReq = Object.assign(req, {
      auth: { team_id: TEAM_ID },
    });
    await crawlStatusController(authedReq, res);
  });
  const response = await request(app)
    .get(`/v2/crawl/${JOB_ID}`)
    .query(query)
    .set("Host", "localhost");
  const parsed: unknown = JSON.parse(response.text);
  return { status: response.status, body: jsonObjectSchema.parse(parsed) };
}

async function getStatus(
  query: Record<string, string> = {},
): Promise<JsonObject> {
  return (await getStatusResponse(query)).body;
}

describe("crawl status next cursor", () => {
  it("ends the cursor after the last page of a cancelled crawl", async () => {
    mockCrawl({ cancelled: true, groupStatus: "active" });

    const first = await getStatus();
    expect(first.status).toBe("cancelled");
    expect(first.data).toHaveLength(2);
    expect(first.next).toBeUndefined();

    // Following a cursor past the end must not hand back the same cursor.
    const past = await getStatus({ skip: "2" });
    expect(past.data).toHaveLength(0);
    expect(past.next).toBeUndefined();
  });

  it("ends the cursor of a cancelled crawl whose pending jobs are still counted", async () => {
    // total is 5 (2 completed + 3 still queued or running), but only completed
    // jobs have pages, so the page past them is the last one.
    mockCrawl({ cancelled: true, groupStatus: "active", pending: 3 });

    const past = await getStatus({ skip: "2" });
    expect(past.total).toBe(5);
    expect(past.data).toHaveLength(0);
    expect(past.next).toBeUndefined();
  });

  it("ends the cursor after the last page of a completed crawl", async () => {
    mockCrawl({ cancelled: false, groupStatus: "completed" });

    const first = await getStatus();
    expect(first.status).toBe("completed");
    expect(first.next).toBeUndefined();
  });

  it("keeps the cursor while the crawl is still running", async () => {
    mockCrawl({ cancelled: false, groupStatus: "active" });

    const first = await getStatus();
    expect(first.status).toBe("scraping");
    expect(first.next).toBe(`http://localhost/v2/crawl/${JOB_ID}?skip=2`);
  });

  it("keeps the cursor while more completed pages remain", async () => {
    mockCrawl({ cancelled: true, groupStatus: "active" });

    const first = await getStatus({ limit: "1" });
    expect(first.data).toHaveLength(1);
    expect(first.next).toBe(
      `http://localhost/v2/crawl/${JOB_ID}?skip=1&limit=1`,
    );
  });

  it("keeps the cursor on a full page of a cancelled crawl whose jobs finished during the request", async () => {
    mockCrawl({ cancelled: true, groupStatus: "active", completed: 1 });

    const first = await getStatus({ limit: "2" });
    expect(first.data).toHaveLength(2);
    expect(first.next).toBe(
      `http://localhost/v2/crawl/${JOB_ID}?skip=2&limit=2`,
    );

    const past = await getStatus({ skip: "2", limit: "2" });
    expect(past.data).toHaveLength(0);
    expect(past.next).toBeUndefined();
  });

  it("keeps the cursor when the response size cap cuts a page short", async () => {
    mockCrawl({ cancelled: true, groupStatus: "active", completed: 1 });
    const big = {
      id: "big",
      returnvalue: { markdown: "x".repeat(11 * 1024 * 1024), metadata: {} },
    };
    mocks.getGroupJobs.mockImplementation(
      async (_id: string, _status: string, limit: number, offset: number) =>
        [big, doc("https://example.com/b")].slice(offset, offset + limit),
    );

    const first = await getStatus();
    expect(first.data).toHaveLength(1);
    expect(first.next).toBe(`http://localhost/v2/crawl/${JOB_ID}?skip=1`);
  });

  it("ends the cursor of a crawl whose group was cancelled", async () => {
    mockCrawl({ cancelled: false, groupStatus: "cancelled" });

    const first = await getStatus();
    expect(first.status).toBe("cancelled");
    expect(first.data).toHaveLength(2);
    expect(first.next).toBeUndefined();

    const past = await getStatus({ skip: "2" });
    expect(past.data).toHaveLength(0);
    expect(past.next).toBeUndefined();
  });

  it("returns no cursor for a crawl that failed during kickoff", async () => {
    mockCrawl({
      cancelled: false,
      groupStatus: "completed",
      completed: 0,
      crawlError: "queue full",
    });

    const first = await getStatus();
    expect(first.status).toBe("failed");
    expect(first.next).toBeUndefined();
  });

  it("ends the cursor after a full last page of a completed crawl", async () => {
    mockCrawl({ cancelled: false, groupStatus: "completed" });

    const first = await getStatus({ limit: "2" });
    expect(first.data).toHaveLength(2);
    expect(first.next).toBeUndefined();
  });

  it("rejects invalid skip and limit query parameters with 400", async () => {
    mockCrawl({ cancelled: false, groupStatus: "completed" });

    const invalidQueries: Array<Record<string, string | Array<string>>> = [
      { skip: "-1" },
      { skip: "abc" },
      { skip: "1.5" },
      { skip: "10abc" },
      { skip: "" },
      { skip: String(Number.MAX_SAFE_INTEGER) },
      { skip: ["1", "2"] },
      { limit: "-5" },
      { limit: "abc" },
      { limit: "2.5" },
      { limit: "5abc" },
      { limit: "" },
      { limit: "999999999999999999999999" },
      { limit: ["1", "2"] },
    ];

    for (const query of invalidQueries) {
      mocks.getGroupJobs.mockClear();
      const response = await getStatusResponse(query);
      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(mocks.getGroupJobs).not.toHaveBeenCalled();
    }
  });

  it("clamps oversized limit before querying getGroupJobs and reflects the clamped limit in next", async () => {
    const allDocs = Array.from({ length: 150 }, (_, i) =>
      doc(`https://example.com/${i}`),
    );
    mockCrawl({ cancelled: false, groupStatus: "completed", completed: 150 });
    mocks.getGroupJobs.mockClear();
    mocks.getGroupJobs.mockImplementation(
      async (_id: string, _status: string, limit: number, offset: number) =>
        allDocs.slice(offset, offset + limit),
    );

    const response = await getStatusResponse({ limit: "10000" });
    expect(response.status).toBe(200);
    expect(mocks.getGroupJobs).toHaveBeenCalledWith(
      JOB_ID,
      "completed",
      100,
      0,
      expect.anything(),
    );
    expect(response.body.data).toHaveLength(100);
    expect(response.body.next).toBe(
      `http://localhost/v2/crawl/${JOB_ID}?skip=100&limit=100`,
    );
  });

  it("handles limit=0 without querying getGroupJobs or emitting a looping next cursor", async () => {
    mockCrawl({ cancelled: false, groupStatus: "completed", completed: 2 });
    mocks.getGroupJobs.mockClear();

    const completed = await getStatusResponse({ limit: "0" });
    expect(completed.status).toBe(200);
    expect(completed.body.data).toEqual([]);
    expect(mocks.getGroupJobs).not.toHaveBeenCalled();
    expect(completed.body.next).toBeUndefined();

    mockCrawl({ cancelled: false, groupStatus: "active", completed: 2 });
    mocks.getGroupJobs.mockClear();

    const scraping = await getStatusResponse({ limit: "0" });
    expect(scraping.status).toBe(200);
    expect(scraping.body.data).toEqual([]);
    expect(mocks.getGroupJobs).not.toHaveBeenCalled();
    expect(scraping.body.next).toBeUndefined();
  });

  it("suppresses the crawlEntireDomain low-result warning when stored allowBackwardCrawling is true", async () => {
    mockCrawl({
      cancelled: false,
      groupStatus: "completed",
      completed: 1,
      originUrl: "https://example.com/docs/intro",
      crawlerOptions: { allowBackwardCrawling: true },
    });

    const withEntireDomain = await getStatusResponse();
    expect(withEntireDomain.status).toBe(200);
    expect(withEntireDomain.body.warning).toBeUndefined();

    mockCrawl({
      cancelled: false,
      groupStatus: "completed",
      completed: 1,
      originUrl: "https://example.com/docs/intro",
      crawlerOptions: { allowBackwardCrawling: false },
    });

    const withoutEntireDomain = await getStatusResponse();
    expect(withoutEntireDomain.status).toBe(200);
    expect(withoutEntireDomain.body.warning).toEqual(
      expect.stringContaining("crawlEntireDomain=true"),
    );
  });
});
