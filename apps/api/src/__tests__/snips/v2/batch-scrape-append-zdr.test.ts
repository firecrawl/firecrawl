import express from "express";
import request from "supertest";
import type { getCrawl } from "../../../lib/crawl-redis";
import type { addScrapeJobs } from "../../../services/queue-jobs";
import type { crawlGroup } from "../../../services/worker/nuq-router";

const mocks = vi.hoisted(() => ({
  addScrapeJobs: vi.fn<typeof addScrapeJobs>(),
  getCrawl: vi.fn(),
}));

vi.mock("../../../services/queue-jobs", async importOriginal => ({
  ...(await importOriginal<{ addScrapeJobs: typeof addScrapeJobs }>()),
  addScrapeJobs: mocks.addScrapeJobs,
}));
vi.mock("../../../lib/crawl-redis", async importOriginal => ({
  ...(await importOriginal<{ getCrawl: typeof getCrawl }>()),
  getCrawl: mocks.getCrawl,
  saveCrawl: vi.fn(),
  markCrawlActive: vi.fn(),
  finishCrawlKickoff: vi.fn(),
  lockURLs: vi.fn().mockResolvedValue(true),
  addCrawlJobs: vi.fn(),
}));
vi.mock("../../../services/worker/nuq-router", async importOriginal => ({
  ...(await importOriginal<{ crawlGroup: typeof crawlGroup }>()),
  crawlGroup: { addGroup: vi.fn() },
  resolveNewGroupBackend: vi.fn().mockResolvedValue(undefined),
}));

import { batchScrapeController } from "../../../controllers/v2/batch-scrape";
import { createService, replaceService } from "../../../service/service";

const appendToId = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

function storedBatch(zeroDataRetention: boolean) {
  return {
    team_id: "team-1",
    crawlerOptions: null,
    scrapeOptions: {},
    internalOptions: { teamId: "team-1", zeroDataRetention },
    createdAt: Date.now(),
    zeroDataRetention,
  };
}

async function append(zeroDataRetention: boolean) {
  const app = express();
  app.use(express.json());
  app.post("/v2/batch/scrape", async (req, res) => {
    const authedReq = Object.assign(req, {
      auth: { team_id: "team-1" },
      requestBlocklistChecked: true,
    });
    await batchScrapeController(authedReq, res);
  });
  return await request(app)
    .post("/v2/batch/scrape")
    .set("Host", "api.test")
    .send({
      urls: ["https://open.example/a"],
      appendToId,
      zeroDataRetention,
    });
}

describe("v2 batch scrape append zero data retention", () => {
  beforeAll(() => {
    replaceService(
      createService(
        { modules: {} },
        { core: { name: "core" }, logger: { error: vi.fn() } },
      ),
    );
  });

  afterAll(() => {
    replaceService(undefined);
  });

  beforeEach(() => {
    mocks.addScrapeJobs.mockReset();
    mocks.getCrawl.mockReset();
  });

  it("rejects a zero data retention append onto a batch that retains data", async () => {
    mocks.getCrawl.mockResolvedValue(storedBatch(false));

    const res = await append(true);

    expect(res.status).toBe(400);
    expect(mocks.addScrapeJobs).not.toHaveBeenCalled();
  });

  it.each([
    ["top-level and internal flags", storedBatch(true)],
    [
      "stored context only",
      {
        ...storedBatch(false),
        ctx: { teamId: "team-1", zeroDataRetention: true },
      },
    ],
  ])(
    "keeps zero data retention on jobs appended to a batch flagged by its %s",
    async (_, target) => {
      mocks.getCrawl.mockResolvedValue(target);

      const res = await append(false);

      expect(res.status).toBe(200);
      expect(mocks.addScrapeJobs).toHaveBeenCalledTimes(1);
      const [jobs] = mocks.addScrapeJobs.mock.calls[0];
      expect(jobs[0].data).toMatchObject({
        zeroDataRetention: true,
        ctx: { zeroDataRetention: true },
        internalOptions: {
          zeroDataRetention: true,
          ctx: { zeroDataRetention: true },
        },
      });
    },
  );
});
