import { createServer } from "node:http";
import { z } from "zod";
import {
  ALLOW_TEST_SUITE_WEBSITE,
  concurrentIf,
  TEST_PRODUCTION,
  TEST_SELF_HOST,
  TEST_SUITE_WEBSITE,
} from "../lib";
import type { Identity } from "./lib";
import { expectMapToSucceed, getMapLinks, map, idmux } from "./lib";

let identity: Identity;

beforeAll(async () => {
  identity = await idmux({
    name: "map",
    concurrency: 100,
    credits: 1_000_000,
  });
}, 10_000);

// TODO: is map meant for self-host?
describe("Map tests", () => {
  const base = TEST_SUITE_WEBSITE;
  const parsedAllowLocal = z
    .stringbool()
    .safeParse(process.env.ALLOW_LOCAL_WEBHOOKS);
  const allowLocalWebhooks = parsedAllowLocal.success
    ? parsedAllowLocal.data
    : false;

  it.skipIf(!TEST_SELF_HOST || !allowLocalWebhooks)(
    "self-hosted map appends usable starting-page links and keeps sitemap-only results",
    async () => {
      let origin = "";
      const fixture = createServer((req, res) => {
        const page = req.url;
        if (page === "/robots.txt") {
          res.setHeader("Content-Type", "text/plain");
          res.end("User-agent: *\nDisallow: /hidden\n");
        } else if (page === "/sitemap.xml") {
          res.setHeader("Content-Type", "text/xml");
          res.end(`<urlset><url><loc>${origin}/listed</loc></url></urlset>`);
        } else if (page === "/") {
          res.setHeader("Content-Type", "text/html");
          res.end(
            '<a href="/extra">Extra</a><a href="/hidden">Hidden</a><a href="/image.png">Image</a>',
          );
        } else {
          res.writeHead(404).end();
        }
      });
      await new Promise<void>(resolve => {
        fixture.listen(0, "127.0.0.1", resolve);
      });
      try {
        const address = fixture.address();
        if (!address || typeof address === "string") {
          throw new Error("Fixture did not bind");
        }
        origin = `http://127.0.0.1:${address.port}`;
        const discovery = await map({ url: origin, timeout: 15_000 }, identity);
        expect(discovery.statusCode).toBe(200);
        const urls = getMapLinks(discovery).map(link => link.url);
        expect(urls).toContain(`${origin}/listed`);
        expect(urls).toContain(`${origin}/extra`);
        expect(urls.indexOf(`${origin}/listed`)).toBeLessThan(
          urls.indexOf(`${origin}/extra`),
        );
        expect(urls).not.toContain(`${origin}/hidden`);
        expect(urls).not.toContain(`${origin}/image.png`);

        const sitemap = await map(
          { url: origin, sitemap: "only", timeout: 15_000 },
          identity,
        );
        expect(sitemap.statusCode).toBe(200);
        const sitemapUrls = getMapLinks(sitemap).map(link => link.url);
        expect(sitemapUrls).toContain(`${origin}/listed`);
        expect(sitemapUrls).not.toContain(`${origin}/extra`);
      } finally {
        fixture.closeAllConnections();
        await new Promise<void>(resolve => {
          fixture.close(() => resolve());
        });
      }
    },
    35_000,
  );

  concurrentIf(ALLOW_TEST_SUITE_WEBSITE)(
    "basic map succeeds",
    async () => {
      const response = await map(
        {
          url: base,
        },
        identity,
      );

      expectMapToSucceed(response);
    },
    60_000,
  );

  concurrentIf(ALLOW_TEST_SUITE_WEBSITE)(
    "times out properly",
    async () => {
      const response = await map(
        {
          url: base,
          timeout: 1,
        },
        identity,
      );

      expect(response.statusCode).toBe(408);
      expect(response.body.success).toBe(false);
      expect(response.body.error).toContain("The map operation timed out");
    },
    10_000,
  );

  it.concurrent("handles query parameters correctly", async () => {
    const response = await map(
      {
        url: "https://www.hfea.gov.uk",
        sitemap: "only",
        useMock: "map-query-params",
        ignoreQueryParameters: false,
      },
      identity,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body.success).toBe(true);
    expect(
      getMapLinks(response).some(x =>
        x.url.match(
          /^https:\/\/www\.hfea\.gov\.uk\/choose-a-clinic\/clinic-search\/results\/?\?options=\d+$/,
        ),
      ),
    ).toBe(true);
  }, 60_000);

  it.concurrent("sitemap=only returns every URL of the sitemap", async () => {
    const payload: Parameters<typeof map>[0] = {
      url: "https://www.hfea.gov.uk",
      sitemap: "only",
      useMock: "map-sitemap-all-urls",
    };
    if (TEST_PRODUCTION) {
      payload.ignoreCache = true;
    }
    const response = await map(payload, identity);

    expect(response.statusCode).toBe(200);
    expect(response.body.success).toBe(true);

    // The first URL the sitemap yields used to be discarded, so
    // /first-page never made it into the response.
    const urls = getMapLinks(response).map(x => x.url);
    expect(urls).toContain("https://www.hfea.gov.uk/first-page");
    expect(urls).toContain("https://www.hfea.gov.uk/second-page");
    expect(urls).toContain("https://www.hfea.gov.uk/third-page");
  }, 60_000);

  it.concurrent("sitemap=only still respects a limit smaller than the sitemap", async () => {
    const payload: Parameters<typeof map>[0] = {
      url: "https://www.hfea.gov.uk",
      sitemap: "only",
      useMock: "map-sitemap-all-urls",
      limit: 2,
    };
    if (TEST_PRODUCTION) {
      payload.ignoreCache = true;
    }
    const response = await map(payload, identity);

    expect(response.statusCode).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.links.length).toBe(2);
  }, 60_000);

  it.concurrent("sitemap=only skips a deeply nested sitemap and returns the others", async () => {
    const payload: Parameters<typeof map>[0] = {
      url: "https://www.hfea.gov.uk",
      sitemap: "only",
      useMock: "map-sitemap-deeply-nested",
    };
    if (TEST_PRODUCTION) {
      payload.ignoreCache = true;
    }
    const response = await map(payload, identity);

    expect(response.statusCode).toBe(200);
    expect(response.body.success).toBe(true);

    const urls = getMapLinks(response).map(x => x.url);
    expect(urls).toContain("https://www.hfea.gov.uk/first-page");
    expect(urls).toContain("https://www.hfea.gov.uk/second-page");
  }, 60_000);

  it.concurrent("sitemap=only returns no links when the only sitemap is deeply nested", async () => {
    const payload: Parameters<typeof map>[0] = {
      url: "https://www.hfea.gov.uk",
      sitemap: "only",
      useMock: "map-sitemap-deeply-nested-only",
    };
    if (TEST_PRODUCTION) {
      payload.ignoreCache = true;
    }
    const response = await map(payload, identity);

    expect(response.statusCode).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.links).toEqual([]);
  }, 60_000);

  concurrentIf(ALLOW_TEST_SUITE_WEBSITE)(
    "sitemap=only respects limit",
    async () => {
      const response = await map(
        {
          url: base,
          sitemap: "only",
          limit: 10,
        },
        identity,
      );

      expect(response.statusCode).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.links.length).toBe(10);
    },
  );

  concurrentIf(ALLOW_TEST_SUITE_WEBSITE)(
    "reports whether a sitemap was found",
    async () => {
      const found = await map(
        {
          url: base,
          sitemap: "only",
          limit: 10,
        },
        identity,
      );

      expect(found.statusCode).toBe(200);
      expect(found.body.success).toBe(true);
      expect(found.body.sitemapFound).toBe(true);

      const skipped = await map(
        {
          url: base,
          sitemap: "skip",
          limit: 10,
        },
        identity,
      );

      expect(skipped.statusCode).toBe(200);
      expect(skipped.body.success).toBe(true);
      expect(skipped.body).not.toHaveProperty("sitemapFound");
    },
    60_000,
  );

  // TODO: port to new system
  it.concurrent("shows warning when results ≤ 1 and URL is not base domain", async () => {
    // Use a mock that returns 0 or 1 results to test the warning
    const response = await map(
      {
        url: "https://example.com/some/path",
        useMock: "map-empty", // This should return 0 or 1 results
      },
      identity,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body.success).toBe(true);

    // Assert the prerequisite condition
    expect(response.body.links.length).toBeLessThanOrEqual(1);

    // Check that the warning is present
    expect(response.body.warning).toBeDefined();
    expect(response.body.warning).toContain("Only");
    expect(response.body.warning).toContain("result(s) found");
    expect(response.body.warning).toContain("base domain");
    expect(response.body.warning).toContain("example.com");
  }, 60_000);

  it.concurrent("warns about crawl-only options it ignores", async () => {
    const response = await map(
      {
        url: "https://example.com/some/path",
        useMock: "map-empty",
        includePaths: ["^/blog/.*"],
        delay: 1,
        maxDiscoveryDepth: 1,
      },
      identity,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.warning).toContain(
      "have no effect on /map, so remove them from the request: includePaths, delay, maxDiscoveryDepth.",
    );
    expect(response.body.warning).toContain("base domain");
  }, 60_000);

  concurrentIf(ALLOW_TEST_SUITE_WEBSITE)(
    "handles redirects correctly",
    async () => {
      const payload: Parameters<typeof map>[0] = {
        url: "http://firecrawl.com",
        limit: 5,
        sitemap: "only",
        useMock: "map-redirect",
      };
      if (TEST_PRODUCTION) {
        payload.useIndex = false;
        payload.ignoreCache = true;
      }
      const response = await map(payload, identity);

      if (response.statusCode !== 200) {
        console.warn(
          "Map redirect test failed",
          JSON.stringify(response.body, null, 2),
        );
      }

      expect(response.statusCode).toBe(200);
      expect(response.body.success).toBe(true);
      const links = getMapLinks(response);
      expect(links.length).toBeGreaterThan(0);

      expect(links.every(link => link.url.includes("firecrawl.dev"))).toBe(
        true,
      );
      expect(links.every(link => !link.url.includes("firecrawl.com"))).toBe(
        true,
      );
    },
    60_000,
  );
});
