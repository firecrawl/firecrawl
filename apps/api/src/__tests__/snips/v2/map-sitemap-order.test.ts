import http from "node:http";
import { describeIf, HAS_PROXY, TEST_SELF_HOST } from "../lib";
import type { Identity } from "./lib";
import { expectMapToSucceed, getMapLinks, idmux, map } from "./lib";

let identity: Identity;

beforeAll(async () => {
  identity = await idmux({
    name: "map-sitemap-order",
    concurrency: 20,
    credits: 1_000_000,
  });
}, 10_000);

const urlset = (urls: Array<string>) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(u => `<url><loc>${u}</loc></url>`).join("")}</urlset>`;

const sitemapindex = (urls: Array<string>) =>
  `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(u => `<sitemap><loc>${u}</loc></sitemap>`).join("")}</sitemapindex>`;

const CHILDREN = 18;

// robots.txt lists a slow index whose last child holds the /docs pages, then a
// fast index whose children fill the sitemap file budget. The first-listed
// index must win the budget however fast the later one answers.
describeIf(TEST_SELF_HOST && !HAS_PROXY)("Map sitemap source order", () => {
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const path = new URL(req.url ?? "/", "http://fixture").pathname;
      const children = (prefix: string) =>
        Array.from(
          { length: CHILDREN },
          (_, i) => `${base}/${prefix}-${i + 1}.xml`,
        );

      let body: string | undefined;
      let delayMs = 0;
      if (path === "/robots.txt") {
        res.setHeader("Content-Type", "text/plain");
        res.end(
          `User-agent: *\nAllow: /\nSitemap: ${base}/index-a.xml\nSitemap: ${base}/index-b.xml\n`,
        );
        return;
      } else if (path === "/index-a.xml") {
        body = sitemapindex(children("a"));
        delayMs = 1500;
      } else if (path === "/index-b.xml") {
        body = sitemapindex(children("b"));
      } else if (path === `/a-${CHILDREN}.xml`) {
        body = urlset([`${base}/docs/target`]);
      } else if (/^\/[ab]-\d+\.xml$/.test(path)) {
        body = urlset([`${base}/other${path.replace(".xml", "")}`]);
      }

      setTimeout(() => {
        if (body === undefined) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("Content-Type", "application/xml");
        res.end(body);
      }, delayMs);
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

  it("sitemap=only reads robots.txt sitemaps in listed order", async () => {
    const response = await map(
      {
        url: `${base}/docs`,
        sitemap: "only",
        ignoreCache: true,
      },
      identity,
    );

    expectMapToSucceed(response);
    expect(getMapLinks(response).map(x => new URL(x.url).pathname)).toContain(
      "/docs/target",
    );
  }, 60_000);
});
