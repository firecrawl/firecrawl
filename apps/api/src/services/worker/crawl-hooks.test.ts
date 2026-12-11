import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { ErrorRequestHandler } from "express";
import request from "supertest";
import { ZodError } from "zod";
import type { BaseScrapeOptions, TeamFlags } from "../../controllers/v2/types";
import type {
  crawlToCrawler,
  getCrawl,
  saveCrawl,
  StoredCrawl,
} from "../../lib/crawl-redis";
import type { DataPolicy } from "../../service";
import type { ScrapeJobData, ScrapeJobSingleUrls } from "../../types";
import type { NuQJob } from "./nuq";

type MockSpan = { readonly id?: string };

const mocks = vi.hoisted(() => {
  const crawler = {
    robots: { getSitemaps: vi.fn((): Array<string> => []) },
    usOnly: false,
    setBaseUrl: vi.fn(),
    isRobotsAllowed: vi.fn(() => true),
    getRobotsTxt: vi.fn(async () => undefined),
    filterURL: vi.fn(async () => ({ allowed: true })),
    extractLinksFromContent: vi.fn(async (): Promise<Array<string>> => []),
    filterLinks: vi.fn(async (links: Array<string>) => ({
      links,
      robotsBlocked: [] as Array<string>,
      denialReasons: new Map<string, string>(),
    })),
  };

  return {
    crawler,
    getCrawl: vi.fn(),
    crawlToCrawler: vi.fn<
      (...args: Parameters<typeof crawlToCrawler>) => typeof crawler & {
        dataPolicy?: DataPolicy;
        zeroDataRetention?: boolean;
        lockdown?: boolean;
      }
    >(() => crawler),
    lockURL: vi.fn(async () => true),
    lockURLsIndividually: vi.fn(
      async (
        _crawlId: string,
        _sc: unknown,
        entries: Array<{ id: string; url: string }>,
      ) => entries,
    ),
    addCrawlJob: vi.fn(async () => undefined),
    addCrawlJobs: vi.fn(async () => undefined),
    addCrawlJobDone: vi.fn(async () => undefined),
    queueCrawlJobDoneRepair: vi.fn(async () => undefined),
    recordRobotsBlocked: vi.fn(async () => undefined),
    recordThreatBlocked: vi.fn(async () => false),
    finishCrawlKickoff: vi.fn(async () => undefined),
    finishCrawl: vi.fn(async () => undefined),
    getCrawlJobs: vi.fn(async (): Promise<Array<string>> => []),
    getDoneJobsOrderedLength: vi.fn(async () => 0),
    saveCrawl: vi.fn<(id: string, crawl: StoredCrawl) => Promise<void>>(
      async () => undefined,
    ),
    setCrawlError: vi.fn(async () => undefined),
    queryIndexAtSplitLevel: vi.fn(async (): Promise<Array<string>> => []),
    generateURLSplits: vi.fn((url: string) => [url]),
    scrapeSitemap: vi.fn(async () => ({
      urls: [] as Array<{ href: string }>,
      sitemaps: [] as Array<{ href: string }>,
    })),
    startWebScraperPipeline: vi.fn(),
    addScrapeJob: vi.fn(
      async (_data: ScrapeJobSingleUrls, _jobId?: string, _priority?: number) =>
        null,
    ),
    addScrapeJobs: vi.fn(
      async (
        _jobs: Array<{
          jobId: string;
          data: ScrapeJobSingleUrls;
          priority: number;
        }>,
      ) => true,
    ),
    addScrapeJobToBullMQ: vi.fn(async (_data: ScrapeJobData, _id: string) => ({
      id: "sitemap-job",
    })),
    getACUCTeam: vi.fn(async () => ({ flags: null })),
    getJobs: vi.fn(
      async (): Promise<
        Array<{ timestamp: number; returnvalue: unknown }>
      > => [],
    ),
    readRequestCredits: vi.fn(async () => 5),
    readRequestCreditsFromAnalytics: vi.fn(async () => 5),
    logCrawl: vi.fn(async () => undefined),
    logBatchScrape: vi.fn(async () => undefined),
    logScrape: vi.fn(async () => undefined),
    createWebhookSender: vi.fn(async () => null),
    createInAppNotification: vi.fn(async () => true),
    checkUrlsAgainstThreatPolicy: vi.fn(
      async (
        urls: Array<string>,
      ): Promise<{
        allowedUrls: Array<string>;
        blocked: Array<unknown>;
        decisionsByUrl: Map<string, unknown>;
      }> => ({
        allowedUrls: urls,
        blocked: [],
        decisionsByUrl: new Map(),
      }),
    ),
    redisEvictConnection: {
      sadd: vi.fn(async () => 1),
      expire: vi.fn(async () => 1),
      scard: vi.fn(async () => 0),
      set: vi.fn(async (_key: string, _value: string) => "OK"),
      get: vi.fn<(key: string) => Promise<string | null>>(),
    },
  };
});

vi.mock("../../lib/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnThis(),
  },
}));

vi.mock("../../lib/concurrency-limit", () => ({
  concurrentJobDone: vi.fn(async () => undefined),
  pushConcurrencyLimitActiveJob: vi.fn(async () => undefined),
}));

vi.mock("../../scraper/scrapeURL/lib/cacheableLookup", () => ({
  cacheableLookup: { install: vi.fn() },
}));

vi.mock("../../lib/crawl-redis", () => ({
  addCrawlJob: mocks.addCrawlJob,
  addCrawlJobs: mocks.addCrawlJobs,
  addCrawlJobDone: mocks.addCrawlJobDone,
  crawlToCrawler: mocks.crawlToCrawler,
  queueCrawlJobDoneRepair: mocks.queueCrawlJobDoneRepair,
  recordRobotsBlocked: mocks.recordRobotsBlocked,
  recordThreatBlocked: mocks.recordThreatBlocked,
  finishCrawlKickoff: mocks.finishCrawlKickoff,
  finishCrawl: mocks.finishCrawl,
  getCrawlJobs: mocks.getCrawlJobs,
  getDoneJobsOrderedLength: mocks.getDoneJobsOrderedLength,
  isCrawlFinishMarked: vi.fn(async () => false),
  generateURLPermutations: (url: string) => [new URL(url)],
  getCrawl: mocks.getCrawl,
  lockURL: mocks.lockURL,
  lockURLsIndividually: mocks.lockURLsIndividually,
  normalizeURL: (url: string) => url,
  saveCrawl: mocks.saveCrawl,
  setCrawlError: mocks.setCrawlError,
}));

vi.mock("../redis", () => ({
  redisEvictConnection: mocks.redisEvictConnection,
  redisCrawlStateConnection: mocks.redisEvictConnection,
  redisCrawlStateFallbackConnection: null,
}));

vi.mock("../queue-jobs", () => ({
  _addScrapeJobToBullMQ: mocks.addScrapeJobToBullMQ,
  addScrapeJob: mocks.addScrapeJob,
  addScrapeJobs: mocks.addScrapeJobs,
}));

vi.mock("../webhook/index", () => ({
  createWebhookSender: mocks.createWebhookSender,
  WebhookEvent: {
    CRAWL_STARTED: "crawl.started",
    CRAWL_PAGE: "crawl.page",
    CRAWL_COMPLETED: "crawl.completed",
    BATCH_SCRAPE_PAGE: "batch_scrape.page",
    BATCH_SCRAPE_COMPLETED: "batch_scrape.completed",
  },
}));

vi.mock("../../main/runWebScraper", () => ({
  startWebScraperPipeline: mocks.startWebScraperPipeline,
}));

vi.mock("../../scraper/WebScraper/crawler", () => ({
  DenialReason: {
    ROBOTS_TXT: "robots",
  },
  WebCrawler: class {
    readonly dataPolicy;
    readonly zeroDataRetention;
    readonly lockdown;

    constructor({
      dataPolicy,
      zeroDataRetention,
      lockdown,
    }: {
      dataPolicy?: DataPolicy;
      zeroDataRetention?: boolean;
      lockdown?: boolean;
    }) {
      this.dataPolicy = dataPolicy;
      this.zeroDataRetention = zeroDataRetention;
      this.lockdown = lockdown;
    }
  },
}));

vi.mock("../../scraper/crawler/sitemap", () => ({
  scrapeSitemap: mocks.scrapeSitemap,
}));

vi.mock("../../lib/otel-tracer", () => ({
  withTraceContextAsync: <T>(_ctx: unknown, fn: () => T): T => fn(),
  withZeroDataRetention: <T>(_zdr: boolean, fn: () => T): T => fn(),
  withSpan: <T>(_name: string, fn: (span: MockSpan) => T): T => fn({}),
  setSpanAttributes: vi.fn(),
}));

vi.mock("../../controllers/v2/crawl-status", () => ({
  getJobs: mocks.getJobs,
}));

import { requestContext } from "../../lib/request-context";
import { crawlController } from "../../controllers/v2/crawl";
import { buildV2RequestSchemas } from "../../controllers/v2/types";
import { drexLinkFilter } from "../../extensions/drex-link-filter";
import {
  authMiddleware,
  idempotencyMiddleware,
  restrictedOptionsCountryCheck,
  wrap,
} from "../../routes/shared";
import { RateLimiterMode } from "../../types";
import { unrestrictedPolicy } from "../../service/defaults";
import type { CrawlFinished, HookHandlers } from "../../service/hooks";
import { openRequest } from "../../service/http";
import { createService, replaceService } from "../../service/service";
import { finishCrawlSuper } from "./crawl-logic";
import { crawlGroup } from "./nuq-router";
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

function makeNuqJob<T extends ScrapeJobData>(id: string, data: T): NuQJob<T> {
  return {
    id,
    status: "active",
    createdAt: new Date(),
    priority: 0,
    data,
  };
}

function makeFinishData(overrides: {
  team_id: string;
  v1: boolean;
  zeroDataRetention: boolean;
}): ScrapeJobSingleUrls {
  return {
    mode: "single_urls",
    url: "https://example.com",
    origin: "api",
    apiKeyId: null,
    scrapeOptions: defaultScrapeOptions,
    ...overrides,
  };
}

function installHooks(hooks?: HookHandlers) {
  replaceService(
    createService(
      {
        modules: {},
        extensions: hooks ? [{ name: "test-hooks", hooks }] : [],
      },
      {
        core: { name: "core" },
        logger: { error: vi.fn() },
      },
    ),
  );
}

const baseStoredCrawl = () => ({
  originUrl: "https://example.com",
  crawlerOptions: { limit: 100, maxDepth: 5 },
  scrapeOptions: {},
  internalOptions: { zeroDataRetention: false },
  team_id: "team-1",
  createdAt: Date.now(),
  zeroDataRetention: false,
  cancelled: false,
  v1: true,
  ctx: requestContext({ teamId: "team-1", zeroDataRetention: false }),
});

const sendValidationError: ErrorRequestHandler = (
  error: unknown,
  _req,
  res,
  next,
) => {
  if (error instanceof ZodError) {
    res.status(400).json({ details: error.issues });
  } else {
    next(error);
  }
};

describe("crawl lifecycle hooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    replaceService(undefined);
    mocks.crawler.robots.getSitemaps.mockImplementation(() => []);
    mocks.crawler.extractLinksFromContent.mockResolvedValue([]);
    mocks.crawler.filterLinks.mockImplementation(
      async (links: Array<string>) => ({
        links,
        robotsBlocked: [],
        denialReasons: new Map(),
      }),
    );
    mocks.queryIndexAtSplitLevel.mockResolvedValue([]);
    mocks.scrapeSitemap.mockResolvedValue({ urls: [], sitemaps: [] });
    mocks.getDoneJobsOrderedLength.mockResolvedValue(3);
    mocks.getCrawlJobs.mockResolvedValue([]);
    mocks.getJobs.mockResolvedValue([]);
    mocks.checkUrlsAgainstThreatPolicy.mockImplementation(
      async (urls: Array<string>) => ({
        allowedUrls: urls,
        blocked: [],
        decisionsByUrl: new Map(),
      }),
    );
  });

  afterEach(() => {
    replaceService(undefined);
    vi.restoreAllMocks();
  });

  it.each([
    ["with permission", true, false],
    ["without permission", false, false],
    ["with permission and independently forced ZDR", true, true],
  ] as const)(
    "rejects both crawl Safe Mode opt-out spellings %s before admission",
    async (_name, allowBypassSafeMode, forcedZdr) => {
      const flags: TeamFlags = {
        safeMode: true,
        safeModeConfig: { lockdown: true, allowBypassSafeMode },
        ...(forcedZdr && { scrapeZDR: "forced" }),
      };
      const caller = { teamId: "team-1", chunk: { team_id: "team-1", flags } };
      const policy = unrestrictedPolicy();
      const admit = vi.spyOn(policy, "admit");
      const accepted = vi.fn();
      const fetcher = vi.fn<typeof fetch>();
      replaceService(
        createService(
          {
            modules: {
              auth: { authenticate: async () => ({ ok: true, caller }) },
              policy,
            },
            extensions: [
              drexLinkFilter({ apiKey: "fake-key", fetcher }),
              {
                name: "acceptance-probe",
                hooks: { "request.accepted": accepted },
              },
            ],
          },
          {
            core: { name: "core" },
            logger: { error: vi.fn() },
            buildRequestSchemas: buildV2RequestSchemas,
          },
        ),
      );

      const app = express();
      app.use(express.json());
      app.post(
        "/v2/crawl",
        authMiddleware(RateLimiterMode.Crawl),
        restrictedOptionsCountryCheck,
        openRequest("crawl", { authorizeState: { mcpCredits: true } }),
        idempotencyMiddleware,
        wrap(crawlController),
      );
      app.use(sendValidationError);

      for (const [options, path] of [
        [{ safeMode: false }, []],
        [{ scrapeOptions: { safeMode: false } }, ["scrapeOptions"]],
      ] as const) {
        const response = await request(app)
          .post("/v2/crawl")
          .send({
            url: "https://example.com",
            linkFilter: { goal: "drex-rejected-safe-mode-opt-out-marker" },
            ...options,
          });

        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({
          details: [{ code: "unrecognized_keys", path, keys: ["safeMode"] }],
        });
      }
      expect(admit).not.toHaveBeenCalled();
      expect(accepted).not.toHaveBeenCalled();
      expect(mocks.saveCrawl).not.toHaveBeenCalled();
      expect(mocks.addScrapeJobToBullMQ).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it("keeps goals out of forced-ZDR and lockdown crawl records and jobs while filtering ordinary opted-in crawls", async () => {
    const stored = new Map<string, string>();
    const actual = await vi.importActual<{
      crawlToCrawler: typeof crawlToCrawler;
      saveCrawl: typeof saveCrawl;
      getCrawl: typeof getCrawl;
    }>("../../lib/crawl-redis");
    mocks.saveCrawl.mockImplementation(actual.saveCrawl);
    mocks.getCrawl.mockImplementation(actual.getCrawl);
    mocks.redisEvictConnection.set.mockImplementation(async (key, value) => {
      stored.set(key, value);
      return "OK";
    });
    mocks.redisEvictConnection.get.mockImplementation(
      async key => stored.get(key) ?? null,
    );
    vi.spyOn(crawlGroup, "addGroup").mockImplementation(
      async (id, ownerId, ttl = 0) => ({
        id,
        ownerId,
        ttl,
        createdAt: new Date(),
        status: "active",
      }),
    );

    const root = "https://example.com";
    const candidates = [root + "/relevant", root + "/other"];
    const restrictedCrawls: Array<{
      policy: string;
      flags: TeamFlags;
      goal: string;
    }> = [
      {
        policy: "forced-zdr",
        flags: { scrapeZDR: "forced" },
        goal: "drex-forced-retention-synthetic-marker",
      },
      {
        policy: "lockdown",
        flags: {
          safeMode: true,
          safeModeConfig: { lockdown: true, allowBypassSafeMode: true },
        },
        goal: "drex-lockdown-synthetic-marker",
      },
    ];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const { state } = JSON.parse(String(init?.body));
      const firstGoal = state.goal === "find pricing";
      return Response.json({
        answers: {
          link_0: { type: "noul", noul: firstGoal ? 0.8 : 0 },
          link_1: { type: "noul", noul: firstGoal ? 0 : 0.4 },
        },
      });
    });

    replaceService(
      createService(
        {
          modules: {
            auth: {
              async authenticate(req) {
                const flags = restrictedCrawls.find(
                  ({ policy }) => policy === req.get("x-test-policy"),
                )?.flags;
                const caller = {
                  teamId: "team-1",
                  chunk: { team_id: "team-1", flags },
                };
                return { ok: true, caller };
              },
            },
          },
          extensions: [drexLinkFilter({ apiKey: "fake-key", fetcher })],
        },
        {
          core: { name: "core" },
          logger: { error: vi.fn() },
          buildRequestSchemas: buildV2RequestSchemas,
        },
      ),
    );
    const app = express();
    app.use(express.json());
    app.post(
      "/v2/crawl",
      authMiddleware(RateLimiterMode.Crawl),
      openRequest("crawl"),
      crawlController,
    );

    mocks.startWebScraperPipeline.mockResolvedValue({
      success: true,
      document: {
        rawHtml: "<a href='/relevant'>Relevant</a><a href='/other'>Other</a>",
        metadata: { url: root, sourceURL: root, statusCode: 200 },
      },
    });
    mocks.crawler.extractLinksFromContent.mockResolvedValue(candidates);

    try {
      const settings = [
        { goal: "find pricing", threshold: 0.5 },
        { goal: "find docs", threshold: 0.4 },
        undefined,
        { goal: "vendor became disallowed", threshold: 1 },
        ...restrictedCrawls.map(({ goal }) => ({ goal, threshold: 0.5 })),
      ];
      const buildCrawler = (...args: Parameters<typeof crawlToCrawler>) => {
        const { dataPolicy, zeroDataRetention, lockdown } =
          actual.crawlToCrawler(...args);
        return { ...mocks.crawler, dataPolicy, zeroDataRetention, lockdown };
      };
      mocks.crawlToCrawler.mockImplementation(buildCrawler);
      const replies = await Promise.all(
        settings.map(linkFilter =>
          request(app)
            .post("/v2/crawl")
            .set(
              "x-test-policy",
              restrictedCrawls.find(({ goal }) => goal === linkFilter?.goal)
                ?.policy ?? "",
            )
            .send({ url: root, sitemap: "skip", linkFilter }),
        ),
      );
      const restrictedGoals = new Set(restrictedCrawls.map(({ goal }) => goal));
      for (const [index, reply] of replies.entries()) {
        expect(reply.status, JSON.stringify(reply.body)).toBe(200);
        const setting = settings[index];
        const saved = await actual.getCrawl(reply.body.id);
        const kickoff = mocks.addScrapeJobToBullMQ.mock.calls.find(
          ([data]) =>
            data.mode === "kickoff" && data.crawl_id === reply.body.id,
        )?.[0];
        expect(kickoff).toBeDefined();
        const savedJson = stored.get("crawl:" + reply.body.id);
        expect(savedJson).toBeDefined();
        const queuedJson = JSON.stringify(kickoff);
        const restriction = restrictedCrawls.find(
          ({ goal }) => goal === setting?.goal,
        );
        if (restriction) {
          const expected = {
            zeroDataRetention: true,
            ctx: {
              zeroDataRetention: true,
              ...(restriction.policy === "lockdown" && { lockdown: true }),
            },
          };
          expect
            .soft(savedJson, restriction.policy)
            .not.toContain(restriction.goal);
          expect
            .soft(queuedJson, restriction.policy)
            .not.toContain(restriction.goal);
          expect.soft(saved, restriction.policy).toMatchObject(expected);
          expect.soft(kickoff, restriction.policy).toMatchObject(expected);
        } else {
          expect(saved?.ctx?.linkFilter).toEqual(setting);
          if (setting) {
            expect(savedJson).toContain(setting.goal);
            expect(queuedJson).toContain(setting.goal);
          }
        }
      }

      const kickoffJobs = mocks.addScrapeJobToBullMQ.mock.calls.flatMap(
        ([data, id]) =>
          data.mode === "kickoff"
            ? [makeNuqJob(id, structuredClone(data))]
            : [],
      );
      expect(kickoffJobs).toHaveLength(settings.length);
      expect(
        kickoffJobs.every(
          job => !Object.hasOwn(job.data.crawlerOptions ?? {}, "linkFilter"),
        ),
      ).toBe(true);
      mocks.crawlToCrawler.mockClear();
      await Promise.all(kickoffJobs.map(job => processJobInternal(job)));

      const rootJobs = mocks.addScrapeJob.mock.calls.map(([data, id]) =>
        makeNuqJob(String(id), structuredClone(data)),
      );
      expect(rootJobs).toHaveLength(settings.length);
      mocks.crawlToCrawler.mockImplementation((...args) =>
        args[0] === replies[3].body.id
          ? { ...buildCrawler(...args), dataPolicy: { allowedVendors: [] } }
          : buildCrawler(...args),
      );
      mocks.addScrapeJob.mockClear();
      await Promise.all(rootJobs.map(job => processJobInternal(job)));
      const queued = (id: string) =>
        mocks.addScrapeJob.mock.calls
          .map(([job]) => job)
          .filter(job => job.crawl_id === id)
          .map(job => job.url);
      expect(queued(replies[0].body.id)).toEqual([candidates[0]]);
      expect(queued(replies[1].body.id)).toEqual([candidates[1]]);
      expect(queued(replies[2].body.id)).toEqual(candidates);
      expect(queued(replies[3].body.id)).toEqual(candidates);
      const lockdownId = replies[settings.length - 1].body.id;
      const workerLockdown = mocks.crawlToCrawler.mock.calls.findIndex(
        ([id]) => id === lockdownId,
      );
      expect(mocks.crawlToCrawler.mock.results[workerLockdown]).toMatchObject({
        type: "return",
        value: { lockdown: true, zeroDataRetention: true },
      });
      expect(fetcher).toHaveBeenCalledTimes(2);
      for (const [_, init] of fetcher.mock.calls) {
        for (const goal of restrictedGoals) {
          expect(String(init?.body)).not.toContain(goal);
        }
      }
    } finally {
      mocks.getCrawl.mockReset();
      mocks.crawlToCrawler.mockImplementation(() => mocks.crawler);
      mocks.saveCrawl.mockReset().mockResolvedValue(undefined);
      mocks.redisEvictConnection.set.mockReset().mockResolvedValue("OK");
      mocks.redisEvictConnection.get.mockReset();
    }
  });

  it("keeps all candidates when the stored request denies Drex and the live crawler allows it", async () => {
    const { crawlToCrawler: buildCrawler } = await vi.importActual<{
      crawlToCrawler: typeof crawlToCrawler;
    }>("../../lib/crawl-redis");
    const base = baseStoredCrawl();
    const saved = {
      ...base,
      scrapeOptions: defaultScrapeOptions,
      internalOptions: {
        ...base.internalOptions,
        teamId: base.team_id,
        orgId: null,
      },
    } satisfies StoredCrawl;
    const ctx = {
      ...saved.ctx,
      linkFilter: { goal: "find pricing", threshold: 0.5 },
      dataPolicy: { allowedVendors: ["openai", "anthropic"] },
    };
    const livePolicy = { allowedVendors: ["openai", "nace"] };
    const liveCrawler = buildCrawler(
      "crawl-policy",
      { ...saved, ctx },
      undefined,
      saved.originUrl,
      saved.crawlerOptions,
      livePolicy,
    );
    const lookupTeam = vi.fn(async () => ({ dataPolicy: livePolicy }));
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({
        answers: {
          link_0: { type: "noul", noul: 1 },
          link_1: { type: "noul", noul: 0 },
        },
      }),
    );
    const observeLinks = vi.fn();
    replaceService(
      createService(
        {
          modules: {
            auth: {
              authenticate: vi.fn(),
              lookupTeam,
            },
          },
          extensions: [
            drexLinkFilter({ apiKey: "fake-key", fetcher }),
            {
              name: "observe-links",
              hooks: {
                "crawl.links": (links, info) => {
                  observeLinks(links, info);
                  return links;
                },
              },
            },
          ],
        },
        { core: { name: "core" }, logger: { error: vi.fn() } },
      ),
    );
    const candidates = [
      saved.originUrl + "/relevant",
      saved.originUrl + "/other",
    ];
    mocks.getCrawl.mockResolvedValue({ ...saved, ctx });
    mocks.crawlToCrawler.mockImplementationOnce(() => ({
      ...mocks.crawler,
      dataPolicy: liveCrawler.dataPolicy,
    }));
    mocks.crawler.extractLinksFromContent.mockResolvedValue(candidates);
    mocks.startWebScraperPipeline.mockResolvedValue({
      success: true,
      document: {
        rawHtml: "<a href='/relevant'>Relevant</a><a href='/other'>Other</a>",
        metadata: {
          url: saved.originUrl,
          sourceURL: saved.originUrl,
          statusCode: 200,
        },
      },
    });

    await processJobInternal(
      makeNuqJob("scrape-policy", {
        ...makeFinishData({
          team_id: ctx.teamId,
          v1: true,
          zeroDataRetention: false,
        }),
        crawl_id: "crawl-policy",
        crawlerOptions: saved.crawlerOptions,
        ctx: structuredClone(ctx),
      }),
    );

    expect(lookupTeam).toHaveBeenCalledWith(ctx.teamId);
    expect(liveCrawler.dataPolicy).toEqual(livePolicy);
    expect(mocks.crawlToCrawler.mock.calls[0]?.[5]).toEqual(livePolicy);
    expect(fetcher).not.toHaveBeenCalled();
    expect(mocks.addScrapeJob.mock.calls.map(([job]) => job.url)).toEqual(
      candidates,
    );
    expect(observeLinks).toHaveBeenCalledWith(
      candidates,
      expect.objectContaining({
        ctx: expect.objectContaining({
          dataPolicy: { allowedVendors: ["openai"] },
        }),
      }),
    );
  });

  it("runs crawl.kickoff then crawl.links in order and transforms enqueued kickoff URLs", async () => {
    const order: Array<string> = [];
    installHooks({
      "crawl.kickoff": (urls, info) => {
        order.push(`kickoff:${info.id}:${info.url}:${info.ctx.teamId}`);
        return [
          ...urls,
          "https://example.com/seeded-keep",
          "https://example.com/seeded-drop",
        ];
      },
      "crawl.links": (links, info) => {
        order.push(`links:${info.id}:${info.from}`);
        return links.filter(url => !url.endsWith("-drop"));
      },
    });

    mocks.getCrawl.mockResolvedValue(baseStoredCrawl());

    const kickoffJob = makeNuqJob("kickoff-1", {
      mode: "kickoff",
      url: "https://example.com",
      crawl_id: "crawl-1",
      team_id: "team-1",
      zeroDataRetention: false,
      origin: "api",
      v1: true,
      apiKeyId: 1,
      crawlerOptions: { limit: 100 },
      scrapeOptions: defaultScrapeOptions,
      ctx: requestContext({ teamId: "team-1", zeroDataRetention: false }),
    });

    await processJobInternal(kickoffJob);

    expect(order).toEqual([
      "kickoff:crawl-1:https://example.com:team-1",
      "links:crawl-1:https://example.com",
    ]);
    expect(mocks.addScrapeJobs).toHaveBeenCalledTimes(1);
    const queuedUrls = mocks.addScrapeJobs.mock.calls[0][0].map(
      job => job.data.url,
    );
    expect(queuedUrls).toEqual(["https://example.com/seeded-keep"]);
  });

  it("transforms sitemap links through crawl.links with sitemapUrl as from", async () => {
    const seenFrom: Array<string> = [];
    installHooks({
      "crawl.links": (links, info) => {
        seenFrom.push(`${info.id}:${info.from}`);
        return links.filter(url => url.includes("/keep"));
      },
    });

    mocks.getCrawl.mockResolvedValue(baseStoredCrawl());
    mocks.scrapeSitemap.mockResolvedValue({
      urls: [
        { href: "https://example.com/keep" },
        { href: "https://example.com/blocked" },
      ],
      sitemaps: [],
    });

    const sitemapJob = makeNuqJob("sitemap-1", {
      mode: "kickoff_sitemap",
      crawl_id: "crawl-2",
      sitemapUrl: "https://example.com/sitemap.xml",
      team_id: "team-1",
      zeroDataRetention: false,
      origin: "api",
      v1: true,
      apiKeyId: 1,
      ctx: requestContext({ teamId: "team-1", zeroDataRetention: false }),
    });

    await processJobInternal(sitemapJob);

    expect(seenFrom).toEqual(["crawl-2:https://example.com/sitemap.xml"]);
    expect(mocks.addScrapeJobs).toHaveBeenCalledTimes(1);
    const queuedUrls = mocks.addScrapeJobs.mock.calls[0][0].map(
      job => job.data.url,
    );
    expect(queuedUrls).toEqual(["https://example.com/keep"]);
  });

  it("transforms page-discovered links through crawl.links during single_urls crawl scrapes", async () => {
    const seen: Array<{ id: string; from: string; count: number }> = [];
    installHooks({
      "crawl.links": (links, info) => {
        seen.push({ id: info.id, from: info.from, count: links.length });
        return links.filter(url => url !== "https://example.com/skip");
      },
    });

    mocks.getCrawl.mockResolvedValue(baseStoredCrawl());
    mocks.startWebScraperPipeline.mockResolvedValue({
      success: true,
      document: {
        markdown: "# Hello",
        rawHtml: "<a href='/next'>Next</a><a href='/skip'>Skip</a>",
        metadata: {
          url: "https://example.com/page",
          sourceURL: "https://example.com/page",
          statusCode: 200,
        },
      },
    });
    mocks.crawler.extractLinksFromContent.mockResolvedValue([
      "https://example.com/next",
      "https://example.com/skip",
    ]);

    const scrapeJob = makeNuqJob("scrape-1", {
      mode: "single_urls",
      url: "https://example.com/page",
      crawl_id: "crawl-3",
      team_id: "team-1",
      zeroDataRetention: false,
      origin: "api",
      v1: true,
      apiKeyId: 1,
      crawlerOptions: { limit: 100 },
      scrapeOptions: defaultScrapeOptions,
      ctx: requestContext({ teamId: "team-1", zeroDataRetention: false }),
    });

    await processJobInternal(scrapeJob);

    expect(seen).toEqual([
      { id: "crawl-3", from: "https://example.com/page", count: 2 },
    ]);
    expect(mocks.addScrapeJob).toHaveBeenCalledTimes(1);
    expect(mocks.addScrapeJob.mock.calls[0][0].url).toBe(
      "https://example.com/next",
    );
  });

  it("revalidates hook-added crawl.links URLs against crawler scope before queueing", async () => {
    installHooks({
      "crawl.links": links => [
        ...links,
        "https://out-of-scope.example.org/nope",
        "https://example.com/safe-added",
      ],
    });

    mocks.getCrawl.mockResolvedValue({
      ...baseStoredCrawl(),
      internalOptions: {
        zeroDataRetention: false,
      },
    });
    mocks.scrapeSitemap.mockResolvedValue({
      urls: [{ href: "https://example.com/from-sitemap" }],
      sitemaps: [],
    });
    mocks.crawler.filterLinks.mockImplementation(
      async (links: Array<string>) => ({
        links: links.filter(url => url.startsWith("https://example.com/")),
        robotsBlocked: [],
        denialReasons: new Map(),
      }),
    );

    const sitemapJob = makeNuqJob("sitemap-revalidate", {
      mode: "kickoff_sitemap",
      crawl_id: "crawl-revalidate",
      sitemapUrl: "https://example.com/sitemap.xml",
      team_id: "team-1",
      zeroDataRetention: false,
      origin: "api",
      v1: true,
      apiKeyId: 1,
      ctx: requestContext({ teamId: "team-1", zeroDataRetention: false }),
    });

    await processJobInternal(sitemapJob);

    expect(mocks.addScrapeJobs).toHaveBeenCalledTimes(1);
    expect(mocks.addScrapeJobs.mock.calls[0][0].map(j => j.data.url)).toEqual([
      "https://example.com/from-sitemap",
      "https://example.com/safe-added",
    ]);
  });

  it("awaits crawl.finished for both crawl and batchScrape (v1 and v0) and propagates rejections", async () => {
    const events: Array<CrawlFinished> = [];
    installHooks({
      "crawl.finished": async event => {
        events.push(event);
      },
    });

    // v1 crawl with shed job.data (ZDR)
    mocks.getCrawl.mockResolvedValueOnce({
      ...baseStoredCrawl(),
      zeroDataRetention: true,
      ctx: requestContext({ teamId: "team-1", zeroDataRetention: true }),
      cancelled: false,
      v1: true,
    });
    mocks.getDoneJobsOrderedLength.mockResolvedValueOnce(4);

    await finishCrawlSuper({
      id: "fin-1",
      groupId: "crawl-v1",
      data: null,
    });

    // v0 batch scrape
    mocks.getCrawl.mockResolvedValueOnce({
      ...baseStoredCrawl(),
      crawlerOptions: null,
      cancelled: true,
      v1: false,
    });
    mocks.getCrawlJobs.mockResolvedValueOnce(["child-1"]);
    mocks.getJobs.mockResolvedValueOnce([
      { timestamp: 1, returnvalue: { markdown: "doc", metadata: {} } },
    ]);

    await finishCrawlSuper({
      id: "fin-2",
      groupId: "batch-v0",
      data: makeFinishData({
        team_id: "team-1",
        v1: false,
        zeroDataRetention: false,
      }),
    });

    expect(events).toEqual([
      expect.objectContaining({
        id: "crawl-v1",
        kind: "crawl",
        ctx: expect.objectContaining({
          teamId: "team-1",
          zeroDataRetention: true,
        }),
        completed: 4,
        cancelled: false,
      }),
      expect.objectContaining({
        id: "batch-v0",
        kind: "batchScrape",
        ctx: expect.objectContaining({
          teamId: "team-1",
          zeroDataRetention: false,
        }),
        completed: 1,
        cancelled: true,
      }),
    ]);

    // Handler rejection propagates (await semantics)
    installHooks({
      "crawl.finished": async () => {
        throw new Error("finalize hook failed");
      },
    });
    mocks.getCrawl.mockResolvedValueOnce(baseStoredCrawl());
    await expect(
      finishCrawlSuper({
        id: "fin-3",
        groupId: "crawl-err",
        data: makeFinishData({
          team_id: "team-1",
          v1: true,
          zeroDataRetention: false,
        }),
      }),
    ).rejects.toThrow("finalize hook failed");
  });

  it("leaves crawl kickoff, sitemap, page discovery, and finalization unchanged with no service or no handlers", async () => {
    mocks.getCrawl.mockResolvedValue(baseStoredCrawl());

    const kickoffJob = makeNuqJob("kickoff-plain", {
      mode: "kickoff",
      url: "https://example.com",
      crawl_id: "crawl-plain",
      team_id: "team-1",
      zeroDataRetention: false,
      origin: "api",
      v1: true,
      apiKeyId: 1,
      crawlerOptions: { limit: 100 },
      scrapeOptions: defaultScrapeOptions,
    });

    await processJobInternal(kickoffJob);
    expect(mocks.addScrapeJobs).not.toHaveBeenCalled();

    mocks.scrapeSitemap.mockResolvedValue({
      urls: [{ href: "https://example.com/sitemap-plain" }],
      sitemaps: [],
    });
    const sitemapJob = makeNuqJob("sitemap-plain", {
      mode: "kickoff_sitemap",
      crawl_id: "crawl-plain",
      sitemapUrl: "https://example.com/sitemap.xml",
      team_id: "team-1",
      zeroDataRetention: false,
      origin: "api",
      v1: true,
      apiKeyId: 1,
    });
    await processJobInternal(sitemapJob);
    expect(mocks.addScrapeJobs.mock.calls[0][0].map(j => j.data.url)).toEqual([
      "https://example.com/sitemap-plain",
    ]);

    installHooks();
    mocks.startWebScraperPipeline.mockResolvedValue({
      success: true,
      document: {
        markdown: "# Plain",
        rawHtml: "<a href='/discovered'>Discovered</a>",
        metadata: {
          url: "https://example.com/page",
          sourceURL: "https://example.com/page",
          statusCode: 200,
        },
      },
    });
    mocks.crawler.extractLinksFromContent.mockResolvedValue([
      "https://example.com/discovered",
    ]);
    await processJobInternal(
      makeNuqJob("scrape-plain", {
        mode: "single_urls",
        url: "https://example.com/page",
        crawl_id: "crawl-plain",
        team_id: "team-1",
        zeroDataRetention: false,
        origin: "api",
        v1: true,
        apiKeyId: 1,
        crawlerOptions: { limit: 100 },
        scrapeOptions: defaultScrapeOptions,
      }),
    );
    expect(mocks.addScrapeJob).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: "https://example.com/discovered" }),
      expect.any(String),
      expect.any(Number),
    );

    await expect(
      finishCrawlSuper({
        id: "fin-plain",
        groupId: "crawl-plain",
        data: makeFinishData({
          team_id: "team-1",
          v1: true,
          zeroDataRetention: false,
        }),
      }),
    ).resolves.toBeUndefined();
  });

  it("strips non-route section anchors before validating source and redirected crawl URLs", async () => {
    installHooks();
    mocks.getCrawl.mockResolvedValue({
      ...baseStoredCrawl(),
      originUrl: "https://example.com/tutorial/commands/",
    });
    mocks.startWebScraperPipeline.mockResolvedValueOnce({
      success: true,
      document: {
        markdown: "# Commands",
        rawHtml: "<h1>Commands</h1>",
        metadata: {
          url: "https://example.com/tutorial/commands/#decorator-details",
          sourceURL: "https://example.com/tutorial/commands/",
          statusCode: 200,
        },
      },
    });

    await processJobInternal(
      makeNuqJob("scrape-source-hash", {
        mode: "single_urls",
        url: "https://example.com/tutorial/commands/",
        crawl_id: "crawl-hash-1",
        team_id: "team-1",
        zeroDataRetention: false,
        origin: "api",
        v1: true,
        apiKeyId: 1,
        isCrawlSourceScrape: true,
        crawlerOptions: { limit: 15 },
        scrapeOptions: defaultScrapeOptions,
      }),
    );

    expect(mocks.crawler.filterLinks).toHaveBeenCalledWith(
      ["https://example.com/tutorial/commands/"],
      1,
      5,
      false,
      false,
      true,
    );

    mocks.crawler.filterURL.mockClear();
    mocks.crawler.isRobotsAllowed.mockClear();
    mocks.startWebScraperPipeline.mockResolvedValueOnce({
      success: true,
      document: {
        markdown: "# New Target",
        rawHtml: "<h1>New Target</h1>",
        metadata: {
          url: "https://example.com/tutorial/commands/new/#section",
          sourceURL: "https://example.com/tutorial/commands/old/",
          statusCode: 200,
        },
      },
    });

    await processJobInternal(
      makeNuqJob("scrape-redirect-hash", {
        mode: "single_urls",
        url: "https://example.com/tutorial/commands/old/",
        crawl_id: "crawl-hash-1",
        team_id: "team-1",
        zeroDataRetention: false,
        origin: "api",
        v1: true,
        apiKeyId: 1,
        crawlerOptions: { limit: 15 },
        scrapeOptions: defaultScrapeOptions,
      }),
    );

    expect(mocks.crawler.isRobotsAllowed).toHaveBeenCalledWith(
      "https://example.com/tutorial/commands/new/",
    );
    expect(mocks.crawler.filterURL).toHaveBeenCalledWith(
      "https://example.com/tutorial/commands/new/",
      "https://example.com/tutorial/commands/old/",
    );
  });

  it("skips sitemap fetches and child sitemaps once the crawl is cancelled or at limit", async () => {
    mocks.getCrawl.mockResolvedValue({
      ...baseStoredCrawl(),
      cancelled: true,
    });
    await processJobInternal(
      makeNuqJob("sitemap-cancelled", {
        mode: "kickoff_sitemap",
        crawl_id: "crawl-cancelled",
        sitemapUrl: "https://example.com/sitemap.xml",
        team_id: "team-1",
        zeroDataRetention: false,
        origin: "api",
        v1: true,
        apiKeyId: 1,
      }),
    );
    expect(mocks.scrapeSitemap).not.toHaveBeenCalled();

    mocks.getCrawl.mockResolvedValue({
      ...baseStoredCrawl(),
      crawlerOptions: { limit: 5, maxDepth: 5 },
    });
    mocks.redisEvictConnection.scard.mockResolvedValueOnce(5);
    await processJobInternal(
      makeNuqJob("sitemap-at-limit", {
        mode: "kickoff_sitemap",
        crawl_id: "crawl-at-limit",
        sitemapUrl: "https://example.com/sitemap.xml",
        team_id: "team-1",
        zeroDataRetention: false,
        origin: "api",
        v1: true,
        apiKeyId: 1,
      }),
    );
    expect(mocks.scrapeSitemap).not.toHaveBeenCalled();

    mocks.redisEvictConnection.scard
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(5);
    mocks.scrapeSitemap.mockResolvedValueOnce({
      urls: [{ href: "https://example.com/a" }],
      sitemaps: [{ href: "https://example.com/sitemap-2.xml" }],
    });
    await processJobInternal(
      makeNuqJob("sitemap-fills-limit", {
        mode: "kickoff_sitemap",
        crawl_id: "crawl-fills-limit",
        sitemapUrl: "https://example.com/sitemap.xml",
        team_id: "team-1",
        zeroDataRetention: false,
        origin: "api",
        v1: true,
        apiKeyId: 1,
      }),
    );
    expect(mocks.scrapeSitemap).toHaveBeenCalledTimes(1);
    expect(mocks.addScrapeJobToBullMQ).not.toHaveBeenCalled();

    mocks.scrapeSitemap.mockClear();
    mocks.addScrapeJobs.mockClear();
    mocks.addScrapeJobToBullMQ.mockClear();
    mocks.getCrawl
      .mockResolvedValueOnce({
        ...baseStoredCrawl(),
        cancelled: false,
      })
      .mockResolvedValueOnce({
        ...baseStoredCrawl(),
        cancelled: true,
      });
    mocks.redisEvictConnection.scard.mockResolvedValueOnce(0);
    mocks.scrapeSitemap.mockResolvedValueOnce({
      urls: [{ href: "https://example.com/after-cancel" }],
      sitemaps: [{ href: "https://example.com/sitemap-after-cancel.xml" }],
    });
    await processJobInternal(
      makeNuqJob("sitemap-cancelled-mid-fetch", {
        mode: "kickoff_sitemap",
        crawl_id: "crawl-cancelled-mid-fetch",
        sitemapUrl: "https://example.com/sitemap.xml",
        team_id: "team-1",
        zeroDataRetention: false,
        origin: "api",
        v1: true,
        apiKeyId: 1,
      }),
    );
    expect(mocks.scrapeSitemap).toHaveBeenCalledTimes(1);
    expect(mocks.addScrapeJobs).not.toHaveBeenCalled();
    expect(mocks.addScrapeJobToBullMQ).not.toHaveBeenCalled();
  });
});
