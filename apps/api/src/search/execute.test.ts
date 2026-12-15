import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  checkUrlsAgainstThreatPolicy: vi.fn(),
  removeExplicitResults: vi.fn(),
}));

vi.mock("./v2", () => ({ search: mocks.search }));
vi.mock("./scrape", () => ({
  getItemsToScrape: vi.fn(() => []),
  scrapeSearchResults: vi.fn(),
  mergeScrapedContent: vi.fn(),
}));

import { createLogger } from "winston";
import type { CategoryOption } from "../lib/search-query-builder";
import type { HookHandlers } from "../service";
import { createService, replaceService } from "../service/service";
import { executeSearch } from "./execute";

const logger = createLogger({ silent: true });

const web = (url: string, title = "Result") => ({
  url,
  title,
  description: "",
});
const news = (url: string, title: string) => ({ url, title, snippet: "" });
const img = (url: string, imageUrl: string) => ({ url, title: url, imageUrl });
const makeWebResults = (start: number, count: number) =>
  Array.from({ length: count }, (_, i) =>
    web(`https://example.com/p/${start + i}`, `Result ${start + i}`),
  );

function installResultsHook(handler: HookHandlers["search.results"]) {
  replaceService(
    createService(
      {
        modules: {},
        extensions: [
          {
            name: "test-results-hook",
            hooks: { "search.results": handler },
          },
        ],
      },
      {
        core: { name: "core" },
        logger: { error: vi.fn() },
      },
    ),
  );
}

const context = {
  teamId: "team-1",
  origin: "api",
  apiKeyId: 1,
  flags: {},
  teamPlanClass: undefined,
  requestId: "request-1",
  jobId: "job-1",
  apiVersion: "v2",
};

function options(
  categories: Array<CategoryOption>,
): Parameters<typeof executeSearch>[0] {
  return {
    query: "retries",
    limit: 10,
    sources: [{ type: "web" }],
    categories,
    timeout: 1000,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("executeSearch query operators", () => {
  it("sends inurl: with site: as plain terms and enforces both on web results", async () => {
    mocks.search.mockResolvedValue({
      web: [
        web(
          "https://www.finance.example/2026/07/29/contoso-ctso-q4-earnings-report-2026.html",
        ),
        web("https://www.finance.example/quotes/CTSO"),
        web("https://www.stocks.example/stocks/xnas/ctso/earnings"),
        web(
          "https://www.finance.example/2026/04/29/contoso-ctso-q3-earnings-report-2026.html",
        ),
      ],
    });

    const result = await executeSearch(
      { ...options([]), query: "inurl:earnings Contoso site:finance.example" },
      context,
      logger,
    );

    expect(mocks.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: "earnings Contoso site:finance.example",
        includeDomains: ["finance.example"],
      }),
    );
    expect(result.response.web?.map(x => [x.position, x.url])).toEqual([
      [
        1,
        "https://www.finance.example/2026/07/29/contoso-ctso-q4-earnings-report-2026.html",
      ],
      [
        2,
        "https://www.finance.example/2026/04/29/contoso-ctso-q3-earnings-report-2026.html",
      ],
    ]);
  });

  it("bills nothing when the operators leave no results", async () => {
    mocks.search.mockResolvedValue({
      web: [web("https://www.finance.example/quotes/CTSO")],
    });

    const result = await executeSearch(
      { ...options([]), query: "inurl:earnings Contoso site:finance.example" },
      context,
      logger,
    );

    expect(result.response.web).toEqual([]);
    expect(result.totalResultsCount).toBe(0);
    expect(result.billableResultsCount).toBe(0);
  });

  it("applies both intitle: and site: to news results", async () => {
    mocks.search.mockResolvedValue({
      news: [
        news(
          "https://www.news.example/aktuell/wirtschaft/a.html",
          "Acme: Quarterly results - News",
        ),
        news(
          "https://www.forum.example/r/insurance/comments/1/acme/",
          "Acme denied claim",
        ),
        news(
          "https://www.news.example/agenturmeldungen/dpa/b.html",
          "Local team wins again - News",
        ),
      ],
    });

    const result = await executeSearch(
      {
        ...options([]),
        query: '"Acme" intitle:Acme site:news.example',
        sources: [{ type: "news" }],
        tbs: "qdr:w",
      },
      context,
      logger,
    );

    expect(mocks.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: '"Acme" Acme site:news.example',
        includeDomains: ["news.example"],
        tbs: "qdr:w",
      }),
    );
    expect(result.response.news?.map(x => x.url)).toEqual([
      "https://www.news.example/aktuell/wirtschaft/a.html",
    ]);
  });

  it("enforces site: alone on news results", async () => {
    mocks.search.mockResolvedValue({
      news: [
        news("https://www.news.example/aktuell/a.html", "A"),
        news("https://www.acmecare.example/en/blog.html", "B"),
      ],
    });

    const result = await executeSearch(
      {
        ...options([]),
        query: "Acme site:news.example",
        sources: [{ type: "news" }],
      },
      context,
      logger,
    );

    expect(mocks.search).toHaveBeenCalledWith(
      expect.objectContaining({ query: "Acme site:news.example" }),
    );
    expect(result.response.news?.map(x => x.url)).toEqual([
      "https://www.news.example/aktuell/a.html",
    ]);
  });

  it("enforces site: on image results", async () => {
    mocks.search.mockResolvedValue({
      images: [
        {
          url: "https://www.news.example/a.html",
          title: "A",
          imageUrl: "https://cdn.example/a.jpg",
        },
        {
          url: "https://other.example/b.html",
          title: "B",
          imageUrl: "https://cdn.example/b.jpg",
        },
      ],
    });

    const result = await executeSearch(
      {
        ...options([]),
        query: "Acme site:news.example",
        sources: [{ type: "images" }],
      },
      context,
      logger,
    );

    expect(result.response.images?.map(x => [x.position, x.url])).toEqual([
      [1, "https://www.news.example/a.html"],
    ]);
  });

  it("asks the provider for more results when it enforces inurl: or intitle: itself", async () => {
    mocks.search.mockResolvedValue({ web: [] });

    await executeSearch(
      { ...options([]), query: "inurl:earnings Contoso site:finance.example" },
      context,
      logger,
    );

    expect(mocks.search).toHaveBeenCalledWith(
      expect.objectContaining({ num_results: 50 }),
    );
  });

  it("forwards a custom date range tbs to the web provider unchanged", async () => {
    mocks.search.mockResolvedValue({ web: [] });
    const tbs = "cdr:1,cd_min:1/1/2024,cd_max:1/31/2024";

    await executeSearch(
      { ...options([]), query: "Contoso earnings site:finance.example", tbs },
      context,
      logger,
    );

    expect(mocks.search).toHaveBeenCalledWith(
      expect.objectContaining({ tbs, type: ["web"] }),
    );
  });
});

describe("executeSearch team plan class", () => {
  const webResult = {
    url: "https://example.com/",
    title: "Example",
    description: "An example page.",
  };

  it("states the caller's plan class on the web search call", async () => {
    mocks.search.mockResolvedValue({ web: [webResult] });

    await executeSearch(
      options([]),
      { ...context, teamPlanClass: "self_serve" },
      logger,
    );

    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.search).toHaveBeenCalledWith(
      expect.objectContaining({ teamPlanClass: "self_serve" }),
    );
  });

  it("states nothing when the caller knows no plan class", async () => {
    mocks.search.mockResolvedValue({ web: [webResult] });

    await executeSearch(options([]), context, logger);

    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.search.mock.calls[0][0].teamPlanClass).toBeUndefined();
  });
});

describe("executeSearch request context", () => {
  const webResult = {
    url: "https://example.com/",
    title: "Example",
    description: "An example page.",
  };

  it("passes the request's context on the web search call", async () => {
    mocks.search.mockResolvedValue({ web: [webResult] });
    const ctx = { teamId: "team-1", zeroDataRetention: false };

    await executeSearch(options([]), { ...context, ctx }, logger);

    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.search).toHaveBeenCalledWith(expect.objectContaining({ ctx }));
  });

  it("passes none when the caller has none", async () => {
    mocks.search.mockResolvedValue({ web: [webResult] });

    await executeSearch(options([]), context, logger);

    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.search.mock.calls[0][0].ctx).toBeUndefined();
  });
});

describe("executeSearch lazy pagination", () => {
  const originalLazyPagination = process.env.SEARCH_LAZY_PAGINATION;

  beforeEach(() => {
    process.env.SEARCH_LAZY_PAGINATION = "true";
  });

  afterEach(() => {
    mocks.search.mockReset();
    replaceService(undefined);
    if (originalLazyPagination === undefined) {
      delete process.env.SEARCH_LAZY_PAGINATION;
    } else {
      process.env.SEARCH_LAZY_PAGINATION = originalLazyPagination;
    }
  });

  it.each([undefined, "0", "off"])(
    "defaults off when SEARCH_LAZY_PAGINATION is %s and uses Math.floor(limit * 2) with no backfill",
    async flagValue => {
      if (flagValue === undefined) {
        delete process.env.SEARCH_LAZY_PAGINATION;
      } else {
        process.env.SEARCH_LAZY_PAGINATION = flagValue;
      }
      installResultsHook(hits =>
        hits.filter(hit => !hit.url.includes("/drop-")),
      );
      mocks.search.mockResolvedValue({
        web: [
          ...makeWebResults(1, 7),
          web("https://example.com/drop-1"),
          web("https://example.com/drop-2"),
          web("https://example.com/drop-3"),
        ],
      });

      const result = await executeSearch(options([]), context, logger);

      expect(mocks.search).toHaveBeenCalledTimes(1);
      expect(mocks.search).toHaveBeenCalledWith(
        expect.objectContaining({ num_results: 20, type: ["web"] }),
      );
      expect(mocks.search.mock.calls[0][0].page).toBeUndefined();
      expect(result.response.web).toHaveLength(7);
    },
  );

  it("makes one call with num_results 10 when limit is 10 and page 1 returns 10 clean results", async () => {
    mocks.search.mockResolvedValue({ web: makeWebResults(1, 10) });

    const result = await executeSearch(options([]), context, logger);

    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.search).toHaveBeenCalledWith(
      expect.objectContaining({ num_results: 10, type: ["web"] }),
    );
    expect(mocks.search.mock.calls[0][0].page).toBeUndefined();
    expect(result.response.web).toHaveLength(10);
    expect(result.totalResultsCount).toBe(10);
  });

  it("keeps a single-page buffer of 10 when limit is 5", async () => {
    mocks.search.mockResolvedValue({ web: makeWebResults(1, 10) });

    const result = await executeSearch(
      { ...options([]), limit: 5 },
      context,
      logger,
    );

    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.search).toHaveBeenCalledWith(
      expect.objectContaining({ num_results: 10, type: ["web"] }),
    );
    expect(result.response.web).toHaveLength(5);
    expect(result.totalResultsCount).toBe(5);
  });

  it("dedupes normalized batch-1 URLs before hooks, passes backfill: true, merges threatDecisions, and renumbers 1..10", async () => {
    const hookCalls: Array<{ urls: Array<string>; backfill?: boolean }> = [];
    installResultsHook((hits, info) => {
      hookCalls.push({
        urls: hits.map(hit => hit.url),
        backfill: info.backfill,
      });
      if (info.state) {
        info.state.threatDecisions = hits.map(hit => ({
          url: hit.url,
          allowed: !hit.url.includes("/drop-"),
        }));
      }
      return hits.filter(hit => !hit.url.includes("/drop-"));
    });

    mocks.search
      .mockResolvedValueOnce({
        web: [
          ...makeWebResults(1, 7),
          web("https://example.com/drop-1"),
          web("https://example.com/drop-2"),
          web("https://example.com/drop-3"),
        ],
      })
      .mockResolvedValueOnce({
        web: [
          web("https://www.example.com/p/6/"),
          web("https://EXAMPLE.COM/p/7"),
          web("https://www.example.com/drop-1/"),
          web("https://example.com/drop-4"),
          web("https://example.com/p/8"),
          web("https://example.com/p/9"),
          web("https://example.com/p/10"),
          web("https://example.com/p/11"),
        ],
      });

    const result = await executeSearch(options([]), context, logger);

    expect(mocks.search).toHaveBeenCalledTimes(2);
    expect(mocks.search.mock.calls[0][0]).toEqual(
      expect.objectContaining({ num_results: 10, type: ["web"] }),
    );
    expect(mocks.search.mock.calls[0][0].page).toBeUndefined();
    expect(mocks.search.mock.calls[1][0]).toEqual(
      expect.objectContaining({ num_results: 10, page: 2, type: ["web"] }),
    );
    expect(hookCalls).toEqual([
      {
        urls: [
          ...Array.from(
            { length: 7 },
            (_, i) => `https://example.com/p/${i + 1}`,
          ),
          "https://example.com/drop-1",
          "https://example.com/drop-2",
          "https://example.com/drop-3",
        ],
        backfill: undefined,
      },
      {
        urls: [
          "https://example.com/drop-4",
          "https://example.com/p/8",
          "https://example.com/p/9",
          "https://example.com/p/10",
          "https://example.com/p/11",
        ],
        backfill: true,
      },
    ]);
    expect(result.response.web?.map(item => [item.position, item.url])).toEqual(
      Array.from({ length: 10 }, (_, i) => [
        i + 1,
        `https://example.com/p/${i + 1}`,
      ]),
    );
    expect(result.totalResultsCount).toBe(10);
    expect(result.billableResultsCount).toBe(10);
    expect(result.threatDecisions).toHaveLength(15);
  });

  it("rounds limit 15 up to 20 and backfills exactly one page at page 3 on shortfall", async () => {
    installResultsHook(hits => hits.filter(hit => !hit.url.includes("/drop-")));
    mocks.search
      .mockResolvedValueOnce({
        web: [
          ...makeWebResults(1, 13),
          ...Array.from({ length: 7 }, (_, i) =>
            web(`https://example.com/drop-${i + 1}`),
          ),
        ],
      })
      .mockResolvedValueOnce({
        web: makeWebResults(14, 5),
      });

    const result = await executeSearch(
      { ...options([]), limit: 15 },
      context,
      logger,
    );

    expect(mocks.search).toHaveBeenCalledTimes(2);
    expect(mocks.search.mock.calls[0][0]).toEqual(
      expect.objectContaining({ num_results: 20, type: ["web"] }),
    );
    expect(mocks.search.mock.calls[1][0]).toEqual(
      expect.objectContaining({ num_results: 10, page: 3, type: ["web"] }),
    );
    expect(result.response.web).toHaveLength(15);
    expect(result.response.web?.[14]?.url).toBe("https://example.com/p/15");
  });

  it("enforces the shortfall floor boundary at 4 vs 5 raw results for limit 10", async () => {
    mocks.search.mockResolvedValueOnce({ web: makeWebResults(1, 4) });
    const fourRaw = await executeSearch(options([]), context, logger);
    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(fourRaw.response.web).toHaveLength(4);

    mocks.search.mockReset();
    installResultsHook(hits => hits.filter(hit => !hit.url.includes("/drop-")));
    mocks.search
      .mockResolvedValueOnce({
        web: [...makeWebResults(1, 4), web("https://example.com/drop-1")],
      })
      .mockResolvedValueOnce({
        web: makeWebResults(5, 6),
      });

    const fiveRaw = await executeSearch(options([]), context, logger);
    expect(mocks.search).toHaveBeenCalledTimes(2);
    expect(mocks.search.mock.calls[1][0]).toEqual(
      expect.objectContaining({ num_results: 10, page: 2, type: ["web"] }),
    );
    expect(fiveRaw.response.web).toHaveLength(10);
  });

  it("backfills only the shortfall source in multi-source search and deduplicates images by normalized imageUrl", async () => {
    mocks.search
      .mockResolvedValueOnce({
        web: makeWebResults(1, 10).map(item => ({
          ...item,
          url: item.url.replace("example.com", "allowed.example"),
        })),
        images: [
          ...Array.from({ length: 7 }, (_, i) =>
            img(
              `https://allowed.example/page/${i + 1}`,
              `https://cdn.example/img-${i + 1}.jpg`,
            ),
          ),
          img("https://other.example/x1", "https://cdn.example/x1.jpg"),
          img("https://other.example/x2", "https://cdn.example/x2.jpg"),
          img("https://other.example/x3", "https://cdn.example/x3.jpg"),
        ],
      })
      .mockResolvedValueOnce({
        images: [
          img(
            "https://allowed.example/different-page",
            "https://WWW.cdn.example/img-7.jpg/",
          ),
          img(
            "https://allowed.example/page/8",
            "https://cdn.example/img-8.jpg",
          ),
          img(
            "https://allowed.example/page/9",
            "https://cdn.example/img-9.jpg",
          ),
          img(
            "https://allowed.example/page/10",
            "https://cdn.example/img-10.jpg",
          ),
        ],
      });

    const result = await executeSearch(
      {
        ...options([]),
        query: "charts site:allowed.example",
        sources: [{ type: "web" }, { type: "images" }],
      },
      context,
      logger,
    );

    expect(mocks.search).toHaveBeenCalledTimes(2);
    expect(mocks.search.mock.calls[1][0]).toEqual(
      expect.objectContaining({ num_results: 10, page: 2, type: ["images"] }),
    );
    expect(
      result.response.images?.map(item => [item.position, item.imageUrl]),
    ).toEqual(
      Array.from({ length: 10 }, (_, i) => [
        i + 1,
        `https://cdn.example/img-${i + 1}.jpg`,
      ]),
    );
    expect(result.response.web).toHaveLength(10);
    expect(result.totalResultsCount).toBe(20);
  });

  it("skips backfill for empty batch 1, usOnly, and zdr enterprise searches", async () => {
    mocks.search.mockResolvedValueOnce({ web: [] });
    const empty = await executeSearch(options([]), context, logger);
    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(empty.response.web).toEqual([]);

    mocks.search.mockReset();
    mocks.search.mockResolvedValueOnce({ web: makeWebResults(1, 7) });
    await executeSearch(
      options([]),
      { ...context, flags: { usOnly: true } },
      logger,
    );
    expect(mocks.search).toHaveBeenCalledTimes(1);

    mocks.search.mockReset();
    mocks.search.mockResolvedValueOnce({ web: makeWebResults(1, 7) });
    await executeSearch(
      { ...options([]), enterprise: ["zdr"] },
      context,
      logger,
    );
    expect(mocks.search).toHaveBeenCalledTimes(1);
  });
});
