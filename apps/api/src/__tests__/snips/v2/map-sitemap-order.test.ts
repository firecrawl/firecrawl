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

type Route = { body: string; delayMs?: number };

async function serveSite(
  routes: (base: string) => Record<string, Route>,
): Promise<{ base: string; close: () => Promise<void> }> {
  let base = "";
  const server = http.createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://fixture").pathname;
    const route = routes(base)[path];
    if (route === undefined) {
      res.statusCode = 404;
      res.end();
      return;
    }
    const timer = setTimeout(() => {
      res.setHeader(
        "Content-Type",
        path === "/robots.txt" ? "text/plain" : "application/xml",
      );
      res.end(route.body);
    }, route.delayMs ?? 0);
    res.on("close", () => clearTimeout(timer));
  });

  await new Promise<void>(resolve => {
    server.listen(0, "0.0.0.0", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Failed to start the sitemap fixture site");
  }
  base = `http://127.0.0.1:${address.port}`;

  return {
    base,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>(resolve => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}

const children = (base: string, prefix: string) =>
  Array.from({ length: CHILDREN }, (_, i) => `${base}/${prefix}-${i + 1}.xml`);

const childRoutes = (base: string, prefix: string, docsChild: boolean) =>
  Object.fromEntries(
    children(base, prefix).map((url, i) => [
      new URL(url).pathname,
      {
        body: urlset([
          docsChild && i === CHILDREN - 1
            ? `${base}/docs/target`
            : `${base}/other/${prefix}-${i + 1}`,
        ]),
      },
    ]),
  );

const mapDocsPaths = async (base: string) => {
  const response = await map(
    { url: `${base}/docs`, sitemap: "only" },
    identity,
  );
  expectMapToSucceed(response);
  return getMapLinks(response).map(x => new URL(x.url).pathname);
};

describeIf(TEST_SELF_HOST && !HAS_PROXY)("Map sitemap source order", () => {
  // A slow first-listed index holds the /docs page; a fast later index has
  // enough children to fill the sitemap file budget on its own.
  it("sitemap=only reads robots.txt sitemaps in listed order", async () => {
    const site = await serveSite(base => ({
      "/robots.txt": {
        body: `User-agent: *\nAllow: /\nSitemap: ${base}/index-a.xml\nSitemap: ${base}/index-b.xml\n`,
      },
      "/index-a.xml": {
        body: sitemapindex(children(base, "a")),
        delayMs: 1500,
      },
      "/index-b.xml": { body: sitemapindex(children(base, "b")) },
      ...childRoutes(base, "a", true),
      ...childRoutes(base, "b", false),
    }));
    try {
      expect(await mapDocsPaths(site.base)).toContain("/docs/target");
    } finally {
      await site.close();
    }
  }, 60_000);

  it("sitemap=only moves past a sitemap that never answers", async () => {
    const site = await serveSite(base => ({
      "/robots.txt": {
        body: `User-agent: *\nAllow: /\nSitemap: ${base}/stalled.xml\nSitemap: ${base}/index-a.xml\n`,
      },
      "/stalled.xml": { body: urlset([]), delayMs: 120_000 },
      "/index-a.xml": { body: sitemapindex(children(base, "a")) },
      ...childRoutes(base, "a", true),
    }));
    try {
      expect(await mapDocsPaths(site.base)).toContain("/docs/target");
    } finally {
      await site.close();
    }
  }, 60_000);
});
