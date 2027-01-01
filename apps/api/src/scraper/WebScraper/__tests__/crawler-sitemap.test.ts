import { WebCrawler } from "../crawler";
import { getLinksFromSitemap } from "../sitemap";
import { rewriteRedirectedHostUrl } from "../../../lib/validateUrl";

const redisSets = vi.hoisted(() => new Map<string, Set<string>>());

vi.mock("../sitemap", () => ({
  getLinksFromSitemap: vi.fn(),
}));

vi.mock("../../../lib/crawl-state-store", () => ({
  crawlStateStore: vi.fn(async () => ({
    sadd: async (key: string, value: string) => {
      let set = redisSets.get(key);
      if (!set) {
        set = new Set<string>();
        redisSets.set(key, set);
      }
      if (set.has(value)) {
        return 0;
      }
      set.add(value);
      return 1;
    },
    expire: async () => 1,
    pipeline: () => {
      const ops: Array<{ key: string; value: string }> = [];
      const pipe = {
        sadd(key: string, value: string) {
          ops.push({ key, value });
          return pipe;
        },
        async exec() {
          return ops.map(({ key, value }) => {
            let set = redisSets.get(key);
            if (!set) {
              set = new Set<string>();
              redisSets.set(key, set);
            }
            if (set.has(value)) {
              return [null, 0] as const;
            }
            set.add(value);
            return [null, 1] as const;
          });
        },
      };
      return pipe;
    },
  })),
}));

describe("WebCrawler tryFetchSitemapLinks", () => {
  const mockGetLinksFromSitemap = vi.mocked(getLinksFromSitemap);

  beforeEach(() => {
    mockGetLinksFromSitemap.mockReset();
    redisSets.clear();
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

  it("rewrites original-host sitemap locs before Rust filterLinks on redirected hosts while enforcing path and host scope", async () => {
    mockGetLinksFromSitemap.mockImplementation(
      async ({ sitemapUrl, urlsHandler }) => {
        if (sitemapUrl !== "https://docs.polars.io/sitemap.xml") {
          return 0;
        }
        const urls = [
          "https://docs.pola.rs/user-guide/transformations/",
          "https://docs.pola.rs/user-guide/transformations/joins/",
          "https://docs.pola.rs/user-guide/transformations/pivot/",
          "https://docs.pola.rs/user-guide/installation/",
          "https://docs.nanook.pola.rs/user-guide/transformations/other/",
        ];
        await urlsHandler(urls);
        return urls.length;
      },
    );

    const crawler = new WebCrawler({
      jobId: "test-redirect-sitemap-filter",
      initialUrl: "https://docs.polars.io/user-guide/transformations/",
      limit: 100,
    });

    const collected: Array<string> = [];
    const alias = {
      fromHostname: "docs.pola.rs",
      toOrigin: "https://docs.polars.io",
    };

    const count = await crawler.tryGetSitemap(
      urls => {
        collected.push(...urls);
      },
      true,
      false,
      30_000,
      undefined,
      undefined,
      0,
      candidate => rewriteRedirectedHostUrl(candidate, alias),
    );

    expect(count).toBeGreaterThan(0);
    expect(collected).toEqual([
      "https://docs.polars.io/user-guide/transformations/",
      "https://docs.polars.io/user-guide/transformations/joins/",
      "https://docs.polars.io/user-guide/transformations/pivot/",
    ]);
  });

  it("retains rewritten URLs from main-domain sitemap fallback when robots.txt points to the old host", async () => {
    mockGetLinksFromSitemap.mockImplementation(
      async ({ sitemapUrl, urlsHandler }) => {
        if (sitemapUrl !== "https://pola.rs/sitemap.xml") {
          return 0;
        }
        const urls = [
          "https://docs.pola.rs/user-guide/transformations/joins/",
          "https://docs.nanook.pola.rs/user-guide/transformations/sibling/",
        ];
        await urlsHandler(urls);
        return urls.length;
      },
    );

    const crawler = new WebCrawler({
      jobId: "test-redirect-main-domain-fallback",
      initialUrl: "https://docs.polars.io/user-guide/transformations/",
      limit: 100,
    });
    crawler.importRobotsTxt("Sitemap: https://docs.pola.rs/sitemap.xml\n");

    const collected: Array<string> = [];
    const alias = {
      fromHostname: "docs.pola.rs",
      toOrigin: "https://docs.polars.io",
    };

    const count = await crawler.tryGetSitemap(
      urls => {
        collected.push(...urls);
      },
      true,
      false,
      30_000,
      undefined,
      undefined,
      0,
      candidate => rewriteRedirectedHostUrl(candidate, alias),
    );

    expect(count).toBeGreaterThan(0);
    expect(collected).toEqual([
      "https://docs.polars.io/user-guide/transformations/joins/",
      "https://docs.polars.io/user-guide/transformations/",
    ]);
  });
});
