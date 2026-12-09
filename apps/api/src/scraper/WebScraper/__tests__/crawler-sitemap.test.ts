import { WebCrawler } from "../crawler";
import { getLinksFromSitemap } from "../sitemap";

vi.mock("../sitemap", () => ({
  getLinksFromSitemap: vi.fn(),
}));

describe("WebCrawler tryFetchSitemapLinks", () => {
  const mockGetLinksFromSitemap = vi.mocked(getLinksFromSitemap);

  beforeEach(() => {
    mockGetLinksFromSitemap.mockReset();
  });

  it("probes host-root sitemap.xml and sitemap-index.xml for subpath URLs", async () => {
    const probed: Array<string> = [];
    mockGetLinksFromSitemap.mockImplementation(async ({ sitemapUrl }) => {
      probed.push(sitemapUrl);
      if (sitemapUrl === "https://docs.example.com/sitemap-index.xml") {
        return 5;
      }
      return 0;
    });

    const crawler = new WebCrawler({
      jobId: "test-sitemap-index",
      initialUrl: "https://docs.example.com/it/guides/backend/",
      limit: 100,
    });

    const count = await crawler["tryFetchSitemapLinks"](
      "https://docs.example.com/it/guides/backend/",
      () => {},
    );

    expect(count).toBe(5);
    expect(probed).toContain(
      "https://docs.example.com/it/guides/backend/sitemap.xml",
    );
    expect(probed).toContain("https://docs.example.com/sitemap.xml");
    expect(probed).toContain("https://docs.example.com/sitemap-index.xml");
  });

  it("skips sitemap-index.xml when host-root sitemap.xml returns links", async () => {
    const probed: Array<string> = [];
    mockGetLinksFromSitemap.mockImplementation(async ({ sitemapUrl }) => {
      probed.push(sitemapUrl);
      if (sitemapUrl === "https://docs.example.com/sitemap.xml") {
        return 4;
      }
      return 0;
    });

    const crawler = new WebCrawler({
      jobId: "test-host-root-sitemap",
      initialUrl: "https://docs.example.com/advanced/",
      limit: 100,
    });

    const count = await crawler["tryFetchSitemapLinks"](
      "https://docs.example.com/advanced/",
      () => {},
    );

    expect(count).toBe(4);
    expect(probed).toContain("https://docs.example.com/advanced/sitemap.xml");
    expect(probed).toContain("https://docs.example.com/sitemap.xml");
    expect(probed).not.toContain("https://docs.example.com/sitemap-index.xml");
  });

  it("does not probe origin fallbacks for explicit xml sitemap URLs", async () => {
    const probed: Array<string> = [];
    mockGetLinksFromSitemap.mockImplementation(async ({ sitemapUrl }) => {
      probed.push(sitemapUrl);
      return 0;
    });

    const crawler = new WebCrawler({
      jobId: "test-explicit-xml",
      initialUrl: "https://example.com/",
      limit: 100,
    });

    await crawler["tryFetchSitemapLinks"](
      "https://example.com/custom-sitemap.xml",
      () => {},
    );

    expect(probed).toEqual(["https://example.com/custom-sitemap.xml"]);
  });
});
