import { describe, test, expect } from "vitest";
import {
  ensureNoV1Options,
  ensureValidFormats,
  ensureValidParseFormats,
  ensureValidParseOptions,
  ensureValidScrapeOptions,
} from "../../../v2/utils/validation";
import type { FormatOption } from "../../../v2/types";
import { z } from "zod";

describe("v2 utils: validation", () => {
  const scrapeLevel = {
    pageOptions: "use scrapeOptions",
    includeLinks: "add 'links' to scrapeOptions.formats",
    parsePDF: "use scrapeOptions.parsers",
  };
  const crawlOnly = {
    crawlerOptions: "move its fields to the top level",
    maxDepth: "use maxDiscoveryDepth",
    allowBackwardLinks: "use crawlEntireDomain",
    ignoreSitemap: "use sitemap: 'skip'",
  };

  test.each(Object.entries({ ...crawlOnly, ...scrapeLevel }))("ensureNoV1Options: crawl names %s and its replacement", (option, replacement) => {
    expect(() => ensureNoV1Options({ url: "https://a.dev", [option]: true }, "crawl")).toThrow(
      `crawl: ${option} is a v1 option, ${replacement}`,
    );
  });

  test.each(Object.entries(scrapeLevel))("ensureNoV1Options: search names %s and its replacement", (option, replacement) => {
    expect(() => ensureNoV1Options({ query: "q", [option]: true }, "search")).toThrow(
      `search: ${option} is a v1 option, ${replacement}`,
    );
  });

  test("ensureNoV1Options: search does not apply crawl-only hints", () => {
    expect(() => ensureNoV1Options({ query: "q", maxDepth: 2, crawlerOptions: {} }, "search")).not.toThrow();
  });

  test("ensureNoV1Options: lists every v1 option found", () => {
    expect(() => ensureNoV1Options({ maxDepth: 2, allowBackwardLinks: true }, "crawl")).toThrow(/maxDepth.*maxDiscoveryDepth.*allowBackwardLinks.*crawlEntireDomain/);
  });

  test("ensureNoV1Options: accepts v2 options and unset v1 keys", () => {
    expect(() => ensureNoV1Options({ url: "https://a.dev", limit: 2, maxDiscoveryDepth: 1 }, "crawl")).not.toThrow();
    expect(() => ensureNoV1Options({ url: "https://a.dev", maxDepth: undefined }, "crawl")).not.toThrow();
    expect(() => ensureNoV1Options(undefined, "search")).not.toThrow();
  });

  test("ensureValidFormats: plain 'json' string is invalid", () => {
    const formats: FormatOption[] = ["markdown", "json"] as unknown as FormatOption[];
    expect(() => ensureValidFormats(formats)).toThrow(/json format must be an object/i);
  });

  test("ensureValidFormats: accepts video string format", () => {
    const formats: FormatOption[] = ["markdown", "video"];
    expect(() => ensureValidFormats(formats)).not.toThrow();
  });

  test("ensureValidFormats: json format requires prompt or schema", () => {
    // Valid cases - should not throw
    const valid1: FormatOption[] = [{ type: "json", prompt: "p" } as any];
    const valid2: FormatOption[] = [{ type: "json", schema: {} } as any];
    const valid3: FormatOption[] = [{ type: "json", prompt: "p", schema: {} } as any];
    expect(() => ensureValidFormats(valid1)).not.toThrow();
    expect(() => ensureValidFormats(valid2)).not.toThrow();
    expect(() => ensureValidFormats(valid3)).not.toThrow();

    // Invalid case - should throw when both are missing
    const bad: FormatOption[] = [{ type: "json" } as any];
    expect(() => ensureValidFormats(bad)).toThrow(/requires either 'prompt' or 'schema'/i);
  });

  test("ensureValidFormats: converts zod schema to JSON schema", () => {
    const schema = z.object({ title: z.string() });
    const formats: FormatOption[] = [
      { type: "json", prompt: "extract", schema } as any,
    ];
    ensureValidFormats(formats);
    const jsonFmt = formats[0] as any;
    expect(typeof jsonFmt.schema).toBe("object");
    expect(jsonFmt.schema?.properties).toBeTruthy();
  });

  test("ensureValidFormats: screenshot quality must be non-negative number", () => {
    const formats: FormatOption[] = [
      { type: "screenshot", quality: -1 } as any,
    ];
    expect(() => ensureValidFormats(formats)).toThrow(/non-negative number/i);
  });

  test("ensureValidScrapeOptions: validates timeout and waitFor bounds", () => {
    expect(() => ensureValidScrapeOptions({ timeout: 0 })).toThrow(/timeout must be positive/i);
    expect(() => ensureValidScrapeOptions({ waitFor: -1 })).toThrow(/waitFor must be non-negative/i);
    expect(() => ensureValidScrapeOptions({ waitFor: 60_001 })).toThrow(/at most 60000/i);
    expect(() => ensureValidScrapeOptions({ waitFor: 1.5 })).toThrow(/integer/i);
    expect(() => ensureValidScrapeOptions({ waitFor: "   " })).toThrow(/waitFor selector must not be empty/i);
    expect(() => ensureValidScrapeOptions({ waitFor: "2000" })).toThrow(/not a numeric string/i);
    expect(() => ensureValidScrapeOptions({ waitFor: "a".repeat(2049) })).toThrow(/at most 2048/i);
    expect(() => ensureValidScrapeOptions({ viewport: { width: 239, height: 720 } })).toThrow(/viewport\.width/i);
    expect(() => ensureValidScrapeOptions({ viewport: { width: 1280, height: 4321 } })).toThrow(/viewport\.height/i);
    expect(() => ensureValidScrapeOptions({ colorScheme: "sepia" as any })).toThrow(/colorScheme/i);
    expect(() => ensureValidScrapeOptions({ includeFrames: "all" as any })).toThrow(/includeFrames/i);
    // valid
    expect(() => ensureValidScrapeOptions({ timeout: 1000, waitFor: 0 })).not.toThrow();
    expect(() =>
      ensureValidScrapeOptions({
        viewport: { width: 1280, height: 720 },
        colorScheme: "dark",
        waitFor: "#content",
        dismissCookies: true,
        dismissPopups: false,
        includeFrames: "auto",
      }),
    ).not.toThrow();
  });

  test("ensureValidParseOptions: rejects browser-only rendering controls and allows false dismiss flags", () => {
    expect(() =>
      ensureValidParseOptions({ viewport: { width: 1280, height: 720 } } as any),
    ).toThrow(/viewport/i);
    expect(() =>
      ensureValidParseOptions({ colorScheme: "dark" } as any),
    ).toThrow(/colorScheme/i);
    expect(() =>
      ensureValidParseOptions({ dismissCookies: true } as any),
    ).toThrow(/dismissCookies/i);
    expect(() =>
      ensureValidParseOptions({ dismissPopups: true } as any),
    ).toThrow(/dismissPopups/i);
    expect(() =>
      ensureValidParseOptions({ includeFrames: "auto" } as any),
    ).toThrow(/includeFrames/i);
    expect(() =>
      ensureValidParseOptions({ includeFrames: false } as any),
    ).toThrow(/includeFrames/i);
    expect(() =>
      ensureValidParseOptions({ dismissCookies: false, dismissPopups: false } as any),
    ).not.toThrow();
  });

  test("ensureValidFormats: accepts screenshot viewport width/height", () => {
    const formats: FormatOption[] = [
      { type: "screenshot", viewport: { width: 800, height: 600 } } as any,
    ];
    expect(() => ensureValidFormats(formats)).not.toThrow();
    expect((formats[0] as any).viewport).toEqual({ width: 800, height: 600 });
  });

  test("ensureValidFormats: accepts screenshot selector, clip, format, settleAnimations and rejects invalid combos", () => {
    expect(() =>
      ensureValidFormats([
        {
          type: "screenshot",
          selector: "#hero",
          format: "webp",
          quality: 80,
          settleAnimations: false,
        },
      ]),
    ).not.toThrow();
    expect(() =>
      ensureValidFormats([
        {
          type: "screenshot",
          clip: { x: 0, y: 0, width: 640, height: 480 },
          format: "jpeg",
          quality: 90,
          settleAnimations: true,
        },
      ]),
    ).not.toThrow();
    expect(() =>
      ensureValidFormats([
        { type: "screenshot", fullPage: true, selector: "#hero" },
      ]),
    ).toThrow(/selector cannot be combined with fullPage/i);
    expect(() =>
      ensureValidFormats([
        {
          type: "screenshot",
          fullPage: true,
          clip: { x: 0, y: 0, width: 100, height: 100 },
        },
      ]),
    ).toThrow(/clip cannot be combined with fullPage/i);
    expect(() =>
      ensureValidFormats([
        {
          type: "screenshot",
          selector: "#hero",
          clip: { x: 0, y: 0, width: 100, height: 100 },
        },
      ]),
    ).toThrow(/selector cannot be combined with clip/i);
    expect(() =>
      ensureValidFormats([{ type: "screenshot", selector: "   " }]),
    ).toThrow(/screenshot\.selector must be a non-empty string/i);
    expect(() =>
      ensureValidFormats([{ type: "screenshot", selector: "a".repeat(2049) }]),
    ).toThrow(/2048/);
    expect(() =>
      ensureValidFormats([{ type: "screenshot", quality: 0 }]),
    ).toThrow(/between 1 and 100/i);
    expect(() =>
      ensureValidFormats([{ type: "screenshot", quality: 101 }]),
    ).toThrow(/between 1 and 100/i);
    expect(() =>
      ensureValidFormats([{ type: "screenshot", quality: Number.NaN }]),
    ).toThrow(/between 1 and 100/i);
    expect(() =>
      ensureValidFormats([
        { type: "screenshot", clip: { x: -1, y: 0, width: 100, height: 100 } },
      ]),
    ).toThrow(/invalid coordinates or dimensions/i);
    expect(() =>
      ensureValidFormats([
        { type: "screenshot", clip: { x: 0, y: 0, width: 10_000, height: 4001 } },
      ]),
    ).toThrow(/40 megapixels/i);
    expect(() =>
      ensureValidFormats([
        {
          type: "screenshot",
          format: "webp",
          clip: { x: 0, y: 0, width: 16_384, height: 100 },
        },
      ]),
    ).toThrow(/16383/);
    expect(() =>
      ensureValidFormats([{ type: "screenshot", format: "gif" } as any]),
    ).toThrow(/screenshot\.format/i);
    expect(() =>
      ensureValidScrapeOptions({
        actions: [{ type: "screenshot", fullPage: true, selector: "#hero" }],
      }),
    ).toThrow(/selector cannot be combined with fullPage/i);
    expect(() =>
      ensureValidScrapeOptions({
        actions: [{ type: "screenshot", selector: "  " }],
      }),
    ).toThrow(/screenshot\.selector must be a non-empty string/i);
  });

  test("ensureValidFormats: accepts question, highlights, and deprecated query formats", () => {
    const formats: FormatOption[] = [
      { type: "question", question: "What is Firecrawl?" },
      { type: "highlights", query: "What is Firecrawl?" },
      { type: "query", prompt: "What is Firecrawl?", mode: "directQuote" },
    ];
    expect(() => ensureValidFormats(formats)).not.toThrow();
  });

  test("ensureValidFormats: validates question, highlights, and deprecated query fields", () => {
    expect(() =>
      ensureValidFormats([{ type: "question", question: "" } as any]),
    ).toThrow(/question format requires/i);
    expect(() =>
      ensureValidFormats([{ type: "highlights", query: "" } as any]),
    ).toThrow(/highlights format requires/i);
    expect(() =>
      ensureValidFormats([{ type: "query", prompt: "p", mode: "quoted" } as any]),
    ).toThrow(/query format mode/i);
  });

  test("ensureValidScrapeOptions: leaves parsers untouched", () => {
    const options = { parsers: ["pdf", "images"] as string[] } as any;
    const before = [...options.parsers];
    expect(() => ensureValidScrapeOptions(options)).not.toThrow();
    expect(options.parsers).toEqual(before);
  });

  test("ensureValidScrapeOptions: leaves PDF parser pages, blocks, and pageMarkers options untouched", () => {
    const options = {
      parsers: [{ type: "pdf", mode: "auto", blocks: true, pages: true, pageMarkers: true }],
    } as any;
    expect(() => ensureValidScrapeOptions(options)).not.toThrow();
    expect(options.parsers[0]).toEqual({
      type: "pdf",
      mode: "auto",
      blocks: true,
      pages: true,
      pageMarkers: true,
    });
  });

  test("ensureValidFormats: detects mistaken use of zod schema.shape", () => {
    const schema = z.object({ title: z.string(), count: z.number() });
    // User mistakenly passes schema.shape instead of schema
    const formats: FormatOption[] = [
      { type: "json", prompt: "extract", schema: schema.shape } as any,
    ];
    expect(() => ensureValidFormats(formats)).toThrow(/\.shape property/i);
    expect(() => ensureValidFormats(formats)).toThrow(/Pass the Zod schema directly/i);
  });

  test("ensureValidFormats: detects mistaken use of zod schema.shape in changeTracking", () => {
    const schema = z.object({ title: z.string() });
    const formats: FormatOption[] = [
      { type: "changeTracking", modes: ["json"], schema: schema.shape } as any,
    ];
    expect(() => ensureValidFormats(formats)).toThrow(/\.shape property/i);
  });

  test("ensureValidFormats: validates network format options", () => {
    expect(() =>
      ensureValidFormats([
        "markdown",
        { type: "network", urls: ["https://api.example.com/*"] },
      ]),
    ).not.toThrow();

    expect(() => ensureValidFormats(["network" as any])).toThrow(
      /network format must be an object/i,
    );
    expect(() =>
      ensureValidFormats([{ type: "network", urls: [] }]),
    ).toThrow(/1 to 10/i);
    expect(() =>
      ensureValidFormats([
        {
          type: "network",
          urls: Array.from({ length: 11 }, (_, i) => `https://example.com/${i}`),
        },
      ]),
    ).toThrow(/1 to 10/i);
    expect(() =>
      ensureValidFormats([
        { type: "network", urls: ["https://api.example.com/a*"] },
        { type: "network", urls: ["https://api.example.com/b*"] },
      ]),
    ).toThrow(/only specify one network format/i);
    expect(() =>
      ensureValidFormats([
        { type: "network", urls: ["/relative/path*"] },
      ]),
    ).toThrow(/full URL glob/i);
    expect(() =>
      ensureValidFormats([
        { type: "network", urls: ["https*://example.com/*"] },
      ]),
    ).toThrow(/full URL glob/i);
    expect(() =>
      ensureValidFormats([
        { type: "network", urls: ["https://example.com/" + "a".repeat(2035)] },
      ]),
    ).toThrow(/full URL glob/i);
    expect(() =>
      ensureValidFormats([
        { type: "network", urls: ["https://example.com/a\u0085b"] },
      ]),
    ).toThrow(/full URL glob/i);
    expect(() =>
      ensureValidFormats([
        { type: "rawBase64" } as any,
        { type: "network", urls: ["https://api.example.com/*"] },
      ]),
    ).toThrow(/network format cannot be combined with rawBase64/i);
  });

  test("ensureValidParseFormats: rejects network format", () => {
    expect(() =>
      ensureValidParseFormats([{ type: "network", urls: ["https://api.example.com/*"] } as any]),
    ).toThrow(/parse does not support network format/i);
    expect(() => ensureValidParseFormats(["network" as any])).toThrow(
      /parse does not support network format/i,
    );
  });
});

