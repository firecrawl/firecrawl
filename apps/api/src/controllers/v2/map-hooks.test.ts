import express from "express";
import type { Response } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { resolveRedirects as resolveRedirectsFn } from "../../lib/validateUrl";
import { resolveRedirects } from "../../lib/validateUrl";
import type { BillingModule, BlocklistModule } from "../../service/modules";
import { UnsupportedSiteError } from "../../lib/error";
import { UNSUPPORTED_SITE_MESSAGE } from "../../lib/strings";
import { noBlocklist } from "../../service/defaults";

const mocks = vi.hoisted(() => {
  const crawler = {
    getRobotsTxt: vi.fn(async (..._args: Array<unknown>) => ""),
    importRobotsTxt: vi.fn(),
    isRobotsAllowed: vi.fn((_target: string) => true),
    isFile: vi.fn((_pathname: string) => false),
    tryGetSitemap: vi.fn<
      (
        cb: (urls: Array<string>) => void,
        fromMap?: boolean,
        onlySitemap?: boolean,
        timeout?: number,
        abort?: AbortSignal,
        mock?: string,
        maxAge?: number,
        urlTransform?: (url: string) => string,
      ) => Promise<number>
    >(async () => 0),
  };

  return {
    crawler,
    warn: vi.fn(),
    scrapeURL: vi.fn(),
    dnsLookup: vi.fn(async () => ({ address: "93.184.216.34", family: 4 })),
    billingCharge: vi.fn<BillingModule["charge"]>(async () => undefined),
    loggerInfo: vi.fn(),
  };
});

vi.mock("node:dns/promises", () => ({
  lookup: mocks.dnsLookup,
}));

vi.mock("../../lib/logger", () => ({
  logger: {
    info: mocks.loggerInfo,
    warn: mocks.warn,
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnThis(),
  },
}));

vi.mock("../../lib/crawl-redis", () => ({
  crawlToCrawler: vi.fn(() => mocks.crawler),
}));

vi.mock("../../lib/validateUrl", async importOriginal => {
  const actual = await importOriginal<{
    resolveRedirects: typeof resolveRedirectsFn;
  }>();
  return {
    ...actual,
    resolveRedirects: vi.fn(async (url: string) => url),
  };
});

vi.mock("../../scraper/scrapeURL", () => ({ scrapeURL: mocks.scrapeURL }));

import { config } from "../../config";
import { crawlToCrawler } from "../../lib/crawl-redis";
import { jsonRecordSchema } from "../../lib/json-types";
import type { JsonObject } from "../../lib/json-types";
import {
  applyMapCollectHook,
  applyMapFilterHook,
  getMapResults,
} from "../../lib/map-utils";
import { requestContext } from "../../lib/request-context";
import type { HookHandlers, ResponsePayload } from "../../service/hooks";
import { createService, replaceService } from "../../service/service";
import { getIgnoredMapCrawlOptions, mapController } from "./map";
import type { MapResponse } from "./types";

const originalPlaywrightUrl = config.PLAYWRIGHT_MICROSERVICE_URL;

function installHooks(
  hooks?: HookHandlers | Array<HookHandlers>,
  report = vi.fn(),
  blocklist?: BlocklistModule,
) {
  const extensions = hooks
    ? (Array.isArray(hooks) ? hooks : [hooks]).map((h, i) => ({
        name: `test-hooks-${i}`,
        hooks: h,
      }))
    : [];
  replaceService(
    createService(
      {
        modules: {
          billing: {
            authorize: async () => ({ ok: true }),
            charge: mocks.billingCharge,
          },
          blocklist: blocklist ?? noBlocklist(),
        },
        extensions,
      },
      {
        core: { name: "core" },
        logger: { error: report },
      },
    ),
  );
  return report;
}

async function postMap(body: JsonObject): Promise<{
  status: number;
  body: JsonObject;
  headers: Record<string, string | undefined>;
}> {
  let captured: unknown;
  const app = express();
  app.use(express.json());
  app.post(
    "/v2/map",
    async (req, res: Response<MapResponse | ResponsePayload>) => {
      const originalJson = res.json.bind(res);
      res.json = (payload: MapResponse | ResponsePayload) => {
        captured = payload;
        originalJson(payload);
        return res;
      };
      const authedReq = Object.assign(req, {
        auth: { team_id: "team-map-1" },
        acuc: {
          api_key: "test-key",
          api_key_id: 9,
          team_id: "team-map-1",
          org_id: "org-1",
          flags: null,
          concurrency_limit: 10,
          rate_limit_multiplier: 1,
          is_paid_plan: false,
        },
      });
      await mapController(authedReq, res);
    },
  );
  const response = await request(app).post("/v2/map").send(body);
  return {
    status: response.status,
    body: jsonRecordSchema.parse(captured),
    headers: response.headers,
  };
}

describe("map lifecycle hooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    replaceService(undefined);
    vi.mocked(resolveRedirects).mockImplementation(async (url: string) => url);
    mocks.crawler.tryGetSitemap.mockResolvedValue(0);
  });

  afterEach(() => {
    replaceService(undefined);
    Reflect.set(config, "PLAYWRIGHT_MICROSERVICE_URL", originalPlaywrightUrl);
    mocks.crawler.isRobotsAllowed.mockReturnValue(true);
    mocks.crawler.isFile.mockReturnValue(false);
  });

  it.each(["aborted", "completed", "failed"])(
    "handles %s map work across client disconnects",
    async outcome => {
      let jsonCalled = false;
      let activeRes: Response<MapResponse | ResponsePayload> | undefined;
      const error = new Error("map filter failed");
      const finished = vi.fn();
      const disconnectClient = () => {
        if (activeRes) {
          Object.defineProperty(activeRes, "destroyed", {
            value: true,
            configurable: true,
          });
          activeRes.emit("close");
        }
      };

      if (outcome === "completed") {
        mocks.billingCharge.mockImplementationOnce(async () => {
          disconnectClient();
          return undefined;
        });
      }

      installHooks({
        "map.filter": docs => {
          if (outcome === "aborted") {
            disconnectClient();
            return docs;
          }
          if (outcome === "failed") {
            disconnectClient();
            throw error;
          }
          return docs;
        },
        "map.finished": finished,
      });

      const app = express();
      app.use(express.json());
      app.post(
        "/v2/map",
        async (req, res: Response<MapResponse | ResponsePayload>) => {
          activeRes = res;
          const originalJson = res.json.bind(res);
          res.json = (payload: MapResponse | ResponsePayload) => {
            jsonCalled = true;
            return originalJson(payload);
          };
          const authedReq = Object.assign(req, {
            auth: { team_id: "team-map-1" },
            acuc: {
              api_key: "test-key",
              api_key_id: 9,
              team_id: "team-map-1",
              org_id: "org-1",
              flags: null,
              concurrency_limit: 10,
              rate_limit_multiplier: 1,
              is_paid_plan: false,
            },
          });
          await mapController(authedReq, res);
          if (!res.headersSent) {
            res.socket?.destroy();
          }
        },
      );
      await request(app)
        .post("/v2/map")
        .send({ url: "https://example.com", sitemap: "skip" })
        .catch(() => undefined);

      expect(jsonCalled).toBe(false);
      if (outcome === "completed") {
        expect(mocks.billingCharge).toHaveBeenCalledTimes(1);
        expect(finished).toHaveBeenCalledTimes(1);
      } else if (outcome === "aborted") {
        expect(mocks.billingCharge).not.toHaveBeenCalled();
        expect(finished).not.toHaveBeenCalled();
      } else {
        expect(mocks.warn).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ error }),
        );
        expect(mocks.billingCharge).not.toHaveBeenCalled();
        expect(finished).not.toHaveBeenCalled();
      }
    },
  );

  it("keeps start-page discovery on the requested origin for hosts without a registrable domain", async () => {
    const url = "https://catalog:8443/";
    mocks.scrapeURL.mockResolvedValueOnce({
      success: true,
      document: {
        metadata: { statusCode: 200, contentType: "text/html", url },
        links: [url + "guide", "https://catalog:9443/other"],
      },
    });
    const result = await getMapResults({
      url,
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(result.mapResults.map(link => link.url)).toEqual([url + "guide"]);
    expect(mocks.crawler.getRobotsTxt).toHaveBeenCalledTimes(1);
  });

  it("runs map.collect before map.finished, transforms URLs while keeping metadata, and slices to limit", async () => {
    const order: Array<string> = [];
    let finishedId: string | undefined;
    installHooks([
      {
        "map.collect": (urls, info) => {
          info.documents?.set("https://example.com/keep", {
            url: "https://example.com/keep",
            title: "Keep Title",
            description: "Keep Desc",
          });
          info.documents?.set("https://example.com/drop", {
            url: "https://example.com/drop",
            title: "Drop Title",
            description: "Drop Desc",
          });
          return [
            ...urls,
            "https://example.com/keep",
            "https://example.com/drop",
          ];
        },
      },
      {
        "map.collect": (urls, info) => {
          order.push(
            `collect:${info.ctx.teamId}:${info.url}:${info.limit}:${urls.length}`,
          );
          return [
            ...urls.filter(u => !u.endsWith("/drop")),
            "https://example.com/added-1",
            "https://example.com/added-2",
          ];
        },
        "map.finished": event => {
          order.push(`finished:${event.ctx.teamId}:${event.urls}`);
          finishedId = event.id;
        },
      },
    ]);

    const { status, body } = await postMap({
      url: "https://example.com",
      limit: 2,
      sitemap: "skip",
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(finishedId).toBe(body.id);
    expect(body.links).toEqual([
      {
        url: "https://example.com/keep",
        title: "Keep Title",
        description: "Keep Desc",
      },
      {
        url: "https://example.com/added-1",
      },
    ]);
    expect(order).toEqual([
      "collect:team-map-1:https://example.com:2:2",
      "finished:team-map-1:2",
    ]);
  });

  it("forwards map.collect state to billing.charge and isolates map.finished observer errors", async () => {
    const finished: Array<number> = [];
    const report = installHooks([
      {
        "map.collect": urls => [
          ...urls,
          "https://example.com/safe-1",
          "https://blocked.example/malware",
        ],
        "map.finished": event => {
          finished.push(event.urls);
          throw new Error("observer failed");
        },
      },
      {
        "map.collect": (urls, info) => {
          if (info.state) {
            info.state.threatDecisions = urls.map(url => ({
              allowed: !url.includes("blocked.example"),
            }));
          }
          return urls.filter(url => !url.includes("blocked.example"));
        },
      },
    ]);

    const { status, body } = await postMap({ url: "https://example.com" });

    expect(status).toBe(200);
    expect(body.links).toEqual([{ url: "https://example.com/safe-1" }]);
    expect(mocks.billingCharge).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "map",
        urls: 1,
        ctx: expect.objectContaining({
          teamId: "team-map-1",
          orgId: "org-1",
          apiKeyId: 9,
        }),
        state: expect.objectContaining({
          threatDecisions: [{ allowed: true }, { allowed: false }],
        }),
      }),
    );
    expect(finished).toEqual([1]);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("propagates map.collect errors and preserves identical output when unregistered", async () => {
    mocks.crawler.tryGetSitemap.mockImplementation(
      async (cb: (urls: Array<string>) => void) => {
        cb(["https://example.com/a"]);
        return 1;
      },
    );

    const withoutService = await getMapResults({
      url: "https://example.com",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
    });

    installHooks();
    const withoutHandlers = await getMapResults({
      url: "https://example.com",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
    });

    expect(withoutHandlers.mapResults).toEqual(withoutService.mapResults);

    installHooks({
      "map.collect": async () => {
        throw new Error("map vetoed");
      },
    });

    await expect(
      getMapResults({
        url: "https://example.com",
        limit: 5,
        teamId: "team-map-1",
        flags: null,
        crawlerOptions: { sitemap: "include" },
      }),
    ).rejects.toThrow("map vetoed");
  });

  it("reapplies map scope constraints to map.collect additions and preserves titled duplicates", async () => {
    installHooks([
      {
        "map.collect": (urls, info) => {
          info.documents?.set("https://example.com/docs/intro", {
            url: "https://example.com/docs/intro",
            title: "Intro",
          });
          return [...urls, "https://example.com/docs/intro"];
        },
      },
      {
        "map.collect": () => [
          "https://example.com/docs/intro/",
          "https://example.com/docs/guide?ref=1",
          "https://other.com/docs/external",
          "https://sub.example.com/docs/sub",
          "https://example.com/blog/post",
          "javascript:alert(1)",
        ],
      },
    ]);

    const scoped = await getMapResults({
      url: "https://example.com/docs",
      limit: 5,
      includeSubdomains: false,
      filterByPath: true,
      allowExternalLinks: false,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "skip", ignoreQueryParameters: true },
    });

    expect(scoped.mapResults).toEqual([
      { url: "https://example.com/docs/intro", title: "Intro" },
      { url: "https://example.com/docs/guide" },
    ]);

    installHooks({
      "map.collect": urls => urls,
    });

    const deduped = await applyMapCollectHook(
      [
        { url: "https://example.com/dup" },
        { url: "https://example.com/dup", title: "Titled" },
      ],
      {
        ctx: requestContext({
          teamId: "team-map-1",
          zeroDataRetention: false,
        }),
        url: "https://example.com",
        limit: 5,
      },
    );

    expect(deduped).toEqual([
      { url: "https://example.com/dup", title: "Titled" },
    ]);
  });

  it("runs map.filter after scope and limit slicing, supports skipDiscovery, and runs direct applyMapFilterHook", async () => {
    const seenByFilter: Array<Array<string>> = [];
    const collectSpy = vi.fn((urls: Array<string>) => [
      ...urls,
      "https://example.com/docs/a",
      "https://example.com/docs/b",
      "https://example.com/docs/c",
      "https://other.com/docs/out-of-scope",
    ]);
    installHooks({
      "map.collect": collectSpy,
      "map.filter": (docs, info) => {
        seenByFilter.push(docs.map(d => d.url));
        if (info.state) {
          info.state.filtered = true;
        }
        return docs.filter(d => !d.url.endsWith("/b"));
      },
    });

    const res = await getMapResults({
      url: "https://example.com/docs",
      limit: 2,
      includeSubdomains: false,
      filterByPath: true,
      allowExternalLinks: false,
      teamId: "team-map-filter",
      flags: null,
      crawlerOptions: { sitemap: "skip" },
    });

    expect(seenByFilter[0]).toEqual([
      "https://example.com/docs/a",
      "https://example.com/docs/b",
    ]);
    expect(res.mapResults).toEqual([{ url: "https://example.com/docs/a" }]);
    expect(res.state).toEqual({ filtered: true });

    collectSpy.mockClear();
    const skipped = await applyMapCollectHook(
      [
        { url: "https://example.com/docs/a" },
        { url: "https://example.com/docs/b" },
      ],
      {
        ctx: requestContext({
          teamId: "team-map-filter",
          zeroDataRetention: false,
        }),
        url: "https://example.com/docs",
        limit: 5,
        state: { skipDiscovery: true },
      },
    );
    expect(collectSpy).not.toHaveBeenCalled();
    expect(skipped).toEqual([{ url: "https://example.com/docs/a" }]);

    const direct = await applyMapFilterHook(
      [
        { url: "https://example.com/docs/a", title: "A" },
        { url: "https://example.com/docs/b", title: "B" },
      ],
      {
        ctx: requestContext({
          teamId: "team-map-filter",
          zeroDataRetention: false,
        }),
        url: "https://example.com/docs",
        limit: 5,
      },
    );
    expect(direct).toEqual([{ url: "https://example.com/docs/a", title: "A" }]);
  });

  it("refuses cross-domain redirects to blocked hosts before fetching robots or sitemaps", async () => {
    vi.mocked(resolveRedirects).mockResolvedValueOnce(
      "https://blocked.example/landing",
    );
    const isBlocked = vi.fn((url: string) => url.includes("blocked.example"));
    const collectSpy = vi.fn((urls: Array<string>) => urls);
    const finishedSpy = vi.fn();

    installHooks(
      {
        "map.collect": collectSpy,
        "map.finished": finishedSpy,
      },
      vi.fn(),
      { ...noBlocklist(), isBlocked },
    );

    const { status, body } = await postMap({
      url: "https://redirect.example/start",
      origin: "api",
    });

    expect(status).toBe(403);
    expect(body).toEqual({
      success: false,
      code: "UNSUPPORTED_SITE",
      error: UNSUPPORTED_SITE_MESSAGE,
      jobId: expect.any(String),
    });
    expect(isBlocked).toHaveBeenCalledWith(
      "https://blocked.example/landing",
      expect.objectContaining({
        teamId: "team-map-1",
        orgId: "org-1",
        zeroDataRetention: false,
      }),
      { origin: "api" },
    );
    expect(mocks.crawler.getRobotsTxt).not.toHaveBeenCalled();
    expect(mocks.crawler.tryGetSitemap).not.toHaveBeenCalled();
    expect(collectSpy).not.toHaveBeenCalled();
    expect(finishedSpy).not.toHaveBeenCalled();
    expect(mocks.billingCharge).not.toHaveBeenCalled();
  });

  it("checks both the resolved URL and the hostname-rewritten URL against the blocklist", async () => {
    vi.mocked(resolveRedirects).mockResolvedValueOnce(
      "https://blocked.example/exempt",
    );
    const isBlocked = vi.fn(
      (url: string) =>
        url.includes("blocked.example") && !url.includes("/exempt"),
    );

    installHooks(undefined, vi.fn(), { ...noBlocklist(), isBlocked });

    await expect(
      getMapResults({
        url: "https://redirect.example/private",
        limit: 5,
        teamId: "team-map-1",
        orgId: "org-1",
        origin: "sdk",
        flags: null,
        crawlerOptions: { sitemap: "include" },
      }),
    ).rejects.toBeInstanceOf(UnsupportedSiteError);

    expect(isBlocked).toHaveBeenNthCalledWith(
      1,
      "https://blocked.example/exempt",
      expect.objectContaining({ teamId: "team-map-1", orgId: "org-1" }),
      { origin: "sdk" },
    );
    expect(isBlocked).toHaveBeenNthCalledWith(
      2,
      "https://blocked.example/private",
      expect.objectContaining({ teamId: "team-map-1", orgId: "org-1" }),
      { origin: "sdk" },
    );
    expect(mocks.crawler.getRobotsTxt).not.toHaveBeenCalled();
    expect(mocks.crawler.tryGetSitemap).not.toHaveBeenCalled();
  });

  it("allows redirects to non-blocked hosts and maps the redirected host", async () => {
    vi.mocked(resolveRedirects).mockResolvedValueOnce(
      "https://target.example/home",
    );
    const isBlocked = vi.fn((url: string) => url.includes("blocked.example"));
    mocks.crawler.tryGetSitemap.mockImplementation(
      async (cb: (urls: Array<string>) => void) => {
        cb(["https://target.example/docs/page"]);
        return 1;
      },
    );

    installHooks(undefined, vi.fn(), { ...noBlocklist(), isBlocked });

    const { status, body } = await postMap({
      url: "https://redirect.example/docs",
      sitemap: "include",
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.links).toEqual([{ url: "https://target.example/docs/page" }]);
    expect(isBlocked).toHaveBeenCalledWith(
      "https://target.example/home",
      expect.objectContaining({ teamId: "team-map-1", orgId: "org-1" }),
      { origin: "api" },
    );
    expect(mocks.crawler.getRobotsTxt).toHaveBeenCalledTimes(1);
    expect(mocks.crawler.tryGetSitemap).toHaveBeenCalledTimes(1);
  });

  it("recovers full subpath URLs under the redirected canonical host when sitemap locs still reference the original host", async () => {
    vi.mocked(resolveRedirects).mockResolvedValueOnce(
      "https://docs.polars.io/user-guide/transformations/",
    );
    mocks.crawler.tryGetSitemap.mockImplementation(
      async (cb: (urls: Array<string>) => void) => {
        cb([
          "https://docs.pola.rs/user-guide/transformations/",
          "https://docs.pola.rs/user-guide/transformations/joins/",
          "https://docs.pola.rs/user-guide/transformations/concatenation/",
          "https://docs.pola.rs/user-guide/transformations/pivot/",
          "https://docs.pola.rs/user-guide/transformations/unpivot/",
          "https://docs.pola.rs/user-guide/transformations/time-series/parsing/",
          "https://docs.pola.rs/user-guide/installation/",
          "https://docs.nanook.pola.rs/user-guide/transformations/sibling/",
          "https://unrelated.example/user-guide/transformations/external/",
        ]);
        return 9;
      },
    );

    installHooks({
      "map.collect": (urls, info) => {
        expect(info.url).toBe(
          "https://docs.polars.io/user-guide/transformations/",
        );
        info.documents?.set(
          "https://docs.polars.io/user-guide/transformations",
          {
            url: "https://docs.polars.io/user-guide/transformations",
            title: "Transformations - Polars user guide",
          },
        );
        info.documents?.set(
          "https://docs.polars.io/user-guide/transformations/pivot",
          {
            url: "https://docs.polars.io/user-guide/transformations/pivot",
            title: "Pivots - Polars user guide",
          },
        );
        return [
          "https://docs.polars.io/user-guide/transformations",
          "https://docs.pola.rs/user-guide/transformations/pivot/",
          ...urls,
        ];
      },
    });

    const { status, body } = await postMap({
      url: "https://docs.pola.rs/user-guide/transformations/",
      sitemap: "include",
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    const sitemapUrlTransform = mocks.crawler.tryGetSitemap.mock.calls[0]?.[7];
    expect(sitemapUrlTransform).toBeTypeOf("function");
    expect(
      sitemapUrlTransform?.(
        "https://docs.pola.rs/user-guide/transformations/joins/",
      ),
    ).toBe("https://docs.polars.io/user-guide/transformations/joins/");
    expect(
      sitemapUrlTransform?.(
        "https://docs.nanook.pola.rs/user-guide/transformations/sibling/",
      ),
    ).toBe("https://docs.nanook.pola.rs/user-guide/transformations/sibling/");
    expect(body.links).toEqual([
      {
        url: "https://docs.polars.io/user-guide/transformations",
        title: "Transformations - Polars user guide",
      },
      {
        url: "https://docs.polars.io/user-guide/transformations/pivot",
        title: "Pivots - Polars user guide",
      },
      {
        url: "https://docs.polars.io/user-guide/transformations/joins",
      },
      {
        url: "https://docs.polars.io/user-guide/transformations/concatenation",
      },
      {
        url: "https://docs.polars.io/user-guide/transformations/unpivot",
      },
      {
        url: "https://docs.polars.io/user-guide/transformations/time-series/parsing",
      },
    ]);
  });

  it("recovers original-host sitemap locs under the redirected canonical host in sitemap-only mode", async () => {
    vi.mocked(resolveRedirects).mockResolvedValueOnce(
      "https://docs.polars.io/user-guide/transformations/",
    );
    mocks.crawler.tryGetSitemap.mockImplementation(
      async (cb: (urls: Array<string>) => void) => {
        cb([
          "https://docs.pola.rs/user-guide/transformations/",
          "https://docs.pola.rs/user-guide/transformations/joins/",
          "https://docs.pola.rs/user-guide/transformations/pivot/",
          "https://docs.pola.rs/user-guide/installation/",
        ]);
        return 4;
      },
    );

    installHooks();

    const { status, body } = await postMap({
      url: "https://docs.pola.rs/user-guide/transformations/",
      sitemap: "only",
    });

    expect(status).toBe(200);
    expect(body.links).toEqual([
      { url: "https://docs.polars.io/user-guide/transformations" },
      { url: "https://docs.polars.io/user-guide/transformations/joins" },
      { url: "https://docs.polars.io/user-guide/transformations/pivot" },
    ]);
  });

  it("ignores cross-host redirects targeting private IP literals in getMapResults", async () => {
    vi.mocked(resolveRedirects).mockResolvedValueOnce(
      "http://127.0.0.1/user-guide/",
    );
    mocks.crawler.tryGetSitemap.mockImplementation(
      async (cb: (urls: Array<string>) => void) => {
        cb(["https://public.example/user-guide/intro"]);
        return 1;
      },
    );

    installHooks();

    const { status, body } = await postMap({
      url: "https://public.example/user-guide/",
      sitemap: "include",
    });

    expect(status).toBe(200);
    expect(body.links).toEqual([
      { url: "https://public.example/user-guide/intro" },
    ]);
    const storedCrawl = vi.mocked(crawlToCrawler).mock.calls[0]?.[1];
    expect(storedCrawl?.originUrl).toBe("https://public.example/user-guide/");
  });

  it("does not alias same-domain subdomain redirects or rewrite apex URLs", async () => {
    vi.mocked(resolveRedirects).mockResolvedValueOnce(
      "https://en.example.com/",
    );
    mocks.crawler.tryGetSitemap.mockImplementation(
      async (cb: (urls: Array<string>) => void) => {
        cb([
          "https://example.com/pricing",
          "https://docs.example.com/guide",
          "https://en.example.com/home",
        ]);
        return 3;
      },
    );

    installHooks();

    const { status, body } = await postMap({
      url: "https://example.com/",
      sitemap: "include",
    });

    expect(status).toBe(200);
    expect(body.links).toEqual([
      { url: "https://example.com/pricing" },
      { url: "https://docs.example.com/guide" },
      { url: "https://en.example.com/home" },
    ]);
    expect(mocks.crawler.tryGetSitemap.mock.calls[0]?.[7]).toBeUndefined();
  });

  it("reports sitemapFound per sitemap mode and never applies maxDiscoveryDepth", async () => {
    installHooks();
    mocks.crawler.tryGetSitemap.mockImplementation(
      async (cb: (urls: Array<string>) => void) => {
        cb(["https://example.com/docs/page"]);
        return 1;
      },
    );

    const found = await postMap({
      url: "https://example.com",
      sitemap: "include",
      maxDiscoveryDepth: 0,
    });

    expect(found.status).toBe(200);
    expect(found.body.sitemapFound).toBe(true);
    expect(found.body.links).toEqual([
      { url: "https://example.com/docs/page" },
    ]);
    expect(found.body.warning).toEqual(
      expect.stringContaining(
        "remove them from the request: maxDiscoveryDepth.",
      ),
    );
    const storedCrawl = vi.mocked(crawlToCrawler).mock.calls[0]?.[1];
    expect(storedCrawl?.crawlerOptions?.maxDiscoveryDepth).toBeUndefined();

    mocks.crawler.tryGetSitemap.mockResolvedValue(0);
    const missing = await postMap({
      url: "https://example.com",
      sitemap: "only",
    });

    expect(missing.status).toBe(200);
    expect(missing.body.sitemapFound).toBe(false);
    expect(missing.body.links).toEqual([]);

    const emptyInclude = await postMap({
      url: "https://example.com",
      sitemap: "include",
    });

    expect(emptyInclude.status).toBe(200);
    expect(emptyInclude.body.sitemapFound).toBe(false);

    const skipped = await postMap({
      url: "https://example.com",
      sitemap: "skip",
    });

    expect(skipped.status).toBe(200);
    expect(skipped.body).not.toHaveProperty("sitemapFound");
  });

  it("omits sitemapFound for index-only lockdown requests", async () => {
    installHooks();
    mocks.crawler.tryGetSitemap.mockResolvedValue(1);
    const ctx = {
      ...requestContext({ teamId: "team-map-1", zeroDataRetention: false }),
      lockdown: true,
    };

    const include = await getMapResults({
      url: "https://example.com",
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      ctx,
    });

    expect(include).not.toHaveProperty("sitemapFound");
    expect(mocks.crawler.tryGetSitemap).not.toHaveBeenCalled();

    const only = await getMapResults({
      url: "https://example.com",
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "only" },
      ctx,
    });

    expect(only).not.toHaveProperty("sitemapFound");
  });

  it("refuses same-domain redirects when the resolved URL is blocked", async () => {
    vi.mocked(resolveRedirects).mockResolvedValueOnce(
      "https://blocked.example.com/restricted",
    );
    const isBlocked = vi.fn((url: string) =>
      url.includes("blocked.example.com"),
    );

    installHooks(undefined, vi.fn(), { ...noBlocklist(), isBlocked });

    await expect(
      getMapResults({
        url: "https://example.com/start",
        limit: 5,
        teamId: "team-map-1",
        orgId: "org-1",
        flags: null,
        crawlerOptions: { sitemap: "include" },
      }),
    ).rejects.toBeInstanceOf(UnsupportedSiteError);

    expect(isBlocked).toHaveBeenCalledTimes(1);
    expect(isBlocked).toHaveBeenCalledWith(
      "https://blocked.example.com/restricted",
      expect.objectContaining({ teamId: "team-map-1", orgId: "org-1" }),
      { origin: null },
    );
    expect(mocks.crawler.getRobotsTxt).not.toHaveBeenCalled();
    expect(mocks.crawler.tryGetSitemap).not.toHaveBeenCalled();
  });

  it("skips post-redirect blocklist check when resolvedUrl only differs by canonical root slash", async () => {
    vi.mocked(resolveRedirects).mockResolvedValueOnce("https://example.com/");
    const isBlocked = vi.fn(() => false);

    installHooks(undefined, vi.fn(), { ...noBlocklist(), isBlocked });

    const { status, body } = await postMap({
      url: "https://example.com",
      sitemap: "skip",
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(isBlocked).not.toHaveBeenCalled();
  });

  describe("subpath exact-host prioritization and shadow/enforce mode", () => {
    const originalMode = process.env.MAP_SUBPATH_EXACT_HOST_MODE;

    afterEach(() => {
      if (originalMode === undefined) {
        delete process.env.MAP_SUBPATH_EXACT_HOST_MODE;
      } else {
        process.env.MAP_SUBPATH_EXACT_HOST_MODE = originalMode;
      }
    });

    it("prioritizes exact-host URLs before limit slicing and logs shape-only shadow telemetry by default", async () => {
      delete process.env.MAP_SUBPATH_EXACT_HOST_MODE;
      installHooks({
        "map.collect": () => [
          "https://es.example.com/changes/a",
          "https://ko.example.com/changes/b",
          "https://example.com/changes/a",
          "https://example.com/changes/b",
        ],
      });

      const { status, body } = await postMap({
        url: "https://example.com/changes/",
        limit: 3,
        sitemap: "skip",
      });

      expect(status).toBe(200);
      expect(body.links).toEqual([
        { url: "https://example.com/changes/a" },
        { url: "https://example.com/changes/b" },
        { url: "https://es.example.com/changes/a" },
      ]);

      const shadowCalls = mocks.loggerInfo.mock.calls.filter(
        c => c[0] === "map_subpath_exact_host_shadow",
      );
      expect(shadowCalls).toHaveLength(1);
      expect(shadowCalls[0]?.[1]).toEqual({
        canonicalLog: "map_subpath_exact_host_shadow",
        mode: "shadow",
        total_before_limit: 4,
        exact_host_before_limit: 2,
        subdomain_before_limit: 2,
        returned_count: 3,
        returned_exact_host_count: 2,
        returned_subdomain_count: 1,
        would_return_count: 2,
        limit: 3,
        has_search: false,
      });
    });

    it("excludes cross-subdomain URLs on implicit subpath maps in enforce mode while honoring explicit includeSubdomains", async () => {
      process.env.MAP_SUBPATH_EXACT_HOST_MODE = "enforce";
      const seenIncludeSubdomains: Array<boolean | undefined> = [];
      installHooks({
        "map.collect": (_urls, info) => {
          seenIncludeSubdomains.push(info.includeSubdomains);
          return [
            "https://es.example.com/changes/a",
            "https://example.com/changes/a",
            "https://ja.example.com/changes/b",
            "https://example.com/changes/b",
          ];
        },
      });

      const implicit = await postMap({
        url: "https://example.com/changes/",
        sitemap: "skip",
      });
      expect(implicit.status).toBe(200);
      expect(implicit.body.links).toEqual([
        { url: "https://example.com/changes/a" },
        { url: "https://example.com/changes/b" },
      ]);
      expect(seenIncludeSubdomains[0]).toBe(false);

      const explicit = await postMap({
        url: "https://example.com/changes/",
        includeSubdomains: true,
        sitemap: "skip",
      });
      expect(explicit.status).toBe(200);
      expect(explicit.body.links).toEqual([
        { url: "https://example.com/changes/a" },
        { url: "https://example.com/changes/b" },
        { url: "https://es.example.com/changes/a" },
        { url: "https://ja.example.com/changes/b" },
      ]);
      expect(seenIncludeSubdomains[1]).toBe(true);

      const rootUrl = await postMap({
        url: "https://example.com/",
        sitemap: "skip",
      });
      expect(rootUrl.status).toBe(200);
      expect(rootUrl.body.links).toEqual([
        { url: "https://example.com/changes/a" },
        { url: "https://example.com/changes/b" },
        { url: "https://es.example.com/changes/a" },
        { url: "https://ja.example.com/changes/b" },
      ]);
      expect(seenIncludeSubdomains[2]).toBe(true);
    });

    it("does not emit shadow telemetry when mode is off or includeSubdomains is explicit", async () => {
      process.env.MAP_SUBPATH_EXACT_HOST_MODE = "shadow";
      installHooks({
        "map.collect": () => [
          "https://es.example.com/changes/a",
          "https://example.com/changes/a",
        ],
      });

      await postMap({
        url: "https://example.com/changes/",
        includeSubdomains: true,
        sitemap: "skip",
      });

      process.env.MAP_SUBPATH_EXACT_HOST_MODE = "off";
      await postMap({
        url: "https://example.com/changes/",
        sitemap: "skip",
      });

      const shadowCalls = mocks.loggerInfo.mock.calls.filter(
        c => c[0] === "map_subpath_exact_host_shadow",
      );
      expect(shadowCalls).toHaveLength(0);
    });

    it("logs shadow telemetry and enforces subpath scoping without map.collect hooks", async () => {
      mocks.crawler.tryGetSitemap.mockImplementation(
        async (cb: (urls: Array<string>) => void) => {
          cb([
            "https://es.example.com/changes/a",
            "https://example.com/changes/a",
          ]);
          return 2;
        },
      );

      delete process.env.MAP_SUBPATH_EXACT_HOST_MODE;
      const shadowRes = await getMapResults({
        url: "https://example.com/changes/",
        limit: 5,
        teamId: "team-map-1",
        flags: null,
        crawlerOptions: { sitemap: "include" },
      });

      expect(shadowRes.mapResults).toEqual([
        { url: "https://example.com/changes/a" },
        { url: "https://es.example.com/changes/a" },
      ]);
      const shadowCalls = mocks.loggerInfo.mock.calls.filter(
        c => c[0] === "map_subpath_exact_host_shadow",
      );
      expect(shadowCalls).toHaveLength(1);

      process.env.MAP_SUBPATH_EXACT_HOST_MODE = "enforce";
      const enforceRes = await getMapResults({
        url: "https://example.com/changes/",
        limit: 5,
        teamId: "team-map-1",
        flags: null,
        crawlerOptions: { sitemap: "include" },
      });

      expect(enforceRes.mapResults).toEqual([
        { url: "https://example.com/changes/a" },
      ]);
    });

    it("prioritizes matching exact-host URLs ahead of higher-scoring subdomains on searched maps without burying subdomain matches behind non-matches", async () => {
      process.env.MAP_SUBPATH_EXACT_HOST_MODE = "off";
      installHooks({
        "map.collect": () => [
          "https://v8.example.com/changes/v8-hook",
          "https://example.com/changes/hook",
          "https://example.com/changes/unrelated",
          "https://blog.example.com/changes/blog-only",
        ],
      });

      const searched = await postMap({
        url: "https://example.com/changes/",
        search: "v8 hook",
        limit: 2,
        sitemap: "skip",
      });

      expect(searched.status).toBe(200);
      expect(searched.body.links).toEqual([
        { url: "https://example.com/changes/hook" },
        { url: "https://v8.example.com/changes/v8-hook" },
      ]);

      const subdomainOnlyMatch = await postMap({
        url: "https://example.com/changes/",
        search: "blog-only",
        limit: 2,
        sitemap: "skip",
      });

      expect(subdomainOnlyMatch.status).toBe(200);
      expect(subdomainOnlyMatch.body.links).toEqual([
        { url: "https://blog.example.com/changes/blog-only" },
        { url: "https://example.com/changes/hook" },
      ]);
    });

    it("warns and logs ignoredCrawlOptions when crawl-only options are passed to /v2/map", async () => {
      let ignoredCrawlOptions: ReadonlyArray<string> | undefined;
      installHooks({
        "map.finished": event => {
          ignoredCrawlOptions = event.options?.ignoredCrawlOptions;
        },
      });

      const res = await postMap({
        url: "https://example.com/some/path",
        sitemap: "skip",
        includePaths: ["^/blog/.*"],
        delay: 1,
      });

      expect(res.status).toBe(200);
      expect(res.body.warning).toEqual(
        expect.stringContaining(
          "have no effect on /map, so remove them from the request: includePaths, delay.",
        ),
      );
      expect(res.body.warning).toEqual(expect.stringContaining("base domain"));
      expect(ignoredCrawlOptions).toEqual(["includePaths", "delay"]);

      ignoredCrawlOptions = undefined;
      const clean = await postMap({
        url: "https://example.com",
        sitemap: "skip",
      });
      expect(clean.status).toBe(200);
      expect(clean.body.warning).toBeUndefined();
      expect(ignoredCrawlOptions).toBeUndefined();

      ignoredCrawlOptions = undefined;
      let capturedParsedFallback: unknown;
      const parsedApp = express();
      parsedApp.use(express.json());
      parsedApp.post(
        "/v2/map",
        async (req, res: Response<MapResponse | ResponsePayload>) => {
          const originalJson = res.json.bind(res);
          res.json = (payload: MapResponse | ResponsePayload) => {
            capturedParsedFallback = payload;
            originalJson(payload);
            return res;
          };
          const authedReq = Object.assign(req, {
            auth: { team_id: "team-map-1" },
            ctx: { teamId: "team-map-1", zeroDataRetention: false },
          });
          await mapController(authedReq, res);
        },
      );
      const parsedRes = await request(parsedApp).post("/v2/map").send({
        url: "https://example.com",
        origin: "api",
        integration: null,
        includeSubdomains: true,
        ignoreQueryParameters: true,
        sitemap: "skip",
        limit: 5000,
        filterByPath: true,
        includePaths: [],
        excludePaths: [],
        regexOnFullURL: false,
        deduplicateSimilarURLs: true,
        ignoreRobotsTxt: false,
        allowExternalLinks: false,
        allowSubdomains: false,
      });
      expect(parsedRes.status).toBe(200);
      expect(
        jsonRecordSchema.parse(capturedParsedFallback).warning,
      ).toBeUndefined();
      expect(ignoredCrawlOptions).toBeUndefined();
    });

    it("getIgnoredMapCrawlOptions handles non-objects, undefined values, prototype properties, and excludes robotsUserAgent", () => {
      expect(getIgnoredMapCrawlOptions(null)).toBeUndefined();
      expect(getIgnoredMapCrawlOptions(undefined)).toBeUndefined();
      expect(getIgnoredMapCrawlOptions("string")).toBeUndefined();
      expect(getIgnoredMapCrawlOptions(["includePaths"])).toBeUndefined();
      expect(
        getIgnoredMapCrawlOptions({
          includePaths: undefined,
          robotsUserAgent: "CustomBot/1.0",
        }),
      ).toBeUndefined();

      const inherited: unknown = Object.create({
        includePaths: ["^/blog/.*"],
        delay: 1,
      });
      expect(getIgnoredMapCrawlOptions(inherited)).toBeUndefined();

      expect(
        getIgnoredMapCrawlOptions({
          includePaths: ["^/blog/.*"],
          robotsUserAgent: "CustomBot/1.0",
          delay: 1,
        }),
      ).toEqual(["includePaths", "delay"]);
    });
  });

  it("retries WAF 403 start-page fetches with Playwright while keeping 404 single-attempt", async () => {
    Reflect.set(
      config,
      "PLAYWRIGHT_MICROSERVICE_URL",
      "http://playwright.local/scrape",
    );

    mocks.scrapeURL
      .mockResolvedValueOnce({
        success: true,
        document: {
          metadata: {
            statusCode: 403,
            contentType: "text/html",
            url: "https://waf.example.com/",
          },
          rawHtml: "<html><title>Attention Required!</title></html>",
          links: [],
        },
      })
      .mockResolvedValueOnce({
        success: true,
        document: {
          metadata: {
            statusCode: 200,
            contentType: "text/html",
            url: "https://waf.example.com/",
          },
          rawHtml:
            "<html><body><a href='https://waf.example.com/pricing'>Pricing</a></body></html>",
          links: [
            "https://waf.example.com/pricing",
            "https://waf.example.com/cdn-cgi/l/email-protection",
          ],
        },
      });

    installHooks();
    const { status, body, headers } = await postMap({
      url: "https://waf.example.com",
    });

    expect(mocks.scrapeURL).toHaveBeenCalledTimes(2);
    expect(
      mocks.scrapeURL.mock.calls[0]?.[2]?.headers?.["User-Agent"],
    ).toContain("Mozilla/5.0");
    expect(mocks.scrapeURL.mock.calls[0]?.[3]?.forceEngine).toBe("fetch");
    expect(
      mocks.scrapeURL.mock.calls[1]?.[2]?.headers?.["User-Agent"],
    ).toBeUndefined();
    expect(mocks.scrapeURL.mock.calls[1]?.[3]?.forceEngine).toBe("playwright");

    expect(status).toBe(200);
    expect(body.links).toEqual([{ url: "https://waf.example.com/pricing" }]);
    expect(headers["x-firecrawl-map-outcome"]).toBe("links_found");
    expect(headers["x-firecrawl-map-status-code"]).toBe("200");

    vi.clearAllMocks();
    mocks.crawler.tryGetSitemap.mockResolvedValue(0);
    mocks.scrapeURL.mockResolvedValueOnce({
      success: true,
      document: {
        metadata: {
          statusCode: 404,
          contentType: "text/html",
          url: "https://missing.example.com/",
        },
        rawHtml: "<html><body>Not Found</body></html>",
        links: [],
      },
    });

    const missing = await getMapResults({
      url: "https://missing.example.com",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(mocks.scrapeURL).toHaveBeenCalledTimes(1);
    expect(missing.mapResults).toEqual([]);
    expect(missing.discovery).toEqual({
      outcome: "http_not_found",
      statusCode: 404,
      landedUrl: "https://missing.example.com/",
    });
  });

  it("ignores /cdn-cgi/ and /_next/ utility links and distinguishes verified single pages from challenge pages", async () => {
    Reflect.set(
      config,
      "PLAYWRIGHT_MICROSERVICE_URL",
      "http://playwright.local/scrape",
    );

    mocks.scrapeURL
      .mockResolvedValueOnce({
        success: true,
        document: {
          metadata: {
            statusCode: 200,
            contentType: "text/html",
            url: "https://spa.example.com/",
          },
          rawHtml: "<html><body><div id='root'></div></body></html>",
          links: [
            "https://spa.example.com/cdn-cgi/l/email-protection",
            "https://spa.example.com/_next/static/chunks/main.js",
          ],
        },
      })
      .mockResolvedValueOnce({
        success: true,
        document: {
          metadata: {
            statusCode: 200,
            contentType: "text/html",
            url: "https://spa.example.com/",
            title: "Acme Robotics",
          },
          rawHtml:
            "<html><body><main>Acme Robotics builds autonomous warehouse picking systems for industrial logistics hubs across North America and Europe with zero subpages.</main></body></html>",
          links: [],
        },
      });

    const singlePage = await getMapResults({
      url: "https://spa.example.com",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(mocks.scrapeURL).toHaveBeenCalledTimes(2);
    expect(singlePage.mapResults).toEqual([]);
    expect(singlePage.discovery).toEqual({
      outcome: "verified_single_page",
      statusCode: 200,
      landedUrl: "https://spa.example.com",
    });

    vi.clearAllMocks();
    mocks.crawler.tryGetSitemap.mockResolvedValue(0);
    mocks.scrapeURL
      .mockResolvedValueOnce({
        success: true,
        document: {
          metadata: {
            statusCode: 403,
            contentType: "text/html",
            url: "https://walled.example.com/",
          },
          rawHtml: "<html><title>Just a moment...</title></html>",
          links: [],
        },
      })
      .mockResolvedValueOnce({
        success: true,
        document: {
          metadata: {
            statusCode: 200,
            contentType: "text/html",
            url: "https://walled.example.com/",
            title: "Just a moment...",
          },
          rawHtml:
            "<html><body>Verify you are human before continuing to walled.example.com security check page for browser verification challenge.</body></html>",
          links: [],
        },
      });

    const challenged = await getMapResults({
      url: "https://walled.example.com",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(challenged.discovery?.outcome).toBe("blocked_or_challenge");
  });

  it("adopts cross-domain start-page redirect scope with destination robots.txt and isolates PSL tenants", async () => {
    mocks.crawler.isRobotsAllowed.mockImplementation(
      (target: string) => !target.endsWith("/private"),
    );
    mocks.scrapeURL.mockResolvedValueOnce({
      success: true,
      document: {
        metadata: {
          statusCode: 200,
          contentType: "text/html",
          url: "https://onefactor.ai/",
        },
        rawHtml: "<html><body>OneFactor</body></html>",
        links: [
          "https://onefactor.ai/about",
          "https://onefactor.ai/private",
          "https://unrelated.io/page",
        ],
      },
    });

    const redirected = await getMapResults({
      url: "https://kallaway.co",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(redirected.mapResults).toEqual([
      { url: "https://onefactor.ai/about" },
    ]);
    expect(redirected.discovery?.outcome).toBe("links_found");
    expect(mocks.crawler.getRobotsTxt).toHaveBeenCalledTimes(2);
    expect(mocks.crawler.getRobotsTxt).toHaveBeenNthCalledWith(
      2,
      true,
      expect.any(AbortSignal),
    );

    vi.clearAllMocks();
    mocks.crawler.tryGetSitemap.mockResolvedValue(0);
    mocks.crawler.isRobotsAllowed.mockReturnValue(true);
    mocks.scrapeURL.mockResolvedValueOnce({
      success: true,
      document: {
        metadata: {
          statusCode: 200,
          contentType: "text/html",
          url: "https://norelix.vercel.app/",
        },
        rawHtml: "<html><body>Norelix</body></html>",
        links: [
          "https://norelix.vercel.app/docs",
          "https://other-tenant.vercel.app/docs",
        ],
      },
    });

    const pslScoped = await getMapResults({
      url: "https://norelix.vercel.app",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(pslScoped.mapResults).toEqual([
      { url: "https://norelix.vercel.app/docs" },
    ]);
  });

  it("refuses cross-domain start-page redirects to blocked hosts or private IPs", async () => {
    const isBlocked = vi.fn((url: string) => url.includes("blocked.example"));
    installHooks(undefined, vi.fn(), { ...noBlocklist(), isBlocked });

    mocks.scrapeURL.mockResolvedValueOnce({
      success: true,
      document: {
        metadata: {
          statusCode: 200,
          contentType: "text/html",
          url: "https://blocked.example/",
        },
        rawHtml: "<html><body>Blocked</body></html>",
        links: ["https://blocked.example/secret"],
      },
    });

    const blockedRedirect = await getMapResults({
      url: "https://origin.example.com",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(blockedRedirect.mapResults).toEqual([]);
    expect(blockedRedirect.discovery?.outcome).toBe("blocked_or_challenge");
    expect(mocks.crawler.getRobotsTxt).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    mocks.crawler.tryGetSitemap.mockResolvedValue(0);
    mocks.scrapeURL.mockResolvedValueOnce({
      success: true,
      document: {
        metadata: {
          statusCode: 200,
          contentType: "text/html",
          url: "http://127.0.0.1/",
        },
        rawHtml: "<html><body>Local</body></html>",
        links: ["http://127.0.0.1/admin"],
      },
    });

    const privateRedirect = await getMapResults({
      url: "https://origin.example.com",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(privateRedirect.mapResults).toEqual([]);
    expect(privateRedirect.discovery?.outcome).toBe("blocked_or_challenge");
    expect(mocks.crawler.getRobotsTxt).toHaveBeenCalledTimes(1);
  });

  it("aborts sitemap recursion early once limit in-scope URLs arrive", async () => {
    let signalAfterFirstBatch = false;
    mocks.crawler.tryGetSitemap.mockImplementationOnce(
      async (
        urlsHandler: (urls: Array<string>) => void,
        _fromMap?: boolean,
        _only?: boolean,
        _timeout?: number,
        abortSignal?: AbortSignal,
      ) => {
        urlsHandler([
          "https://example.com/p1",
          "https://example.com/p2",
          "https://example.com/p3",
        ]);
        signalAfterFirstBatch = Boolean(abortSignal?.aborted);
        return 3;
      },
    );

    const capped = await getMapResults({
      url: "https://example.com",
      limit: 2,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(signalAfterFirstBatch).toBe(true);
    expect(capped.mapResults).toEqual([
      { url: "https://example.com/p1" },
      { url: "https://example.com/p2" },
    ]);
    expect(capped.sitemapFound).toBe(true);
    expect(capped.discovery?.outcome).toBe("links_found");
    expect(mocks.scrapeURL).not.toHaveBeenCalled();
  });

  it("ignores utility sitemap links before limit during discovery while preserving them for search, and drops late sitemap callbacks", async () => {
    Reflect.set(
      config,
      "PLAYWRIGHT_MICROSERVICE_URL",
      "http://playwright.local/scrape",
    );

    let lateCallback: ((urls: Array<string>) => void) | undefined;
    mocks.crawler.tryGetSitemap.mockImplementationOnce(
      async (urlsHandler: (urls: Array<string>) => void) => {
        lateCallback = urlsHandler;
        urlsHandler([
          "https://spa.example.com/_next/static/chunk-a.js",
          "https://spa.example.com/cdn-cgi/l/email-protection",
        ]);
        return 2;
      },
    );
    mocks.scrapeURL
      .mockResolvedValueOnce({
        success: true,
        document: {
          metadata: {
            statusCode: 200,
            contentType: "text/html",
            url: "https://spa.example.com/",
          },
          rawHtml: "<html><body></body></html>",
          links: [],
        },
      })
      .mockResolvedValueOnce({
        success: true,
        document: {
          metadata: {
            statusCode: 200,
            contentType: "text/html",
            url: "https://spa.example.com/",
          },
          rawHtml:
            "<html><body><a href='/docs'>Docs</a><a href='/pricing'>Pricing</a></body></html>",
          links: [
            "https://spa.example.com/docs",
            "https://spa.example.com/pricing",
          ],
        },
      });

    const recovered = await getMapResults({
      url: "https://spa.example.com",
      limit: 2,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    lateCallback?.([
      "https://evil.example.org/leaked",
      "https://spa.example.com/extra-1",
      "https://spa.example.com/extra-2",
    ]);
    expect(mocks.scrapeURL).toHaveBeenCalledTimes(2);
    expect(recovered.mapResults).toEqual([
      { url: "https://spa.example.com/docs" },
      { url: "https://spa.example.com/pricing" },
    ]);
    expect(recovered.discovery?.outcome).toBe("links_found");

    vi.clearAllMocks();
    mocks.crawler.tryGetSitemap.mockImplementationOnce(
      async (urlsHandler: (urls: Array<string>) => void) => {
        urlsHandler([
          "https://spa.example.com/_next/static/chunk-a.js",
          "https://spa.example.com/cdn-cgi/l/email-protection",
        ]);
        return 2;
      },
    );
    const searched = await getMapResults({
      url: "https://spa.example.com",
      search: "chunk-a",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(mocks.scrapeURL).not.toHaveBeenCalled();
    expect(searched.mapResults.map(x => x.url)).toContain(
      "https://spa.example.com/_next/static/chunk-a.js",
    );
  });

  it("stops at unsupported_file for headerless file URLs without retrying in Playwright", async () => {
    Reflect.set(
      config,
      "PLAYWRIGHT_MICROSERVICE_URL",
      "http://playwright.local/scrape",
    );
    mocks.crawler.tryGetSitemap.mockResolvedValue(0);
    mocks.crawler.isFile.mockImplementation((p: string) => p.endsWith(".pdf"));
    mocks.scrapeURL.mockResolvedValueOnce({
      success: true,
      document: {
        metadata: {
          statusCode: 200,
          contentType: undefined,
          url: "https://files.example.com/whitepaper.pdf",
        },
        rawHtml: "%PDF-1.7",
        links: [],
      },
    });
    const fileRes = await getMapResults({
      url: "https://files.example.com/whitepaper.pdf",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(mocks.scrapeURL).toHaveBeenCalledTimes(1);
    expect(fileRes.discovery?.outcome).toBe("unsupported_file");
  });

  it("does not claim verified_single_page for sub-path start URLs without child links", async () => {
    Reflect.set(
      config,
      "PLAYWRIGHT_MICROSERVICE_URL",
      "http://playwright.local/scrape",
    );
    mocks.crawler.tryGetSitemap.mockResolvedValue(0);
    mocks.scrapeURL
      .mockResolvedValueOnce({
        success: true,
        document: {
          metadata: {
            statusCode: 200,
            contentType: "text/html",
            url: "https://subpath.example.com/pricing",
          },
          rawHtml: "<html><body></body></html>",
          links: [],
        },
      })
      .mockResolvedValueOnce({
        success: true,
        document: {
          metadata: {
            statusCode: 200,
            contentType: "text/html",
            url: "https://subpath.example.com/pricing",
            title: "Pricing",
          },
          rawHtml:
            "<html><body><main>Enterprise pricing details for warehouse automation deployments across North America and Europe with annual contracts.</main></body></html>",
          links: ["https://subpath.example.com/about"],
        },
      });
    const subPathRes = await getMapResults({
      url: "https://subpath.example.com/pricing",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(subPathRes.discovery?.outcome).toBe("blocked_or_challenge");
  });

  it("reports timeout instead of robots_disallowed when robots.txt aborts", async () => {
    Reflect.set(
      config,
      "PLAYWRIGHT_MICROSERVICE_URL",
      "http://playwright.local/scrape",
    );
    mocks.crawler.tryGetSitemap.mockResolvedValue(0);
    const abortCtrl = new AbortController();
    mocks.crawler.getRobotsTxt
      .mockResolvedValueOnce("")
      .mockImplementationOnce(async () => {
        abortCtrl.abort(new Error("timed out"));
        throw new Error("aborted");
      });
    mocks.scrapeURL.mockResolvedValueOnce({
      success: true,
      document: {
        metadata: {
          statusCode: 200,
          contentType: "text/html",
          url: "https://redirected.example.org/",
        },
        rawHtml: "<html><body><a href='/team'>Team</a></body></html>",
        links: ["https://redirected.example.org/team"],
      },
    });
    const abortedRobots = await getMapResults({
      url: "https://origin.example.com",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      abort: abortCtrl.signal,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(abortedRobots.discovery?.outcome).toBe("timeout");
  });

  it("treats transient EAI_AGAIN DNS lookup failures as blocked_or_challenge rather than dns_error", async () => {
    Reflect.set(
      config,
      "PLAYWRIGHT_MICROSERVICE_URL",
      "http://playwright.local/scrape",
    );
    mocks.dnsLookup.mockReset();
    mocks.crawler.tryGetSitemap.mockResolvedValue(0);
    const eaiAgain = Object.assign(
      new Error("getaddrinfo EAI_AGAIN transient.example.com"),
      { code: "EAI_AGAIN" },
    );
    mocks.dnsLookup.mockRejectedValue(eaiAgain);
    mocks.scrapeURL
      .mockResolvedValueOnce({
        success: false,
        error: { code: "SCRAPE_ALL_ENGINES_FAILED", message: "fetch failed" },
      })
      .mockResolvedValueOnce({
        success: false,
        error: { code: "SCRAPE_ALL_ENGINES_FAILED", message: "fetch failed" },
      });
    const transientDns = await getMapResults({
      url: "https://transient.example.com",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include" },
      startPageDiscovery: true,
    });
    expect(mocks.dnsLookup).toHaveBeenCalledWith("transient.example.com");
    expect(transientDns.discovery?.outcome).toBe("blocked_or_challenge");
    mocks.dnsLookup.mockReset();
  });

  it("bounds hung dnsLookup calls to the remaining discovery deadline and reports timeout", async () => {
    Reflect.set(
      config,
      "PLAYWRIGHT_MICROSERVICE_URL",
      "http://playwright.local/scrape",
    );
    mocks.dnsLookup.mockReset();
    mocks.crawler.tryGetSitemap.mockResolvedValue(0);
    mocks.dnsLookup.mockImplementationOnce(() => new Promise(() => {}));
    mocks.scrapeURL.mockResolvedValueOnce({
      success: false,
      error: { code: "SCRAPE_ALL_ENGINES_FAILED", message: "fetch failed" },
    });
    const t0 = Date.now();
    const boundedDns = await getMapResults({
      url: "https://hung-dns.example.com",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include", timeout: 1600 },
      startPageDiscovery: true,
    });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(mocks.scrapeURL).toHaveBeenCalledTimes(1);
    expect(boundedDns.discovery?.outcome).toBe("timeout");
  });

  it("omits timeout outcome when sitemap fills limit with seed URLs while budget remains", async () => {
    mocks.crawler.tryGetSitemap.mockImplementationOnce(async cb => {
      cb(["https://seedcap.example.com"]);
      return 1;
    });
    const cappedSeed = await getMapResults({
      url: "https://seedcap.example.com",
      limit: 1,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include", timeout: 15_000 },
      startPageDiscovery: true,
    });
    expect(mocks.scrapeURL).not.toHaveBeenCalled();
    expect(cappedSeed.mapResults).toEqual([
      { url: "https://seedcap.example.com" },
    ]);
    expect(cappedSeed.discovery).toBeUndefined();

    mocks.crawler.tryGetSitemap.mockResolvedValueOnce(0);
    const budgetExpired = await getMapResults({
      url: "https://seedcap.example.com",
      limit: 5,
      teamId: "team-map-1",
      flags: null,
      crawlerOptions: { sitemap: "include", timeout: 500 },
      startPageDiscovery: true,
    });
    expect(budgetExpired.discovery).toEqual({ outcome: "timeout" });
  });
});
