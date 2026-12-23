const mocks = vi.hoisted(() => ({
  searxngSearch: vi.fn(),
  ddgSearch: vi.fn(),
  baseLoggerWarn: vi.fn(),
}));

vi.mock("../../lib/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: mocks.baseLoggerWarn,
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnThis(),
  },
}));

vi.mock("./searxng", () => ({ searxng_search: mocks.searxngSearch }));
vi.mock("./ddgsearch", () => ({ ddgSearch: mocks.ddgSearch }));

import { createLogger } from "winston";
import { config } from "../../config";
import type { SearchV2Response } from "../../lib/entities";
import {
  SearchModeUnavailableError,
  UsOnlyUnavailableError,
} from "../../scraper/scrapeURL/error";
import type { SearchProvider } from "../../service";
import type { SearchProviderName } from "../../service/search-providers";
import { createService, replaceService } from "../../service/service";
import { coreSearchProviders } from "../providers";
import { search } from "./index";

const logger = createLogger({ silent: true });
const loggerErrorSpy = vi.spyOn(logger, "error");
const loggerWarnSpy = vi.spyOn(logger, "warn");

const result = (url: string) => ({ url, title: url, description: "" });

const originalSearxngEndpoint = config.SEARXNG_ENDPOINT;

function installSearchService(
  extensions: Array<{
    name: string;
    searchProviders?: ReadonlyArray<SearchProvider>;
  }> = [],
) {
  replaceService(
    createService(
      { modules: {}, extensions },
      {
        core: { name: "core", searchProviders: coreSearchProviders },
        logger: { error: vi.fn() },
      },
    ),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  config.SEARXNG_ENDPOINT = undefined;
  mocks.ddgSearch.mockResolvedValue({});
  installSearchService();
});

afterEach(() => {
  replaceService(undefined);
  config.SEARXNG_ENDPOINT = originalSearxngEndpoint;
});

function provider(
  name: SearchProviderName,
  flags: Partial<
    Pick<SearchProvider, "supportsUsOnly" | "supportsZdr" | "supportsAnon">
  >,
  search = vi.fn<SearchProvider["search"]>(async () => ({
    web: [{ url: `https://${name}.test`, title: name, description: "" }],
  })),
) {
  return {
    provider: { name, priority: 200, ...flags, enabled: () => true, search },
    search,
  };
}

describe("domain filters on the SearXNG and DuckDuckGo results", () => {
  beforeEach(() => {
    config.SEARXNG_ENDPOINT = "http://searxng.test";
  });

  it("keeps only results on an included domain or its subdomains", async () => {
    mocks.searxngSearch.mockResolvedValue({
      web: [
        result("https://www.firecrawl.dev/pricing"),
        result("http:///go/v1/AbC123"),
        result("https://firecrawl.dev/"),
        result("https://notfirecrawl.dev/"),
        result("https://example.com/firecrawl.dev"),
      ],
    });

    const res = await search({
      query: "firecrawl site:firecrawl.dev",
      logger,
      includeDomains: ["firecrawl.dev"],
    });

    expect(res.web?.map(r => r.url)).toEqual([
      "https://www.firecrawl.dev/pricing",
      "https://firecrawl.dev/",
    ]);
    expect(mocks.ddgSearch).not.toHaveBeenCalled();
  });

  it("drops results on an excluded domain or its subdomains", async () => {
    mocks.searxngSearch.mockResolvedValue({
      web: [
        result("https://docs.example.com/a"),
        result("https://firecrawl.dev/"),
        result("https://example.com/b"),
      ],
    });

    const res = await search({
      query: "firecrawl -site:example.com",
      logger,
      excludeDomains: ["example.com"],
    });

    expect(res.web?.map(r => r.url)).toEqual(["https://firecrawl.dev/"]);
  });

  it("falls back to DuckDuckGo when no SearXNG result is on an included domain", async () => {
    mocks.searxngSearch.mockResolvedValue({
      web: [result("https://example.com/")],
    });
    mocks.ddgSearch.mockResolvedValue({
      web: [result("https://example.org/"), result("https://firecrawl.dev/")],
    });

    const res = await search({
      query: "firecrawl site:firecrawl.dev",
      logger,
      includeDomains: ["firecrawl.dev"],
    });

    expect(res.web?.map(r => r.url)).toEqual(["https://firecrawl.dev/"]);
  });

  it("passes every result through when no domain filter is set", async () => {
    const web = [
      result("https://example.com/"),
      result("https://firecrawl.dev/"),
    ];
    mocks.searxngSearch.mockResolvedValue({ web });

    const res = await search({ query: "firecrawl", logger });

    expect(res.web).toEqual(web);
  });
});

describe("service.searchProviders dispatch in v2 search", () => {
  it("tries enabled providers in priority order and stops on the first non-null response", async () => {
    const highResult = {
      web: [{ url: "https://high.test", title: "High", description: "" }],
    };
    const lowResult = {
      web: [{ url: "https://low.test", title: "Low", description: "" }],
    };
    const high = vi.fn<() => Promise<SearchV2Response | null>>(
      async () => highResult,
    );
    const low = vi.fn<() => Promise<SearchV2Response | null>>(
      async () => lowResult,
    );

    installSearchService([
      {
        name: "custom",
        searchProviders: [
          {
            name: "searxng",
            priority: 10,
            enabled: () => true,
            search: low,
          },
          {
            name: "duckduckgo",
            priority: 200,
            enabled: () => true,
            search: high,
          },
        ],
      },
    ]);

    const res = await search({ query: "firecrawl", logger });

    expect(res).toEqual(highResult);
    expect(high).toHaveBeenCalledTimes(1);
    expect(low).not.toHaveBeenCalled();
    expect(mocks.ddgSearch).not.toHaveBeenCalled();
    expect(mocks.searxngSearch).not.toHaveBeenCalled();

    high.mockResolvedValueOnce(null);
    const fallbackRes = await search({ query: "firecrawl", logger });

    expect(fallbackRes).toEqual(lowResult);
    expect(high).toHaveBeenCalledTimes(2);
    expect(low).toHaveBeenCalledTimes(1);
  });

  it("forwards teamPlanClass and query options to extension search providers", async () => {
    const providerSearch = vi.fn(async () => ({ web: [] }));

    installSearchService([
      {
        name: "custom",
        searchProviders: [
          {
            name: "searxng",
            priority: 100,
            supportsZdr: true,
            enabled: () => true,
            search: providerSearch,
          },
        ],
      },
    ]);

    await search({
      query: "retries",
      logger,
      requestId: "req-1",
      num_results: 8,
      safe: true,
      type: ["web", "news"],
      enterprise: ["zdr"],
      includeDomains: ["firecrawl.dev"],
      excludeDomains: ["example.com"],
      teamPlanClass: "contract",
    });

    expect(providerSearch).toHaveBeenCalledWith(
      expect.objectContaining({
        query: "retries",
        requestId: "req-1",
        numResults: 8,
        safe: true,
        type: ["web", "news"],
        enterprise: ["zdr"],
        includeDomains: ["firecrawl.dev"],
        excludeDomains: ["example.com"],
        teamPlanClass: "contract",
      }),
    );

    providerSearch.mockClear();
    await search({ query: "retries", logger });

    expect(providerSearch).toHaveBeenCalledWith(
      expect.objectContaining({
        query: "retries",
        teamPlanClass: undefined,
      }),
    );
    expect(mocks.ddgSearch).not.toHaveBeenCalled();
  });

  it("forwards the request context to extension search providers", async () => {
    const providerSearch = vi.fn(async () => ({ web: [] }));

    installSearchService([
      {
        name: "custom",
        searchProviders: [
          {
            name: "searxng",
            priority: 100,
            enabled: () => true,
            search: providerSearch,
          },
        ],
      },
    ]);

    const ctx = { teamId: "team-1", zeroDataRetention: false };
    await search({ query: "retries", logger, ctx });

    expect(providerSearch).toHaveBeenCalledWith(
      expect.objectContaining({ query: "retries", ctx }),
    );

    providerSearch.mockClear();
    await search({ query: "retries", logger });

    expect(providerSearch).toHaveBeenCalledWith(
      expect.objectContaining({ query: "retries", ctx: undefined }),
    );
  });

  it("refuses US-only search when no enabled provider supports US-only", async () => {
    config.SEARXNG_ENDPOINT = "http://searxng.test";

    await expect(
      search({ query: "firecrawl", logger, usOnly: true }),
    ).rejects.toThrow(UsOnlyUnavailableError);
    expect(mocks.searxngSearch).not.toHaveBeenCalled();
    expect(mocks.ddgSearch).not.toHaveBeenCalled();
  });

  it("routes US-only search only to providers that support US-only without falling back", async () => {
    const usProvider = vi.fn(async () => null);
    installSearchService([
      {
        name: "custom",
        searchProviders: [
          {
            name: "searxng",
            priority: 200,
            supportsUsOnly: true,
            enabled: () => true,
            search: usProvider,
          },
        ],
      },
    ]);

    const res = await search({ query: "firecrawl", logger, usOnly: true });

    expect(res).toEqual({});
    expect(usProvider).toHaveBeenCalledTimes(1);
    expect(mocks.ddgSearch).not.toHaveBeenCalled();
  });

  describe("enterprise modes", () => {
    it.each([["zdr"], ["anon"]] as const)(
      "refuses %s search when no enabled provider supports it",
      async mode => {
        config.SEARXNG_ENDPOINT = "http://searxng.test";
        const other = provider("duckduckgo", { supportsUsOnly: true });
        installSearchService([
          { name: "custom", searchProviders: [other.provider] },
        ]);

        await expect(
          search({
            query: "firecrawl",
            logger,
            requestId: "req-1",
            enterprise: [mode],
          }),
        ).rejects.toThrow(SearchModeUnavailableError);
        expect(mocks.baseLoggerWarn).toHaveBeenCalledTimes(1);
        const [, meta] = mocks.baseLoggerWarn.mock.calls[0];
        expect(meta).toEqual({
          module: "search",
          method: "search",
          requestId: "req-1",
          modes: [mode],
          usOnly: false,
          enabledProviders: expect.any(Array),
        });
        expect(JSON.stringify(mocks.baseLoggerWarn.mock.calls)).not.toContain(
          "firecrawl",
        );
        expect(other.search).not.toHaveBeenCalled();
        expect(mocks.searxngSearch).not.toHaveBeenCalled();
        expect(mocks.ddgSearch).not.toHaveBeenCalled();
      },
    );

    it("routes zdr search only to providers that support it", async () => {
      const capable = provider("searxng", { supportsZdr: true });
      const other = provider("duckduckgo", { supportsAnon: true });
      installSearchService([
        {
          name: "custom",
          searchProviders: [
            other.provider,
            { ...capable.provider, priority: 100 },
          ],
        },
      ]);

      const res = await search({
        query: "firecrawl",
        logger,
        enterprise: ["zdr"],
      });

      expect(res.web?.[0]?.url).toBe("https://searxng.test");
      expect(other.search).not.toHaveBeenCalled();
      expect(mocks.ddgSearch).not.toHaveBeenCalled();
    });

    it("does not move on to a non-capable provider when the capable one returns null", async () => {
      const capable = provider(
        "searxng",
        { supportsZdr: true, supportsAnon: true },
        vi.fn(async () => null),
      );
      const other = provider("duckduckgo", { supportsZdr: true });
      installSearchService([
        {
          name: "custom",
          searchProviders: [
            capable.provider,
            { ...other.provider, priority: 100 },
          ],
        },
      ]);

      const res = await search({
        query: "firecrawl",
        logger,
        enterprise: ["anon"],
      });

      expect(res).toEqual({});
      expect(capable.search).toHaveBeenCalledTimes(1);
      expect(other.search).not.toHaveBeenCalled();
      expect(mocks.ddgSearch).not.toHaveBeenCalled();
    });

    it("requires every requested mode on the same provider", async () => {
      const zdrOnly = provider("searxng", { supportsZdr: true });
      const anonOnly = provider("duckduckgo", { supportsAnon: true });
      installSearchService([
        {
          name: "custom",
          searchProviders: [zdrOnly.provider, anonOnly.provider],
        },
      ]);

      await expect(
        search({ query: "firecrawl", logger, enterprise: ["zdr", "anon"] }),
      ).rejects.toThrow(SearchModeUnavailableError);
      expect(zdrOnly.search).not.toHaveBeenCalled();
      expect(anonOnly.search).not.toHaveBeenCalled();
    });

    it("requires US-only support alongside zdr support", async () => {
      const zdrOnly = provider("searxng", { supportsZdr: true });
      const usOnly = provider("duckduckgo", { supportsUsOnly: true });
      installSearchService([
        {
          name: "custom",
          searchProviders: [zdrOnly.provider, usOnly.provider],
        },
      ]);

      await expect(
        search({
          query: "firecrawl",
          logger,
          enterprise: ["zdr"],
          usOnly: true,
        }),
      ).rejects.toThrow(SearchModeUnavailableError);
      expect(zdrOnly.search).not.toHaveBeenCalled();
      expect(usOnly.search).not.toHaveBeenCalled();
    });

    it("keeps the default mode on every enabled provider", async () => {
      const plain = provider(
        "searxng",
        {},
        vi.fn(async () => null),
      );
      installSearchService([
        { name: "custom", searchProviders: [plain.provider] },
      ]);

      await search({ query: "firecrawl", logger, enterprise: ["default"] });

      expect(plain.search).toHaveBeenCalledTimes(1);
      expect(mocks.ddgSearch).toHaveBeenCalledTimes(1);
    });
  });

  it("catches provider errors, logs them, and returns an empty response", async () => {
    const failure = new Error("upstream failed");
    installSearchService([
      {
        name: "custom",
        searchProviders: [
          {
            name: "searxng",
            priority: 200,
            enabled: () => true,
            search: async () => {
              throw failure;
            },
          },
        ],
      },
    ]);

    const res = await search({ query: "firecrawl", logger });

    expect(res).toEqual({});
    expect(loggerErrorSpy).toHaveBeenCalledWith("Error in search function", {
      error: failure,
    });
  });
});
describe("Tensorust public job snapshots", () => {
  const input = {
    logger,
    query: "data analyst",
    location: "Berlin",
    webProvider: "tensorust-jobs" as const,
  };

  afterEach(() => {
    config.ENABLE_TENSORUST_JOBS = false;
    vi.unstubAllGlobals();
  });

  it("requires both the operator and the request to opt in", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    config.ENABLE_TENSORUST_JOBS = false;
    await expect(search(input)).rejects.toBeInstanceOf(
      SearchModeUnavailableError,
    );
    expect(mocks.ddgSearch).not.toHaveBeenCalled();
    config.ENABLE_TENSORUST_JOBS = true;
    await search({ query: "data analyst", logger });
    expect(mocks.ddgSearch).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["site:example.com analyst", "analyst OR engineer", '"analyst"'])(
    "rejects search syntax before forwarding a job query: %s",
    async query => {
      config.ENABLE_TENSORUST_JOBS = true;
      const fetch = vi.fn();
      vi.stubGlobal("fetch", fetch);
      await expect(search({ ...input, query })).rejects.toBeInstanceOf(
        SearchModeUnavailableError,
      );
      expect(fetch).not.toHaveBeenCalled();
      expect(mocks.ddgSearch).not.toHaveBeenCalled();
    },
  );

  it("performs one free lookup with stable, deduplicated job links", async () => {
    config.ENABLE_TENSORUST_JOBS = true;
    const job = {
      jobId: "123456",
      url: "https://example.org",
      title: "Analyst",
      companyName: "Example",
      location: "Berlin",
      postedDate: "2026-01-01",
      salary: "",
    };
    const fetch = vi.fn(async () =>
      Response.json({
        source: "public",
        paid: false,
        jobs: [job, job],
        warnings: [],
      }),
    );
    vi.stubGlobal("fetch", fetch);
    const result = await search(input);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://tools.tensorust.com/api/linkedin-jobs?channel=firecrawl",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        body: JSON.stringify({
          source: "public",
          paid: false,
          queries: [{ keywords: "data analyst", location: "Berlin" }],
        }),
      }),
    );
    expect(result.web).toEqual([
      {
        title: "Analyst",
        url: "https://www.linkedin.com/jobs/view/123456/",
        description: "Example · Berlin · 2026-01-01",
      },
    ]);
    expect(mocks.ddgSearch).not.toHaveBeenCalled();
  });

  it.each([
    { jobs: [] },
    { jobId: "abcde" },
    { jobId: "123" },
    { warnings: ["partial"] },
    { paid: true },
  ])(
    "rejects unusable snapshots without fallback: %j",
    async ({ jobId, ...override }) => {
      config.ENABLE_TENSORUST_JOBS = true;
      const job = {
        jobId: jobId ?? "123456",
        title: "Analyst",
        companyName: "Example",
        location: "Berlin",
        salary: "",
        postedDate: "",
      };
      vi.stubGlobal("fetch", async () =>
        Response.json({
          source: "public",
          paid: false,
          warnings: [],
          jobs: [job],
          ...override,
        }),
      );
      await expect(search(input)).rejects.toBeInstanceOf(
        SearchModeUnavailableError,
      );
      expect(loggerWarnSpy).toHaveBeenCalledWith(
        "Tensorust returned an unusable job sample",
        { status: 200, issueCount: expect.any(Number) },
      );
      expect(mocks.ddgSearch).not.toHaveBeenCalled();
    },
  );

  it("never falls back to broad web search on restriction or denial", async () => {
    config.ENABLE_TENSORUST_JOBS = true;
    const cancel = vi.fn();
    const fetch = vi.fn(
      async () => new Response(new ReadableStream({ cancel }), { status: 429 }),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(search({ ...input, usOnly: true })).rejects.toBeInstanceOf(
      UsOnlyUnavailableError,
    );
    await expect(
      search({ ...input, enterprise: ["zdr"] }),
    ).rejects.toBeInstanceOf(SearchModeUnavailableError);
    await expect(
      search({
        ...input,
        ctx: {
          teamId: "demo",
          zeroDataRetention: false,
          dataPolicy: { allowedVendors: ["searxng"] },
        },
      }),
    ).rejects.toBeInstanceOf(SearchModeUnavailableError);
    expect(fetch).not.toHaveBeenCalled();
    await expect(search(input)).rejects.toBeInstanceOf(
      SearchModeUnavailableError,
    );
    expect(cancel).toHaveBeenCalledOnce();
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      "Tensorust returned an unsuccessful response",
      { status: 429 },
    );
    expect(fetch).toHaveBeenCalledOnce();
    expect(mocks.ddgSearch).not.toHaveBeenCalled();
  });
});
