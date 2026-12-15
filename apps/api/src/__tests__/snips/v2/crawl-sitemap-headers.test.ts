import http from "node:http";
import { describeIf, HAS_PROXY, TEST_SELF_HOST } from "../lib";
import type { Identity } from "./lib";
import { crawl, idmux, scrapeTimeout } from "./lib";

const HEADER = "x-sitemap-test";

let identity: Identity;

beforeAll(async () => {
  identity = await idmux({
    name: "crawl-sitemap-headers",
    concurrency: 20,
    credits: 1_000_000,
  });
}, 10_000);

// The fixture site serves its sitemap only to requests carrying HEADER, and
// the page it lists is linked from nowhere else.
describeIf(TEST_SELF_HOST && !HAS_PROXY)("Crawl sitemap custom headers", () => {
  const sitemapHeaders: Array<string | undefined> = [];
  const otherHostHeaders: Array<string | undefined> = [];
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const path = new URL(req.url ?? "/", "http://fixture").pathname;
      const value = req.headers[HEADER];
      const headerValue = Array.isArray(value) ? value[0] : value;

      if (path === "/robots.txt") {
        // Same server, other hostname: stands in for a third-party sitemap host.
        res.setHeader("Content-Type", "text/plain");
        res.end(
          `User-agent: *\nAllow: /\nSitemap: ${base.replace("127.0.0.1", "127.0.0.2")}/other-host-sitemap.xml\n`,
        );
      } else if (path === "/other-host-sitemap.xml") {
        otherHostHeaders.push(headerValue);
        res.statusCode = 404;
        res.end();
      } else if (path === "/sitemap.xml") {
        sitemapHeaders.push(headerValue);
        if (headerValue === undefined) {
          res.statusCode = 403;
          res.end();
          return;
        }
        res.setHeader("Content-Type", "application/xml");
        res.end(
          `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${base}/${headerValue}/from-sitemap/</loc></url></urlset>`,
        );
      } else {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(
          `<html><head><title>${path}</title></head><body><h1>${path}</h1></body></html>`,
        );
      }
    });

    await new Promise<void>(resolve => {
      server.listen(0, "0.0.0.0", resolve);
    });
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Failed to start the sitemap fixture site");
    }
    base = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => {
      server.close(() => {
        resolve();
      });
    });
  });

  const crawledPaths = (data: Array<{ metadata?: { url?: string } }>) =>
    data.map(doc => new URL(doc.metadata?.url ?? base).pathname);

  it.concurrent(
    "sends the crawl's custom headers when fetching the sitemap",
    async () => {
      const results = await crawl(
        {
          url: base + "/",
          limit: 5,
          crawlEntireDomain: true,
          scrapeOptions: { headers: { [HEADER]: "with-header" } },
        },
        identity,
      );

      expect(sitemapHeaders).toContain("with-header");
      expect(crawledPaths(results.data)).toContain(
        "/with-header/from-sitemap/",
      );
      expect(otherHostHeaders.length).toBeGreaterThan(0);
      expect(otherHostHeaders).not.toContain("with-header");
    },
    5 * scrapeTimeout,
  );

  it.concurrent(
    "finds nothing from a sitemap that requires a header the crawl does not send",
    async () => {
      const results = await crawl(
        { url: base + "/no-header/", limit: 5, crawlEntireDomain: true },
        identity,
      );

      expect(sitemapHeaders).toContain(undefined);
      expect(
        crawledPaths(results.data).some(path =>
          path.endsWith("/from-sitemap/"),
        ),
      ).toBe(false);
    },
    5 * scrapeTimeout,
  );
});
