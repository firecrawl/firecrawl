import { beforeEach, describe, expect, it, vi } from "vitest";

const mockConfig = vi.hoisted(() => ({
  SERP_SCRAPE_WARNING: undefined as boolean | undefined,
  SERP_SCRAPE_WARNING_TEAM_IDS: undefined as Array<string> | undefined,
  SERP_SCRAPE_WARNING_ROLLOUT_PERCENT: 0,
}));

vi.mock("../config", () => ({ config: mockConfig }));

import {
  detectSerpPage,
  resolveSerpRedirect,
  resolveSerpRedirects,
  serpScrapeWarning,
  serpScrapeWarningEnabled,
} from "./serp-url";

describe("detectSerpPage", () => {
  it.each([
    ["https://www.google.com/search?q=firecrawl", "Google"],
    ["https://google.com/search?q=firecrawl&hl=en", "Google"],
    ["https://www.google.co.uk/search?q=firecrawl", "Google"],
    ["https://www.google.com/search/?q=firecrawl", "Google"],
    ["https://www.bing.com/search?q=firecrawl", "Bing"],
    ["https://duckduckgo.com/?q=firecrawl", "DuckDuckGo"],
    ["https://html.duckduckgo.com/html/?q=firecrawl", "DuckDuckGo"],
    ["https://search.brave.com/search?q=firecrawl", "Brave"],
    ["https://search.yahoo.com/search?p=firecrawl", "Yahoo"],
    ["https://search.yahoo.co.jp/search?p=firecrawl", "Yahoo"],
    ["https://search.yahoo.com/search;_ylt=abc?p=firecrawl", "Yahoo"],
    ["https://lite.duckduckgo.com/lite/?q=firecrawl", "DuckDuckGo"],
    ["https://www.baidu.com/s?wd=firecrawl", "Baidu"],
    ["https://yandex.ru/search/?text=firecrawl", "Yandex"],
    ["https://www.ecosia.org/search?q=firecrawl", "Ecosia"],
    ["https://www.startpage.com/sp/search?query=firecrawl", "Startpage"],
  ])("detects %s as %s", (url, engine) => {
    expect(detectSerpPage(url)).toEqual({ engine, query: "firecrawl" });
  });

  it("decodes the query and caps its length", () => {
    expect(
      detectSerpPage("https://www.google.com/search?q=web+scraping%20api"),
    ).toEqual({ engine: "Google", query: "web scraping api" });
    const long = "a".repeat(500);
    expect(
      detectSerpPage(`https://www.bing.com/search?q=${long}`)?.query,
    ).toHaveLength(200);
  });

  it.each([
    // Other pages on search engine domains
    "https://www.google.com/",
    "https://www.google.com/maps/place/Paris",
    "https://www.google.com/search",
    "https://www.google.com/search?q=",
    "https://scholar.google.com/scholar?q=firecrawl",
    "https://docs.google.com/document/d/abc/edit",
    "https://www.bing.com/maps?q=paris",
    "https://duckduckgo.com/about",
    "https://www.baidu.com/s",
    "https://duckduckgo.com/about?q=firecrawl",
    "https://search.yahoo.com/searchfoo?p=firecrawl",
    // Look-alike hosts
    "https://google.example.com/search?q=firecrawl",
    "https://notgoogle.com/search?q=firecrawl",
    "https://example.com/search?q=firecrawl",
    // Not a URL
    "not a url",
    "ftp://www.google.com/search?q=firecrawl",
  ])("ignores %s", url => {
    expect(detectSerpPage(url)).toBeNull();
  });
});

const redirectResponse = (location?: string, status = 302) => ({
  status,
  headers: {
    get: (name: string) =>
      name.toLowerCase() === "location" ? (location ?? null) : null,
  },
  body: null,
});

describe("resolveSerpRedirect", () => {
  it.each([
    [
      "https://www.google.com/url?q=https://example.com/article%3Fid%3D1&sa=U&ved=abc",
      "https://example.com/article?id=1",
    ],
    [
      "https://www.google.co.uk/url?sa=t&url=https%3A%2F%2Fexample.com%2Fa",
      "https://example.com/a",
    ],
    [
      "https://google.com/goto?url=https://example.com/b",
      "https://example.com/b",
    ],
  ])("resolves %s from the query string", async (url, target) => {
    const fetchImpl = vi.fn(async (_url: string, _init: unknown) =>
      redirectResponse(),
    );
    await expect(resolveSerpRedirect(url, { fetch: fetchImpl })).resolves.toBe(
      target,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    "https://example.com/url?q=https://other.com",
    "https://www.google.com/search?q=firecrawl",
    "https://docs.google.com/url?q=https://example.com",
    "https://google.vercel.app/url?q=https://example.com",
    "ftp://www.google.com/url?q=https://example.com",
    "https://example.com/article",
    "not a url",
  ])("leaves %s unchanged", async url => {
    const fetchImpl = vi.fn(async (_url: string, _init: unknown) =>
      redirectResponse(),
    );
    await expect(resolveSerpRedirect(url, { fetch: fetchImpl })).resolves.toBe(
      url,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("resolves an opaque goto wrapper with a non-following GET", async () => {
    const wrapper =
      "https://www.google.com/goto?url=CAESabc&gsessionid=session-1";
    const fetchImpl = vi.fn(async (_url: string, _init: unknown) =>
      redirectResponse("https://example.com/story?id=7"),
    );

    await expect(
      resolveSerpRedirect(wrapper, { fetch: fetchImpl }),
    ).resolves.toBe("https://example.com/story?id=7");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe(wrapper);
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({
      method: "GET",
      redirect: "manual",
    });
  });

  it("resolves nested Google redirect hops", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: unknown) =>
      redirectResponse(
        "/url?q=https%3A%2F%2Fexample.com%2Ffinal%3Ffrom%3Dgoto",
      ),
    );

    await expect(
      resolveSerpRedirect("https://www.google.com/goto?url=CAESabc", {
        fetch: fetchImpl,
      }),
    ).resolves.toBe("https://example.com/final?from=goto");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("stops following nested redirect wrappers after the hop limit", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async (_url: string, _init: unknown) => {
      calls += 1;
      return redirectResponse(`https://www.google.com/goto?url=CAES${calls}`);
    });

    await expect(
      resolveSerpRedirect("https://www.google.com/goto?url=CAES0", {
        fetch: fetchImpl,
      }),
    ).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });

  it.each([
    [
      "the request throws",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    ],
    [
      "the response is not a redirect",
      vi.fn(async () => redirectResponse(undefined, 200)),
    ],
    ["the redirect has no location", vi.fn(async () => redirectResponse())],
    [
      "the redirect location is not http(s)",
      vi.fn(async () => redirectResponse("javascript:alert(1)")),
    ],
    [
      "the redirect location is malformed",
      vi.fn(async () => redirectResponse("http://[")),
    ],
  ])("returns null when %s", async (_name, fetchImpl) => {
    await expect(
      resolveSerpRedirect("https://www.google.com/goto?url=CAESabc", {
        fetch: fetchImpl,
      }),
    ).resolves.toBeNull();
  });

  it.each([
    "https://www.google.com/goto",
    "https://www.google.com/url",
    "https://www.google.com/url?q=not-a-url",
  ])("returns null for %s when no target can be resolved", async url => {
    const fetchImpl = vi.fn(async (_url: string, _init: unknown) =>
      redirectResponse(undefined, 200),
    );
    await expect(
      resolveSerpRedirect(url, { fetch: fetchImpl }),
    ).resolves.toBeNull();
  });
});

describe("resolveSerpRedirects", () => {
  it("dedupes wrappers and resolves them with bounded concurrency", async () => {
    const fetchImpl = vi.fn(async (url: string, _init: unknown) =>
      url.endsWith("CAESa")
        ? redirectResponse("https://example.com/a")
        : redirectResponse("https://example.com/b"),
    );
    const resolved = await resolveSerpRedirects(
      [
        "https://www.google.com/goto?url=CAESa",
        "https://example.com/plain",
        "https://www.google.com/goto?url=CAESa",
        "https://www.google.com/goto?url=CAESb",
      ],
      { fetch: fetchImpl, concurrency: 1 },
    );

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(resolved.get("https://www.google.com/goto?url=CAESa")).toBe(
      "https://example.com/a",
    );
    expect(resolved.get("https://example.com/plain")).toBe(
      "https://example.com/plain",
    );
    expect(resolved.get("https://www.google.com/goto?url=CAESb")).toBe(
      "https://example.com/b",
    );
  });
});

describe("serpScrapeWarning", () => {
  it("names the engine and points to /search", () => {
    const warning = serpScrapeWarning("Google");
    expect(warning).toContain("Google search results page");
    expect(warning).toContain("/search endpoint");
    expect(warning).toContain("https://docs.firecrawl.dev/features/search");
  });
});

describe("serpScrapeWarningEnabled", () => {
  beforeEach(() => {
    mockConfig.SERP_SCRAPE_WARNING = undefined;
    mockConfig.SERP_SCRAPE_WARNING_TEAM_IDS = undefined;
    mockConfig.SERP_SCRAPE_WARNING_ROLLOUT_PERCENT = 0;
  });

  it("is off by default", () => {
    expect(serpScrapeWarningEnabled("team-a")).toBe(false);
  });

  it("is on for every team when SERP_SCRAPE_WARNING is set", () => {
    mockConfig.SERP_SCRAPE_WARNING = true;
    expect(serpScrapeWarningEnabled("team-a")).toBe(true);
  });

  it("is on only for listed teams", () => {
    mockConfig.SERP_SCRAPE_WARNING_TEAM_IDS = ["team-a"];
    expect(serpScrapeWarningEnabled("team-a")).toBe(true);
    expect(serpScrapeWarningEnabled("team-b")).toBe(false);
  });

  it("follows the rollout percent", () => {
    mockConfig.SERP_SCRAPE_WARNING_ROLLOUT_PERCENT = 100;
    expect(serpScrapeWarningEnabled("team-a")).toBe(true);
  });
});
