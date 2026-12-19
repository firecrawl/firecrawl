import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BaseScrapeOptions } from "../../controllers/v2/types";
import type { ScrapeJobData } from "../../types";
import type { NuQJob } from "./nuq";

type MockSpan = { readonly id?: string };

const mocks = vi.hoisted(() => ({
  concurrentJobDone: vi.fn(async () => undefined),
  pushConcurrencyLimitActiveJob: vi.fn(async () => undefined),
  startWebScraperPipeline: vi.fn(),
  loggerWarn: vi.fn(),
  redisEvictConnection: {
    sadd: vi.fn(async () => 1),
    expire: vi.fn(async () => 1),
    scard: vi.fn(async () => 0),
    set: vi.fn(async () => "OK"),
  },
}));

vi.mock("../../lib/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: mocks.loggerWarn,
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnThis(),
  },
}));

vi.mock("../../lib/concurrency-limit", () => ({
  concurrentJobDone: mocks.concurrentJobDone,
  pushConcurrencyLimitActiveJob: mocks.pushConcurrencyLimitActiveJob,
}));

vi.mock("../../scraper/scrapeURL/lib/cacheableLookup", () => ({
  cacheableLookup: { install: vi.fn() },
}));

vi.mock("../redis", () => ({
  redisEvictConnection: mocks.redisEvictConnection,
  redisCrawlStateConnection: mocks.redisEvictConnection,
  redisCrawlStateFallbackConnection: null,
}));

vi.mock("../../main/runWebScraper", () => ({
  startWebScraperPipeline: mocks.startWebScraperPipeline,
}));

vi.mock("../../controllers/v2/types", () => ({
  getV2RequestSchemas: vi.fn(),
}));

vi.mock("../../lib/crawl-redis", () => ({
  addCrawlJob: vi.fn(),
  addCrawlJobs: vi.fn(),
  addCrawlJobDone: vi.fn(),
  crawlToCrawler: vi.fn(),
  queueCrawlJobDoneRepair: vi.fn(),
  recordRobotsBlocked: vi.fn(),
  finishCrawlKickoff: vi.fn(),
  generateURLPermutations: (url: string) => [new URL(url)],
  getCrawl: vi.fn(),
  lockURL: vi.fn(),
  lockURLsIndividually: vi.fn(),
  normalizeURL: (url: string) => url,
  saveCrawl: vi.fn(),
  setCrawlError: vi.fn(),
}));

vi.mock("../queue-jobs", () => ({
  _addScrapeJobToBullMQ: vi.fn(),
  addScrapeJob: vi.fn(),
  addScrapeJobs: vi.fn(),
}));

vi.mock("../webhook/index", () => ({
  createWebhookSender: vi.fn(async () => null),
  WebhookEvent: {
    CRAWL_STARTED: "crawl.started",
    CRAWL_PAGE: "crawl.page",
    CRAWL_COMPLETED: "crawl.completed",
    BATCH_SCRAPE_PAGE: "batch_scrape.page",
    BATCH_SCRAPE_COMPLETED: "batch_scrape.completed",
  },
}));

vi.mock("../../scraper/WebScraper/crawler", () => ({
  DenialReason: {
    ROBOTS_TXT: "robots",
  },
  WebCrawler: class {},
}));

vi.mock("../../scraper/crawler/sitemap", () => ({
  scrapeSitemap: vi.fn(),
}));

vi.mock("../../lib/otel-tracer", () => ({
  withTraceContextAsync: <T>(_ctx: unknown, fn: () => T): T => fn(),
  withZeroDataRetention: <T>(_zdr: boolean, fn: () => T): T => fn(),
  withSpan: <T>(_name: string, fn: (span: MockSpan) => T): T => fn({}),
  setSpanAttributes: vi.fn(),
}));

import { config } from "../../config";
import { noLimits } from "../../service/defaults";
import { createService, replaceService } from "../../service/service";
import { processJobInternal } from "./scrape-worker";

const defaultScrapeOptions: BaseScrapeOptions = {
  formats: [{ type: "markdown" }],
  onlyMainContent: true,
  onlyCleanContent: false,
  waitFor: 0,
  mobile: false,
  removeBase64Images: true,
  fastMode: false,
  blockAds: true,
  proxy: "auto",
  checkPromptInjection: false,
};

function makeSingleUrlJob(id: string): NuQJob<ScrapeJobData> {
  return {
    id,
    status: "active",
    createdAt: new Date(),
    priority: 0,
    data: {
      mode: "single_urls",
      url: "https://example.com",
      team_id: "team-1",
      zeroDataRetention: false,
      origin: "api",
      v1: false,
      apiKeyId: null,
      scrapeOptions: defaultScrapeOptions,
    },
  };
}

function installLimits(limits: Partial<ReturnType<typeof noLimits>>) {
  replaceService(
    createService(
      {
        modules: {
          limits: {
            ...noLimits(),
            ...limits,
          },
        },
      },
      {
        core: { name: "core" },
        logger: { error: vi.fn() },
      },
    ),
  );
}

describe("scrape-worker extendLockInterval cleanup", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    replaceService(undefined);
    mocks.pushConcurrencyLimitActiveJob.mockResolvedValue(undefined);
    mocks.concurrentJobDone.mockResolvedValue(undefined);
    mocks.startWebScraperPipeline.mockResolvedValue({
      success: true,
      document: {
        markdown: "# Example",
        metadata: {
          url: "https://example.com",
          sourceURL: "https://example.com",
          statusCode: 200,
        },
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    replaceService(undefined);
  });

  it("clears extendLockInterval and skips onJobEnd when limits.onJobStart throws", async () => {
    const onJobStart = vi.fn(async () => {
      throw new Error("Redis unavailable");
    });
    const onJobEnd = vi.fn(async () => undefined);
    installLimits({ onJobStart, onJobEnd });

    await expect(
      processJobInternal(makeSingleUrlJob("job-start-throws")),
    ).rejects.toThrow("Redis unavailable");

    expect(onJobStart).toHaveBeenCalledTimes(1);
    expect(onJobEnd).not.toHaveBeenCalled();
    expect(mocks.concurrentJobDone).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(config.JOB_LOCK_EXTEND_INTERVAL * 5);
    expect(mocks.pushConcurrencyLimitActiveJob).not.toHaveBeenCalled();
  });

  it("clears extendLockInterval even when limits.onJobEnd throws", async () => {
    const onJobStart = vi.fn(async () => undefined);
    const onJobEnd = vi.fn(async () => {
      throw new Error("onJobEnd failed");
    });
    installLimits({ onJobStart, onJobEnd });

    await expect(
      processJobInternal(makeSingleUrlJob("job-end-throws")),
    ).rejects.toThrow("onJobEnd failed");

    expect(onJobStart).toHaveBeenCalledTimes(1);
    expect(onJobEnd).toHaveBeenCalledTimes(1);
    expect(mocks.concurrentJobDone).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(config.JOB_LOCK_EXTEND_INTERVAL * 5);
    expect(mocks.pushConcurrencyLimitActiveJob).not.toHaveBeenCalled();
  });

  it("renews the lock while running, logs renewal errors, and stops once settled", async () => {
    mocks.pushConcurrencyLimitActiveJob.mockRejectedValueOnce(
      new Error("transient redis error"),
    );

    let resolvePipeline!: (value: unknown) => void;
    mocks.startWebScraperPipeline.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolvePipeline = resolve;
        }),
    );

    const onJobStart = vi.fn(async () => undefined);
    const onJobEnd = vi.fn(async () => undefined);
    installLimits({ onJobStart, onJobEnd });

    const jobPromise = processJobInternal(makeSingleUrlJob("job-running"));
    await vi.advanceTimersByTimeAsync(config.JOB_LOCK_EXTEND_INTERVAL * 2);

    expect(mocks.pushConcurrencyLimitActiveJob).toHaveBeenCalledTimes(2);
    expect(mocks.loggerWarn).toHaveBeenCalledWith(
      "Failed to extend job lock",
      expect.objectContaining({ error: expect.any(Error) }),
    );

    resolvePipeline({
      success: true,
      document: {
        markdown: "# Done",
        metadata: {
          url: "https://example.com",
          sourceURL: "https://example.com",
          statusCode: 200,
        },
      },
    });
    await jobPromise;

    expect(onJobEnd).toHaveBeenCalledTimes(1);
    expect(mocks.concurrentJobDone).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(config.JOB_LOCK_EXTEND_INTERVAL * 5);
    expect(mocks.pushConcurrencyLimitActiveJob).toHaveBeenCalledTimes(2);
  });
});
