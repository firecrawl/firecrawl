import express from "express";
import type { ErrorRequestHandler } from "express";
import request from "supertest";
import { vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCrawl: vi.fn(),
  getGroup: vi.fn(),
  addScrapeJobs: vi.fn(),
  addCrawlJobs: vi.fn(),
  lockURLs: vi.fn(),
  finishCrawlKickoff: vi.fn(),
  isBlocked: vi.fn(() => false),
}));

// Keep the test at the controller boundary: remote policy, billing, and queue
// services are independent of the append lifecycle precondition.
vi.mock("../../lib/crawl-redis", () => ({
  getCrawl: mocks.getCrawl,
  addCrawlJobs: mocks.addCrawlJobs,
  lockURLs: mocks.lockURLs,
  finishCrawlKickoff: mocks.finishCrawlKickoff,
  markCrawlActive: vi.fn(),
  saveCrawl: vi.fn(),
}));
vi.mock("../../services/worker/nuq-router", () => ({
  crawlGroup: { getGroup: mocks.getGroup, addGroup: vi.fn() },
  resolveNewGroupBackend: vi.fn().mockResolvedValue("pg"),
}));
vi.mock("../../services/queue-jobs", () => ({
  addScrapeJobs: mocks.addScrapeJobs,
}));
vi.mock("../../service", () => ({
  service: { modules: { blocklist: { isBlocked: mocks.isBlocked } } },
  finalizeResponse: vi.fn(
    (_req: unknown, _kind: unknown, payload: unknown) => payload,
  ),
}));
vi.mock("../../lib/limits", () => ({ resolveJobPriority: vi.fn() }));
vi.mock("../../services/webhook", () => ({
  createWebhookSender: vi.fn(),
  WebhookEvent: { BATCH_SCRAPE_STARTED: "batch_scrape.started" },
}));

import { batchScrapeController as controller } from "../v2/batch-scrape";
import { GroupNotActiveError } from "../../services/worker/nuq-group-error";

const TEAM_ID = "11111111-1111-4111-8111-111111111111";
const BATCH_ID = "22222222-2222-4222-8222-222222222222";

const app = express();
app.use(express.json());
app.post("/batch", (req, res, next) => {
  void controller(
    Object.assign(req, { auth: { team_id: TEAM_ID } }),
    res,
  ).catch(next);
});
const onError = vi.fn<(error: unknown) => void>();
const handleError: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  onError(error);
  res.sendStatus(500);
};
app.use(handleError);

function append() {
  return request(app)
    .post("/batch")
    .send({
      appendToId: BATCH_ID,
      urls: ["https://example.com/new"],
      formats: ["markdown"],
    });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCrawl.mockReset().mockResolvedValue({
    team_id: TEAM_ID,
    createdAt: Date.now(),
    crawlerOptions: null,
    scrapeOptions: {},
    internalOptions: {},
  });
  mocks.getGroup.mockReset().mockResolvedValue({ status: "active" });
});

function expectNoJobs() {
  expect(mocks.addScrapeJobs).not.toHaveBeenCalled();
  expect(mocks.addCrawlJobs).not.toHaveBeenCalled();
  expect(mocks.lockURLs).not.toHaveBeenCalled();
  expect(mocks.finishCrawlKickoff).not.toHaveBeenCalled();
}

describe("v2 batch append lifecycle", () => {
  it.each(["completed", "cancelled"])(
    "rejects a %s group before checking URL policy",
    async status => {
      mocks.getGroup.mockResolvedValue({ status });
      const res = await append();
      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        success: false,
        error: expect.stringMatching(/new batch/i),
      });
      expectNoJobs();
      expect(mocks.isBlocked).not.toHaveBeenCalled();
    },
  );

  it("rejects Redis-cancelled batches while their queue group is still active", async () => {
    mocks.getCrawl.mockResolvedValue({
      team_id: TEAM_ID,
      cancelled: true,
      internalOptions: {},
    });
    const res = await append();
    expect(res.status).toBe(409);
    expectNoJobs();
  });

  it("rejects a batch that finishes while the append request is being prepared", async () => {
    mocks.getGroup
      .mockResolvedValueOnce({ status: "active" })
      .mockResolvedValue({ status: "completed" });
    const res = await append();
    expect(res.status).toBe(409);
    expectNoJobs();
  });

  it("still appends to an active batch", async () => {
    const res = await append();
    expect(res.status).toBe(200);
    expect(mocks.addScrapeJobs).toHaveBeenCalledOnce();
    expect(mocks.addScrapeJobs.mock.calls[0][0][0].data).toMatchObject({
      crawl_id: BATCH_ID,
      url: "https://example.com/new",
    });
    expect(mocks.addScrapeJobs.mock.calls[0][1]).toEqual({
      requireActiveGroup: true,
    });
  });

  it("returns 409 when completion wins after the final precheck", async () => {
    mocks.addScrapeJobs.mockRejectedValueOnce(
      new GroupNotActiveError(BATCH_ID),
    );
    const res = await append();
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      success: false,
      error: expect.stringMatching(/new batch/i),
    });
  });

  it("propagates unrelated enqueue failures", async () => {
    const error = new Error("queue unavailable");
    mocks.addScrapeJobs.mockRejectedValueOnce(error);
    await append().expect(500);
    expect(onError).toHaveBeenCalledWith(error);
  });

  it.each(["missing crawl", "missing group", "another team", "crawl target"])(
    "returns 404 for %s without enqueueing",
    async reason => {
      if (reason === "missing crawl") {
        mocks.getCrawl.mockResolvedValue(null);
      }
      if (reason === "missing group") {
        mocks.getGroup.mockResolvedValue(null);
      }
      if (reason === "another team") {
        mocks.getCrawl.mockResolvedValue({ team_id: "another-team" });
      }
      if (reason === "crawl target") {
        mocks.getCrawl.mockResolvedValue({
          team_id: TEAM_ID,
          crawlerOptions: {},
        });
      }
      const res = await append();
      expect(res.status).toBe(404);
      expectNoJobs();
      expect(mocks.isBlocked).not.toHaveBeenCalled();
    },
  );
});
