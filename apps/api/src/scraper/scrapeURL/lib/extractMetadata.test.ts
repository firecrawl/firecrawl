import { createLogger } from "winston";
import { describe, expect, it, vi } from "vitest";
import type { extractMetadata as extractMetadataNativeFn } from "@mendable/firecrawl-rs";
import {
  applyScrapeOptionsDefaults,
  scrapeOptions,
} from "../../../controllers/v2/types";
import { CostTracking } from "../../../lib/cost-tracking";
import { AbortManager } from "./abortManager";
import type { Meta } from "..";

vi.mock("@mendable/firecrawl-rs", async importOriginal => {
  const actual = await importOriginal<{
    extractMetadata: typeof extractMetadataNativeFn;
  }>();
  return {
    ...actual,
    extractMetadata: vi.fn(actual.extractMetadata),
  };
});

import { extractMetadata as extractMetadataNative } from "@mendable/firecrawl-rs";
import { extractMetadata } from "./extractMetadata";

function makeMeta(url = "https://example.com/blog/post"): Meta {
  return {
    id: "meta-test-id",
    url,
    rewrittenUrl: url,
    ctx: { teamId: "test-team", zeroDataRetention: false },
    state: {},
    options: applyScrapeOptionsDefaults(scrapeOptions.parse({})),
    internalOptions: { teamId: "test-team", orgId: null },
    logger: createLogger({ silent: true }),
    abort: new AbortManager(),
    featureFlags: new Set(),
    mock: null,
    imageOcrEnabled: async () => false,
    pdfPrefetch: undefined,
    documentPrefetch: undefined,
    imagePrefetch: undefined,
    fetchPrefetch: undefined,
    costTracking: new CostTracking(),
    threatDecisions: [],
  };
}

const RICH_HTML = `
  <!doctype html>
  <html lang="en">
    <head>
      <title>Deep Dive</title>
      <link rel="icon" href="/favicon.png">
      <link rel="canonical" href="/canonical/deep-dive">
      <link rel="alternate" href="/fr/deep-dive" hreflang="fr" title="French">
      <link rel="alternate" href="https://example.com/feed.xml" type="application/rss+xml" title="RSS">
      <link rel="alternate" href="  ">
      <meta name="author" content="Grace Hopper">
      <meta property="article:author" content="Fallback Author">
      <meta name="headings" content="should-not-corrupt">
      <script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Article","headline":"Deep Dive"}
      </script>
      <script type="application/ld+json; charset=utf-8">
        [{"@type":"BreadcrumbList","itemListElement":[]}, 42, {"@type":"Organization","name":"Firecrawl"}]
      </script>
      <script type="application/ld+json">
        { invalid json
      </script>
    </head>
    <body>
      <header>
        <h1>  Top   Banner  Heading </h1>
      </header>
      <main>
        <h2>Section <span>One</span><script>window.x = 1;</script></h2>
        <h3>   </h3>
        <h4>Sub   Heading</h4>
      </main>
      <footer>
        <h6>Footer Note</h6>
      </footer>
    </body>
  </html>
`;

describe("extractMetadata (Rust and Cheerio fallback parity)", () => {
  const mockedRust = vi.mocked(extractMetadataNative);

  describe.each([
    ["rust", false],
    ["cheerio fallback", true],
  ])("%s", (_label, forceFallback) => {
    beforeEach(async () => {
      mockedRust.mockReset();
      if (forceFallback) {
        mockedRust.mockRejectedValue(new Error("native unavailable"));
      } else {
        const actual = await vi.importActual<{
          extractMetadata: typeof extractMetadataNativeFn;
        }>("@mendable/firecrawl-rs");
        mockedRust.mockImplementation(actual.extractMetadata);
      }
    });

    it("extracts canonicalUrl, author, alternates, headings, and jsonLd", async () => {
      const metadata = await extractMetadata(makeMeta(), RICH_HTML);

      expect(metadata.canonicalUrl).toBe(
        "https://example.com/canonical/deep-dive",
      );
      expect(metadata.author).toBe("Grace Hopper");
      expect(metadata.alternates).toEqual([
        {
          href: "https://example.com/fr/deep-dive",
          hreflang: "fr",
          title: "French",
        },
        {
          href: "https://example.com/feed.xml",
          type: "application/rss+xml",
          title: "RSS",
        },
      ]);
      expect(metadata.headings).toEqual([
        { level: 1, text: "Top Banner Heading" },
        { level: 2, text: "Section One" },
        { level: 4, text: "Sub Heading" },
        { level: 6, text: "Footer Note" },
      ]);
      expect(metadata.jsonLd).toEqual([
        {
          "@context": "https://schema.org",
          "@type": "Article",
          headline: "Deep Dive",
        },
        { "@type": "BreadcrumbList", itemListElement: [] },
        { "@type": "Organization", name: "Firecrawl" },
      ]);
    });

    it("resolves relative URLs against explicit redirected baseUrl", async () => {
      const html = `
        <html><head>
          <link rel="canonical" href="guide">
          <link rel="alternate" href="fr/guide" hreflang="fr">
        </head><body></body></html>
      `;
      const metadata = await extractMetadata(
        makeMeta("https://example.com/old"),
        html,
        "https://docs.example.com/v2/intro",
      );

      expect(metadata.canonicalUrl).toBe("https://docs.example.com/v2/guide");
      expect(metadata.alternates).toEqual([
        { href: "https://docs.example.com/v2/fr/guide", hreflang: "fr" },
      ]);
    });

    it("resolves canonicalUrl, alternates, and favicon against <base href> when present", async () => {
      const html = `
        <html><head>
          <base href="https://cdn.example.com/docs/">
          <link rel="icon" href="icon.png">
          <link rel="canonical" href="guide">
          <link rel="alternate" href="fr/guide" hreflang="fr">
        </head><body></body></html>
      `;
      const metadata = await extractMetadata(
        makeMeta("https://example.com/page"),
        html,
      );

      expect(metadata.favicon).toBe("https://cdn.example.com/docs/icon.png");
      expect(metadata.canonicalUrl).toBe("https://cdn.example.com/docs/guide");
      expect(metadata.alternates).toEqual([
        { href: "https://cdn.example.com/docs/fr/guide", hreflang: "fr" },
      ]);
    });

    it("falls back to article:author and og:author when meta[name=author] is absent", async () => {
      const articleAuthorHtml = `
        <html><head>
          <meta property="article:author" content="Ada Lovelace">
        </head><body></body></html>
      `;
      expect(
        (await extractMetadata(makeMeta(), articleAuthorHtml)).author,
      ).toBe("Ada Lovelace");

      const ogAuthorHtml = `
        <html><head>
          <meta property="og:author" content="Alan Turing">
        </head><body></body></html>
      `;
      expect((await extractMetadata(makeMeta(), ogAuthorHtml)).author).toBe(
        "Alan Turing",
      );
    });

    it("omits empty structured fields and caps headings and jsonLd safely", async () => {
      const minimal = await extractMetadata(
        makeMeta(),
        "<html><head><title>Minimal</title></head><body><p>Text</p></body></html>",
      );
      expect(minimal.canonicalUrl).toBeUndefined();
      expect(minimal.author).toBeUndefined();
      expect(minimal.alternates).toBeUndefined();
      expect(minimal.headings).toBeUndefined();
      expect(minimal.jsonLd).toBeUndefined();

      const longHeading = "é".repeat(1500);
      const manyHeadings =
        `<h1>${longHeading}</h1>` +
        Array.from({ length: 520 }, (_, i) => `<h2>H${i}</h2>`).join("");
      const cappedHeadings = await extractMetadata(
        makeMeta(),
        `<html><body>${manyHeadings}</body></html>`,
      );
      expect(cappedHeadings.headings).toHaveLength(500);
      expect(Array.from(cappedHeadings.headings![0].text)).toHaveLength(1000);

      const oversizedBlock = "x".repeat(300 * 1024);
      const hugeJsonLd = `
        <html><head>
          <script type="application/ld+json">{"huge":"${oversizedBlock}"}</script>
          <script type="application/ld+json">{"@type":"WebPage","name":"Kept"}</script>
        </head><body></body></html>
      `;
      const ldMeta = await extractMetadata(makeMeta(), hugeJsonLd);
      expect(ldMeta.jsonLd).toEqual([{ "@type": "WebPage", name: "Kept" }]);
    });

    it("maintains strict parity for blank authors, invalid first canonical, and heading truncation boundaries", async () => {
      const edgeHtml = `
        <html>
          <head>
            <meta name="author" content=" ">
            <meta name="author" content="   ">
            <link rel="canonical" href="http://[::1">
            <link rel="canonical" href="https://example.com/second">
          </head>
          <body>
            <h1>${"a".repeat(999)} b</h1>
          </body>
        </html>
      `;
      const meta = await extractMetadata(makeMeta(), edgeHtml);
      expect(meta.author).toBeUndefined();
      expect(meta.canonicalUrl).toBeUndefined();
      expect(meta.headings).toEqual([{ level: 1, text: "a".repeat(999) }]);
    });
  });
});

describe("extractMetadata cheerio fallback scrapeId", () => {
  const mockedRust = vi.mocked(extractMetadataNative);

  beforeEach(() => {
    mockedRust.mockReset();
    mockedRust.mockRejectedValue(new Error("native unavailable"));
  });

  it("keeps metadata.scrapeId as meta.id when the page sets meta name=scrapeId", async () => {
    const meta = makeMeta();
    const html = `
      <html><head>
        <meta name="scrapeId" content="attacker">
      </head><body></body></html>
    `;
    const metadata = await extractMetadata(meta, html);

    expect(metadata.scrapeId).toBe(meta.id);
  });
});
