import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  checkUrlsAgainstThreatPolicy: vi.fn(),
  removeExplicitResults: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("undici", async importOriginal => {
  const actual = await importOriginal();
  if (typeof actual === "object" && actual !== null) {
    return { ...actual, fetch: mocks.fetch };
  }
  return { fetch: mocks.fetch };
});
vi.mock("./v2", () => ({ search: mocks.search }));
vi.mock("./scrape", () => ({
  getItemsToScrape: vi.fn(() => []),
  scrapeSearchResults: vi.fn(),
  mergeScrapedContent: vi.fn(),
}));

import { createLogger } from "winston";
import type { CategoryOption } from "../lib/search-query-builder";
import { coreParts, createService, defaultModules } from "../service";
import { withService } from "../service/testing";
import { executeSearch } from "./execute";

const logger = createLogger({ silent: true });

const web = (url: string, title = "Result") => ({
  url,
  title,
  description: "",
});
const news = (url: string, title: string) => ({ url, title, snippet: "" });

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
  mocks.fetch.mockReset();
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
      expect.objectContaining({
        num_results: 50,
        requestedLimit: 10,
        relaxedOperators: true,
      }),
    );
  });

  it("forwards the unbuffered requestedLimit alongside buffered num_results", async () => {
    mocks.search.mockResolvedValue({ web: [] });

    await executeSearch(
      { ...options([]), query: "retries", limit: 30 },
      context,
      logger,
    );

    expect(mocks.search).toHaveBeenCalledWith(
      expect.objectContaining({ num_results: 60, requestedLimit: 30 }),
    );
    expect(mocks.search.mock.calls[0][0].relaxedOperators).toBeUndefined();
  });

  it("falls back to host-only matching when site:host/path eliminates all web results", async () => {
    mocks.search.mockResolvedValue({
      web: [
        web(
          "https://developer.veevavault.com/vault-api/api-reference/21.2/vault-objects/cascade-delete-object-record",
          "Cascade Delete Object Record",
        ),
        web(
          "https://other.example/vault-api/api-reference/26.1/vault-objects/cascade-delete-object-record",
          "Off-host copy",
        ),
      ],
    });

    const result = await executeSearch(
      {
        ...options([]),
        query:
          "site:developer.veevavault.com/vault-api/api-reference/26.1/vault-objects/cascade-delete-object-record POST",
      },
      context,
      logger,
    );

    expect(result.response.web?.map(x => [x.position, x.url])).toEqual([
      [
        1,
        "https://developer.veevavault.com/vault-api/api-reference/21.2/vault-objects/cascade-delete-object-record",
      ],
    ]);
    expect(result.totalResultsCount).toBe(1);
    expect(result.billableResultsCount).toBe(1);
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

describe("executeSearch Google redirect wrappers", () => {
  it("resolves static and opaque redirects before filtering and hooks", async () => {
    const opaqueWrapper =
      "https://www.google.com/goto?url=CAESopaque&gsessionid=session-1";
    const newsWrapper =
      "https://www.google.com/goto?url=CAESnews&gsessionid=session-1";
    mocks.search.mockResolvedValue({
      web: [
        web(
          "https://www.google.com/url?q=https%3A%2F%2Fnews.example%2Fstatic%3Fid%3D1",
          "Static",
        ),
        web(opaqueWrapper, "Opaque"),
        web("https://other.example/dropped", "Other"),
      ],
      news: [news(newsWrapper, "News")],
    });
    mocks.fetch.mockImplementation(async (url: unknown) =>
      String(url) === newsWrapper
        ? {
            status: 302,
            headers: new Headers({
              location: "https://news.example/news-story",
            }),
            body: null,
          }
        : {
            status: 302,
            headers: new Headers({
              location: "https://news.example/web-story",
            }),
            body: null,
          },
    );

    const seenHits: Array<string> = [];
    const service = createService(
      {
        modules: defaultModules(),
        extensions: [
          {
            name: "test-search-hit-urls",
            hooks: {
              "search.results": hits => {
                seenHits.push(...hits.map(hit => hit.url));
                return hits;
              },
            },
          },
        ],
      },
      coreParts(),
    );

    await withService(service, async () => {
      const result = await executeSearch(
        {
          ...options([]),
          query: "story site:news.example",
          sources: [{ type: "web" }, { type: "news" }],
        },
        context,
        logger,
      );

      expect(result.response.web?.map(x => [x.position, x.url])).toEqual([
        [1, "https://news.example/static?id=1"],
        [2, "https://news.example/web-story"],
      ]);
      expect(result.response.news?.map(x => [x.position, x.url])).toEqual([
        [1, "https://news.example/news-story"],
      ]);
      expect(seenHits).toEqual([
        "https://news.example/static?id=1",
        "https://news.example/web-story",
        "https://news.example/news-story",
      ]);
    });

    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.fetch).toHaveBeenCalledWith(
      opaqueWrapper,
      expect.objectContaining({ method: "GET", redirect: "manual" }),
    );
    expect(mocks.fetch).toHaveBeenCalledWith(
      newsWrapper,
      expect.objectContaining({ method: "GET", redirect: "manual" }),
    );
  });

  it("keeps a redirect result when its destination cannot be resolved", async () => {
    const wrapper =
      "https://www.google.com/goto?url=CAESopaque&gsessionid=session-1";
    mocks.search.mockResolvedValue({ web: [web(wrapper, "Story")] });
    mocks.fetch.mockRejectedValueOnce(new Error("network down"));

    const result = await executeSearch(
      { ...options([]), query: "story" },
      context,
      logger,
    );

    expect(result.response.web?.map(x => x.url)).toEqual([wrapper]);
    expect(result.totalResultsCount).toBe(1);
  });

  it("does not fetch ordinary result URLs", async () => {
    mocks.search.mockResolvedValue({
      web: [web("https://example.com/article")],
    });

    const result = await executeSearch(options([]), context, logger);

    expect(result.response.web?.map(x => x.url)).toEqual([
      "https://example.com/article",
    ]);
    expect(mocks.fetch).not.toHaveBeenCalled();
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

describe("executeSearch combined domain filters and papers results", () => {
  it("forwards both includeDomains and excludeDomains to the search provider", async () => {
    mocks.search.mockResolvedValue({ web: [] });

    await executeSearch(
      {
        ...options([]),
        query: "api docs",
        includeDomains: ["example.com"],
        excludeDomains: ["blog.example.com"],
      },
      context,
      logger,
    );

    expect(mocks.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: "api docs site:example.com -site:blog.example.com",
        includeDomains: ["example.com"],
        excludeDomains: ["blog.example.com"],
      }),
    );
  });

  it("counts papers in totalResultsCount and resultCountsBySource without billing them", async () => {
    mocks.search.mockResolvedValue({
      web: [web("https://example.com/a", "A")],
    });

    const service = createService(
      {
        modules: defaultModules(),
        extensions: [
          {
            name: "test-papers",
            hooks: {
              "search.results": (hits, info) => {
                if (info.response) {
                  info.response.papers = [
                    {
                      paperId: "1",
                      primaryId: "arxiv:2105.05233",
                      title: "Paper 1",
                      abstract: "Abstract 1",
                      score: 0.9,
                    },
                    {
                      paperId: "2",
                      primaryId: "arxiv:2105.05234",
                      title: "Paper 2",
                      abstract: "Abstract 2",
                      score: 0.8,
                    },
                    {
                      paperId: "3",
                      primaryId: "arxiv:2105.05235",
                      title: "Paper 3",
                      abstract: "Abstract 3",
                      score: 0.7,
                    },
                  ];
                }
                return hits;
              },
            },
          },
        ],
      },
      coreParts(),
    );

    await withService(service, async () => {
      const result = await executeSearch(
        {
          ...options([]),
          limit: 2,
          sources: [{ type: "web" }, { type: "papers" }],
        },
        context,
        logger,
      );

      expect(result.response.web).toHaveLength(1);
      expect(result.response.papers).toHaveLength(2);
      expect(result.totalResultsCount).toBe(3);
      expect(result.billableResultsCount).toBe(1);
      expect(result.resultCountsBySource).toEqual({
        web: 1,
        images: 0,
        news: 0,
        papers: 2,
      });
    });
  });

  it("skips web search and bills 0 credits when only papers source is requested", async () => {
    const service = createService(
      {
        modules: defaultModules(),
        extensions: [
          {
            name: "test-papers-only",
            hooks: {
              "search.results": (hits, info) => {
                if (info.response) {
                  info.response.papers = [
                    {
                      paperId: "1",
                      primaryId: "arxiv:2105.05233",
                      title: "Paper 1",
                      abstract: "Abstract 1",
                      score: 0.9,
                    },
                  ];
                }
                return hits;
              },
            },
          },
        ],
      },
      coreParts(),
    );

    await withService(service, async () => {
      const result = await executeSearch(
        {
          ...options([]),
          sources: [{ type: "papers" }],
        },
        context,
        logger,
      );

      expect(mocks.search).not.toHaveBeenCalled();
      expect(result.response.papers).toHaveLength(1);
      expect(result.totalResultsCount).toBe(1);
      expect(result.billableResultsCount).toBe(0);
      expect(result.resultCountsBySource.papers).toBe(1);
    });
  });
});
