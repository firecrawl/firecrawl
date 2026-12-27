import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../scrapeURL", () => ({ scrapeURL: vi.fn() }));
vi.mock("xml2js", { spy: true });

import { parseStringPromise } from "xml2js";
import { scrapeURL } from "../../scrapeURL";
import { getLinksFromSitemap, MAX_XML2JS_SITEMAP_LENGTH } from "../sitemap";
import { logger } from "../../../lib/logger";

async function linksFrom(rawHtml: string) {
  vi.mocked(scrapeURL).mockResolvedValueOnce({
    success: true,
    document: { rawHtml, metadata: { statusCode: 200, proxyUsed: "basic" } },
  });
  const urls: Array<string> = [];
  const count = await getLinksFromSitemap(
    {
      sitemapUrl: "https://example.com/sitemap.xml",
      urlsHandler: found => {
        urls.push(...found);
      },
      zeroDataRetention: false,
    },
    logger,
    "crawl-1",
    new Set(),
  );
  return { count, urls };
}

const page = (id: number | string, extra = "") =>
  `<url><loc>https://example.com/${id}</loc>${extra}</url>`;
const urlset = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>`;
const alternate = `<xhtml:link rel="alternate" hreflang="de" href="https://example.com/de"/>`;
const twoPages = {
  count: 2,
  urls: ["https://example.com/1", "https://example.com/2"],
};

beforeEach(() => {
  vi.mocked(scrapeURL).mockReset();
  vi.mocked(parseStringPromise).mockClear();
});

describe("getLinksFromSitemap with a sitemap the strict parser rejects", () => {
  it.each([
    ["an undeclared prefix", urlset(page(1, alternate) + page(2))],
    ["a blank line before the declaration", "\n" + urlset(page(1) + page(2))],
  ])("reads %s without xml2js", async (_, xml) => {
    expect(await linksFrom(xml)).toEqual(twoPages);
    expect(parseStringPromise).not.toHaveBeenCalled();
  });

  it.each([
    ["an HTML entity", urlset(page(1, "<t>a&nbsp;b</t>") + page(2))],
    [
      "deep nesting",
      urlset(page(1, "<a>".repeat(40) + "</a>".repeat(40)) + page(2)),
    ],
    [
      "a comment before the declaration",
      "<!-- c -->\n" + urlset(page(1) + page(2)),
    ],
  ])("reads %s through xml2js", async (_, xml) => {
    expect(await linksFrom(xml)).toEqual(twoPages);
    expect(parseStringPromise).toHaveBeenCalledTimes(1);
  });

  it("returns nothing for HTML served as a sitemap", async () => {
    const html = "<!DOCTYPE html><html><head><title>x</title></head></html>";
    expect(await linksFrom(html)).toEqual({ count: 0, urls: [] });
  });

  it("reads a large document with an undeclared prefix without xml2js", async () => {
    const pages = Math.ceil(MAX_XML2JS_SITEMAP_LENGTH / alternate.length);
    const body = Array.from({ length: pages }, (_, i) => page(i, alternate));
    const { count, urls } = await linksFrom(urlset(body.join("")));
    expect(count).toBe(pages);
    expect(urls.at(-1)).toBe(`https://example.com/${pages - 1}`);
    expect(parseStringPromise).not.toHaveBeenCalled();
  });

  it("skips a large document that only xml2js could read", async () => {
    const padding = `<!--${"x".repeat(MAX_XML2JS_SITEMAP_LENGTH)}-->`;
    const xml = urlset(padding + page(1, "<t>a&nbsp;b</t>"));
    expect(await linksFrom(xml)).toEqual({ count: 0, urls: [] });
    expect(parseStringPromise).not.toHaveBeenCalled();
  });
});
