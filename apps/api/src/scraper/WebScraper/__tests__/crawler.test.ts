// crawler.test.ts
import { WebCrawler } from "../crawler";
import axios from "axios";
import robotsParser from "robots-parser";
import { filterLinks, matchPathPatterns } from "@mendable/firecrawl-rs";

vi.mock("axios");
vi.mock("robots-parser");
vi.mock("@mendable/firecrawl-rs", async importOriginal => {
  const actual = await importOriginal<{
    filterLinks: typeof filterLinks;
    matchPathPatterns: typeof matchPathPatterns;
  }>();
  return {
    ...actual,
    filterLinks: vi.fn(actual.filterLinks),
    matchPathPatterns: vi.fn(actual.matchPathPatterns),
  };
});

describe("WebCrawler", () => {
  let crawler: WebCrawler;
  const mockAxios = vi.mocked(axios, true);
  const mockRobotsParser = vi.mocked(robotsParser);

  beforeEach(() => {
    // Setup default mocks
    mockAxios.get.mockImplementation(url => {
      if (url.includes("robots.txt")) {
        return Promise.resolve({ data: "User-agent: *\nAllow: /" });
      } else if (url.includes("sitemap.xml")) {
        return Promise.resolve({ data: "sitemap content" }); // You would normally parse this to URLs
      }
      return Promise.resolve({ data: "<html></html>" });
    });

    mockRobotsParser.mockReturnValue({
      isAllowed: vi.fn().mockReturnValue(true),
      isDisallowed: vi.fn().mockReturnValue(false),
      isExplicitlyDisallowed: vi.fn().mockReturnValue(false),
      getMatchingLineNumber: vi.fn().mockReturnValue(0),
      getCrawlDelay: vi.fn().mockReturnValue(0),
      getSitemaps: vi.fn().mockReturnValue([]),
      getPreferredHost: vi.fn().mockReturnValue("example.com"),
    });
  });

  it("should respect the limit parameter by not returning more links than specified", async () => {
    const initialUrl = "http://example.com";
    const limit = 2; // Set a limit for the number of links

    crawler = new WebCrawler({
      jobId: "TEST",
      initialUrl,
      includes: [],
      excludes: [],
      limit, // Apply the limit
      maxCrawledDepth: 10,
    });

    // Mock sitemap fetching function to return more links than the limit
    crawler["tryFetchSitemapLinks"] = vi
      .fn()
      .mockResolvedValue([
        initialUrl,
        initialUrl + "/page1",
        initialUrl + "/page2",
        initialUrl + "/page3",
      ]);

    const filteredLinks = await crawler["filterLinks"](
      [
        initialUrl,
        initialUrl + "/page1",
        initialUrl + "/page2",
        initialUrl + "/page3",
      ],
      limit,
      10,
    );

    expect(filteredLinks.links.length).toBe(limit); // Check if the number of results respects the limit
    expect(filteredLinks.links).toEqual([initialUrl, initialUrl + "/page1"]);
  });

  it("should filter subdomain URLs with includePaths when allowSubdomains is true", async () => {
    const initialUrl = "https://example.com";

    crawler = new WebCrawler({
      jobId: "TEST",
      initialUrl,
      includes: ["^/pricing$"], // Only allow /pricing path
      excludes: [],
      limit: 10,
      maxCrawledDepth: 10,
      allowSubdomains: true,
    });

    const linksToFilter = [
      "https://example.com/pricing", // Should pass: base domain + /pricing
      "https://example.com/blog", // Should fail: base domain but wrong path
      "https://sub.example.com/pricing", // Should pass: subdomain + /pricing
      "https://sub.example.com/about", // Should fail: subdomain but wrong path
      "https://other.example.com/pricing", // Should pass: subdomain + /pricing
      "https://other.example.com/contact", // Should fail: subdomain but wrong path
    ];

    const filteredLinks = await crawler["filterLinks"](linksToFilter, 10, 10);

    expect(filteredLinks.links.length).toBe(3);
    expect(filteredLinks.links).toContain("https://example.com/pricing");
    expect(filteredLinks.links).toContain("https://sub.example.com/pricing");
    expect(filteredLinks.links).toContain("https://other.example.com/pricing");

    // Verify denied links
    expect(filteredLinks.denialReasons.has("https://example.com/blog")).toBe(
      true,
    );
    expect(
      filteredLinks.denialReasons.has("https://sub.example.com/about"),
    ).toBe(true);
    expect(
      filteredLinks.denialReasons.has("https://other.example.com/contact"),
    ).toBe(true);
  });

  it("should filter subdomain URLs with includePaths using regexOnFullURL", async () => {
    const initialUrl = "https://example.com";

    crawler = new WebCrawler({
      jobId: "TEST",
      initialUrl,
      includes: [String.raw`^https://([a-z0-9-]+\.)?example\.com/pricing$`], // Full URL pattern
      excludes: [],
      limit: 10,
      maxCrawledDepth: 10,
      allowSubdomains: true,
      regexOnFullURL: true,
    });

    const linksToFilter = [
      "https://example.com/pricing", // Should pass: matches pattern
      "https://example.com/pricing/details", // Should fail: doesn't match exact pattern
      "https://sub.example.com/pricing", // Should pass: subdomain + /pricing
      "https://api.example.com/pricing", // Should pass: subdomain + /pricing
      "https://sub.example.com/blog", // Should fail: wrong path
    ];

    const filteredLinks = await crawler["filterLinks"](linksToFilter, 10, 10);

    expect(filteredLinks.links.length).toBe(3);
    expect(filteredLinks.links).toContain("https://example.com/pricing");
    expect(filteredLinks.links).toContain("https://sub.example.com/pricing");
    expect(filteredLinks.links).toContain("https://api.example.com/pricing");

    // Verify denied links
    expect(
      filteredLinks.denialReasons.has("https://example.com/pricing/details"),
    ).toBe(true);
    expect(
      filteredLinks.denialReasons.has("https://sub.example.com/blog"),
    ).toBe(true);
  });

  it("can validate the source URL without applying maxDiscoveryDepth", async () => {
    const initialUrl = "https://example.com/blog";

    crawler = new WebCrawler({
      jobId: "TEST",
      initialUrl,
      includes: ["^/blog"],
      excludes: [],
      limit: 10,
      maxCrawledDepth: 10,
      maxDiscoveryDepth: 0,
      currentDiscoveryDepth: 0,
    });

    const discoveryResult = await crawler["filterLinks"]([initialUrl], 1, 10);
    expect(discoveryResult.links).toEqual([]);

    const sourceValidationResult = await crawler["filterLinks"](
      [initialUrl],
      1,
      10,
      false,
      false,
      true,
    );
    expect(sourceValidationResult.links).toEqual([initialUrl]);
  });

  it("reports the matching exclude pattern from native filterLinks without re-running regexes in JS", async () => {
    const initialUrl = "https://example.com";
    const nestedQuantifier = "^/(a+)+b$";
    const matchingExclude = "^/a+!";
    const longPathUrl = `https://example.com/${"a".repeat(35)}!`;

    crawler = new WebCrawler({
      jobId: "TEST",
      initialUrl,
      includes: [],
      excludes: [nestedQuantifier, matchingExclude],
      limit: 10,
      maxCrawledDepth: 10,
    });

    const start = performance.now();
    const result = await crawler.filterLinks(
      ["https://example.com/ok", longPathUrl],
      10,
      10,
    );
    const elapsedMs = performance.now() - start;

    expect(result.links).toEqual(["https://example.com/ok"]);
    expect(result.denialReasons.get(longPathUrl)).toContain(
      `matches the exclude pattern "${matchingExclude}"`,
    );
    expect(elapsedMs).toBeLessThan(1000);
  });

  it("reports the matching exclude pattern for excluded external links", async () => {
    const initialUrl = "https://example.com";
    const externalUrl = "https://blocked.example.org/article";

    crawler = new WebCrawler({
      jobId: "TEST",
      initialUrl,
      includes: [],
      excludes: [String.raw`blocked\.example\.org`],
      limit: 10,
      maxCrawledDepth: 10,
      allowExternalContentLinks: true,
    });

    const result = await crawler.filterLinks(
      ["https://example.com/ok", externalUrl],
      10,
      10,
    );

    expect(result.links).toEqual(["https://example.com/ok"]);
    expect(result.denialReasons.get(externalUrl)).toContain(
      String.raw`matches the exclude pattern "blocked\.example\.org"`,
    );
  });

  it("uses the native pattern matcher in the JS fallback for excludes and includes", async () => {
    const initialUrl = "https://example.com";
    const nestedQuantifier = "^/(a+)+b$";
    const excludedUrl = `https://example.com/${"a".repeat(35)}!`;
    const excludedExternalUrl = "https://blocked.example.org/docs/article";
    const keptUrl = "https://example.com/docs/guide";
    const notIncludedUrl = "https://example.com/other/page";

    vi.mocked(filterLinks).mockRejectedValueOnce(
      new Error("native filter failed"),
    );
    vi.mocked(matchPathPatterns).mockClear();

    crawler = new WebCrawler({
      jobId: "TEST",
      initialUrl,
      includes: [nestedQuantifier, "^/docs/"],
      excludes: [nestedQuantifier, "^/a+!", String.raw`blocked\.example\.org`],
      limit: 10,
      maxCrawledDepth: 10,
      allowBackwardCrawling: true,
      allowExternalContentLinks: true,
    });

    const start = performance.now();
    const result = await crawler.filterLinks(
      [excludedUrl, excludedExternalUrl, keptUrl, notIncludedUrl],
      10,
      10,
    );
    const elapsedMs = performance.now() - start;

    expect(matchPathPatterns).toHaveBeenCalledTimes(2);
    expect(result.links).toEqual([keptUrl]);
    expect(result.denialReasons.get(excludedUrl)).toContain(
      'matches the exclude pattern "^/a+!"',
    );
    expect(result.denialReasons.get(excludedExternalUrl)).toContain(
      String.raw`matches the exclude pattern "blocked\.example\.org"`,
    );
    expect(result.denialReasons.get(notIncludedUrl)).toContain(
      "does not match any of the regex patterns you provided in the includePaths parameter",
    );
    expect(elapsedMs).toBeLessThan(1000);
  });

  it("allows canonical non-trailing-slash seed path for trailing-slash subpath crawls", async () => {
    const initialUrl = "https://example.com/docs/";
    const links = [
      "https://example.com/docs",
      "https://example.com/docs/",
      "https://example.com/docs/guide",
      "https://example.com/docsearch",
    ];

    crawler = new WebCrawler({
      jobId: "TEST",
      initialUrl,
      includes: [],
      excludes: [],
      limit: 10,
      maxCrawledDepth: 10,
      allowBackwardCrawling: false,
    });

    const nativeResult = await crawler.filterLinks(links, 10, 10);
    expect(nativeResult.links).toEqual([
      "https://example.com/docs",
      "https://example.com/docs/",
      "https://example.com/docs/guide",
    ]);
    expect(
      nativeResult.denialReasons.get("https://example.com/docsearch"),
    ).toContain("outside the initial URL's path hierarchy");

    vi.mocked(filterLinks).mockRejectedValueOnce(
      new Error("native filter failed"),
    );
    const fallbackResult = await crawler.filterLinks(links, 10, 10);
    expect(fallbackResult.links).toEqual([
      "https://example.com/docs",
      "https://example.com/docs/",
      "https://example.com/docs/guide",
    ]);
    expect(
      fallbackResult.denialReasons.get("https://example.com/docsearch"),
    ).toContain("outside the initial URL's path hierarchy");
  });

  it("should stop sitemap discovery when the configured file limit is reached", async () => {
    const initialUrl = "https://example.com";
    crawler = new WebCrawler({
      jobId: "TEST",
      initialUrl,
      sitemapMaxFiles: 1,
    });

    crawler["sitemapsHit"].add(initialUrl + "/sitemap.xml");
    const fetchSitemap = vi.fn().mockResolvedValue(0);
    crawler["tryFetchSitemapLinks"] = fetchSitemap;

    await crawler.tryGetSitemap(vi.fn(), true, true, 1000);

    expect(fetchSitemap).not.toHaveBeenCalled();
  });
});
