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
    getRobotsTxt: vi.fn(async () => ""),
    importRobotsTxt: vi.fn(),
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
    billingCharge: vi.fn<BillingModule["charge"]>(async () => undefined),
    loggerInfo: vi.fn(),
  };
});

vi.mock("../../lib/logger", () => ({
  logger: {
    info: mocks.loggerInfo,
    warn: vi.fn(),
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
  return { status: response.status, body: jsonRecordSchema.parse(captured) };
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
});
