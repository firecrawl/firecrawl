const mocks = vi.hoisted(() => ({
  searxngSearch: vi.fn(),
  ddgSearch: vi.fn(),
  fetch: vi.fn(),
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

vi.mock("undici", async importOriginal => ({
  ...(await importOriginal<object>()),
  fetch: mocks.fetch,
}));
vi.mock("../scrape", () => ({}));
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
import { executeSearch } from "../execute";
import { search } from "./index";

const logger = createLogger({ silent: true });
const loggerErrorSpy = vi.spyOn(logger, "error");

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

describe("Google redirects and destination domains (#6577)", () => {
  const allowed = "https://news.example.com/story?a=1&b=2";
  const blocked = "https://ads.example.com/story";
  const goto = "https://www.google.com/goto?url=CAESopaque&gsessionid=abc";
  const googleUrl = "https://www.google.com/url?q=";
  const wrapped = (url: string) => googleUrl + encodeURIComponent(url);

  beforeEach(() => {
    config.SEARXNG_ENDPOINT = "http://searxng.test";
    mocks.fetch.mockReset();
  });

  it("keeps unresolved hits without filters and never follows a redirect to another wrapper", async () => {
    mocks.searxngSearch.mockResolvedValue({
      web: [result(goto), result(wrapped(allowed))],
    });
    mocks.fetch.mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: wrapped(blocked) },
      }),
    );

    const res = await search({ query: "story", logger });

    expect(res.web?.map(r => r.url)).toEqual([goto, allowed]);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("respects the vendor allowlist and resolves /url locally", async () => {
    mocks.searxngSearch.mockResolvedValue({
      web: [
        result(goto),
        result("https://google.com/url?url=" + encodeURIComponent(allowed)),
      ],
    });

    const res = await search({
      query: "story",
      logger,
      includeDomains: ["google.com", "example.com"],
      ctx: {
        teamId: "team",
        zeroDataRetention: false,
        dataPolicy: { allowedVendors: ["searxng"] },
      },
    });

    expect(res.web?.map(r => r.url)).toEqual([allowed]);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  describe.each(["searchV2", "executeSearch"])("%s", path => {
    async function run(
      filters: {
        includeDomains?: Array<string>;
        excludeDomains?: Array<string>;
      },
      zeroDataRetention = false,
    ) {
      const query = "story";
      if (path === "searchV2") {
        return search({
          query,
          logger,
          ...filters,
          ctx: { teamId: "team", zeroDataRetention },
        });
      }
      const res = await executeSearch(
        {
          query,
          limit: 10,
          sources: [{ type: "web" }],
          timeout: 5000,
          ...filters,
        },
        {
          teamId: "team",
          zeroDataRetention,
          origin: "api",
          apiKeyId: 1,
          flags: {},
          teamPlanClass: undefined,
          requestId: "req",
          jobId: "job",
          apiVersion: "v2",
        },
        logger,
      );
      expect(res.billableResultsCount).toBe(res.response.web?.length ?? 0);
      return res.response;
    }

    it("keeps included destinations behind /goto and /url in order", async () => {
      mocks.searxngSearch.mockResolvedValue({
        web: [result(goto), result(wrapped(allowed)), result(blocked)],
      });
      mocks.fetch.mockResolvedValue(
        new Response(null, {
          status: 302,
          headers: { location: "https://news.example.com/first" },
        }),
      );

      const res = await run({ includeDomains: ["news.example.com"] });

      expect(res.web?.map(r => r.url)).toEqual([
        "https://news.example.com/first",
        allowed,
      ]);
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
      expect(mocks.fetch).toHaveBeenCalledWith(
        goto,
        expect.objectContaining({ redirect: "manual" }),
      );
      expect(mocks.ddgSearch).not.toHaveBeenCalled();
    });

    it("rejects excluded destinations and falls back when none remain", async () => {
      mocks.searxngSearch.mockResolvedValue({ web: [result(goto)] });
      mocks.fetch.mockResolvedValue(
        new Response(null, {
          status: 302,
          headers: { location: blocked },
        }),
      );
      mocks.ddgSearch.mockResolvedValue({
        web: [result(wrapped(blocked)), result(allowed), result(blocked)],
      });

      const res = await run({ excludeDomains: ["ads.example.com"] });

      expect(res.web).toEqual([result(allowed)]);
      expect(mocks.ddgSearch).toHaveBeenCalledTimes(1);
    });

    it("drops unresolved wrappers under exclusions without losing ordinary results", async () => {
      mocks.searxngSearch.mockResolvedValue({
        web: [result(goto), result(wrapped("invalid")), result(allowed)],
      });
      mocks.fetch.mockRejectedValue(new Error("timeout"));

      const res = await run({ excludeDomains: ["ads.example.com"] });

      expect(res.web).toEqual([result(allowed)]);
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
    });

    it("does not fetch or allow opaque wrappers in zero-data-retention searches", async () => {
      mocks.searxngSearch.mockResolvedValue({
        web: [result(goto), result(allowed)],
      });

      const res = await run(
        { includeDomains: ["google.com", "example.com"] },
        true,
      );

      expect(res.web).toEqual([result(allowed)]);
      expect(mocks.fetch).not.toHaveBeenCalled();
    });

    it("also enforces destination filters on a registered provider", async () => {
      const stub = provider(
        "searxng",
        {},
        vi.fn(async () => ({
          web: [
            result(wrapped(allowed)),
            result(wrapped(blocked)),
            result(blocked),
          ],
        })),
      );
      installSearchService([
        { name: "stub", searchProviders: [stub.provider] },
      ]);

      const res = await run({
        includeDomains: ["example.com"],
        excludeDomains: ["ads.example.com"],
      });

      expect(res.web?.map(r => r.url)).toEqual([allowed]);
      expect(mocks.fetch).not.toHaveBeenCalled();
    });

    it("does not fetch ordinary URLs or lookalike hosts", async () => {
      const web = [
        result(allowed),
        result("https://google.com.example.com/goto?url=opaque"),
      ];
      mocks.searxngSearch.mockResolvedValue({ web });

      expect((await run({ includeDomains: ["example.com"] })).web).toEqual(web);
      expect(mocks.fetch).not.toHaveBeenCalled();
    });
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
    const providerSearch = vi.fn<SearchProvider["search"]>(async () => ({
      web: [],
    }));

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
      requestedLimit: 4,
      relaxedOperators: true,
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
        requestedLimit: 4,
        relaxedOperators: true,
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
    expect(providerSearch.mock.calls[0]?.[0].requestedLimit).toBeUndefined();
    expect(providerSearch.mock.calls[0]?.[0].relaxedOperators).toBeUndefined();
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
