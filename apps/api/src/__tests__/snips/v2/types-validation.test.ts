import { config } from "../../../config";
import {
  MAX_PATH_PATTERNS,
  MAX_PATH_PATTERN_LENGTH,
  MAX_TOTAL_PATH_PATTERNS,
  MAX_TOTAL_PATH_PATTERN_CHARS,
  collectPathPatternIssues,
} from "../../../lib/crawl-regex";
import type {
  ScrapeRequest,
  ScrapeRequestInput,
  CrawlRequest,
  CrawlRequestInput,
  MapRequest,
  MapRequestInput,
  BatchScrapeRequest,
  BatchScrapeRequestInput,
  SearchRequest,
  SearchRequestInput,
} from "../../../controllers/v2/types";
import {
  scrapeRequestSchema,
  parseRequestSchema,
  scrapeOptions,
  crawlRequestSchema,
  mapRequestSchema,
  batchScrapeRequestSchema,
  searchRequestSchema,
  toV2CrawlerOptions,
} from "../../../controllers/v2/types";

describe("V2 Types Validation", () => {
  describe("scrapeRequestSchema", () => {
    it("should accept valid minimal scrape request", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.url).toBe("https://example.com");
      expect(result.origin).toBe("api");
      expect(result.formats).toEqual([{ type: "markdown" }]);
      expect(result.skipTlsVerification).toBe(false);
    });

    it("should preserve explicit skipTlsVerification false", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        skipTlsVerification: false,
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.skipTlsVerification).toBe(false);
    });

    it("should default skipTlsVerification to false when custom headers are used", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        headers: {
          "x-test": "true",
        },
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.skipTlsVerification).toBe(false);
    });

    it("should accept valid scrape request with format objects", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        formats: [{ type: "markdown" }, { type: "html" }],
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.formats).toEqual([{ type: "markdown" }, { type: "html" }]);
    });

    it("should accept valid scrape request with string formats (preprocessed)", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        formats: ["markdown", "html"],
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.formats).toEqual([{ type: "markdown" }, { type: "html" }]);
    });

    it("should allow rawBase64 alone and combined with other formats", () => {
      expect(
        scrapeRequestSchema.parse({
          url: "https://example.com/file",
          formats: ["rawBase64"],
        }).formats,
      ).toEqual([{ type: "rawBase64" }]);

      expect(
        scrapeRequestSchema.parse({
          url: "https://example.com/file",
          formats: ["markdown", "rawBase64"],
        }).formats,
      ).toEqual([{ type: "markdown" }, { type: "rawBase64" }]);

      expect(
        scrapeRequestSchema.parse({
          url: "https://example.com/file",
          formats: [
            {
              type: "markdown",
              includeLinks: false,
              includeImages: false,
              sourcePreference: ["markdown-direct", "html-conversion"],
            },
            "rawBase64",
            "html",
          ],
        }).formats,
      ).toEqual([
        {
          type: "markdown",
          includeLinks: false,
          includeImages: false,
          sourcePreference: ["markdown-direct", "html-conversion"],
        },
        { type: "rawBase64" },
        { type: "html" },
      ]);
    });

    it("should validate markdown format options", () => {
      expect(
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [
            { type: "markdown", sourcePreference: ["markdown-direct"] },
          ],
        }).formats,
      ).toEqual([{ type: "markdown", sourcePreference: ["markdown-direct"] }]);

      expect(
        scrapeRequestSchema.safeParse({
          url: "https://example.com",
          formats: [{ type: "markdown", sourcePreference: [] }],
        }).success,
      ).toBe(false);

      expect(
        scrapeRequestSchema.safeParse({
          url: "https://example.com",
          formats: [
            {
              type: "markdown",
              sourcePreference: ["markdown-direct", "markdown-direct"],
            },
          ],
        }).success,
      ).toBe(false);

      expect(
        scrapeRequestSchema.safeParse({
          url: "https://example.com",
          formats: [{ type: "markdown", unknownOption: true }],
        }).success,
      ).toBe(false);

      expect(
        scrapeRequestSchema.safeParse({
          url: "https://example.com",
          formats: ["markdown", { type: "markdown", includeLinks: false }],
        }).success,
      ).toBe(false);

      expect(
        searchRequestSchema.parse({
          query: "firecrawl",
          scrapeOptions: {
            formats: [
              {
                type: "markdown",
                includeLinks: false,
                includeImages: false,
                sourcePreference: ["markdown-direct", "html-conversion"],
              },
            ],
          },
        }).scrapeOptions?.formats,
      ).toEqual([
        {
          type: "markdown",
          includeLinks: false,
          includeImages: false,
          sourcePreference: ["markdown-direct", "html-conversion"],
        },
      ]);
    });

    it("should accept valid scrape request with json format options", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        formats: [
          {
            type: "json",
            schema: {
              type: "object",
              properties: {
                title: { type: "string" },
              },
            },
          },
        ],
        timeout: 30_000,
        proxy: "basic", // Use basic proxy to avoid auto/stealth timeout transformation
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.formats).toHaveLength(1);
      expect(result.formats[0].type).toBe("json");
      expect(result.timeout).toBe(60_000); // Should be transformed from 30000
    });

    it("should reject JSON schemas structured outputs cannot express", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        formats: [
          {
            type: "json",
            schema: {
              type: "object",
              properties: { events: { type: "array" } },
            },
          },
        ],
      };

      const result = scrapeRequestSchema.safeParse(input);
      expect(result.success).toBe(false);
      expect(result.error?.issues.map(issue => issue.message)).toContain(
        'Invalid JSON schema at "properties.events": arrays must define "items".',
      );
    });

    it("should accept JSON schemas with capitalized types and oneOf", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        formats: [
          {
            type: "json",
            schema: {
              type: "object",
              properties: {
                name: { type: "String" },
                slot: { oneOf: [{ type: "string" }, { type: "number" }] },
              },
            },
          },
        ],
      };

      expect(() => scrapeRequestSchema.parse(input)).not.toThrow();
    });

    it("should accept query format without markdown", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        formats: [{ type: "query", prompt: "What is Firecrawl?" }],
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.formats).toEqual([
        { type: "query", prompt: "What is Firecrawl?", mode: "freeform" },
      ]);
    });

    it("should accept query format directQuote mode", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        formats: [
          {
            type: "query",
            prompt: "What is Firecrawl?",
            mode: "directQuote",
          },
        ],
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.formats).toEqual([
        { type: "query", prompt: "What is Firecrawl?", mode: "directQuote" },
      ]);
    });

    it("should accept question format", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        formats: [{ type: "question", question: "What is Firecrawl?" }],
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.formats).toEqual([
        { type: "question", question: "What is Firecrawl?" },
      ]);
    });

    it("should reject invalid question fields", () => {
      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [{ type: "question", question: "" }],
        } satisfies ScrapeRequestInput),
      ).toThrow();

      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [{ type: "question", prompt: "What is Firecrawl?" }],
        }),
      ).toThrow();
    });

    it("should reject multiple screenshot formats", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        formats: [
          { type: "screenshot", fullPage: false },
          { type: "screenshot", fullPage: true },
        ],
      };

      expect(() => scrapeRequestSchema.parse(input)).toThrow(
        "You may only specify one screenshot format",
      );
    });

    it("should accept screenshot format with options", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        formats: [
          {
            type: "screenshot",
            fullPage: true,
            quality: 90,
            viewport: {
              width: 1920,
              height: 1080,
            },
          },
        ],
      };

      const result = scrapeRequestSchema.parse(input);
      const format = result.formats[0];
      expect(format.type).toBe("screenshot");
      if (format.type === "screenshot") {
        expect(format.fullPage).toBe(true);
        expect(format.quality).toBe(90);
      }
    });

    it("should accept screenshot selector, clip, format, and settleAnimations", () => {
      const selectorRes = scrapeRequestSchema.parse({
        url: "https://example.com",
        formats: [
          {
            type: "screenshot",
            selector: "  #hero-card  ",
            format: "webp",
            quality: 80,
            settleAnimations: false,
            viewport: { width: 1280, height: 720 },
          },
        ],
      });
      expect(selectorRes.formats[0]).toEqual({
        type: "screenshot",
        fullPage: false,
        selector: "#hero-card",
        format: "webp",
        quality: 80,
        settleAnimations: false,
        viewport: { width: 1280, height: 720 },
      });

      const clipRes = scrapeRequestSchema.parse({
        url: "https://example.com",
        formats: [
          {
            type: "screenshot",
            clip: { x: 10, y: 20, width: 640, height: 480 },
            format: "jpeg",
            quality: 85,
            settleAnimations: true,
          },
        ],
      });
      expect(clipRes.formats[0]).toEqual({
        type: "screenshot",
        fullPage: false,
        clip: { x: 10, y: 20, width: 640, height: 480 },
        format: "jpeg",
        quality: 85,
        settleAnimations: true,
      });

      const actionRes = scrapeRequestSchema.parse({
        url: "https://example.com",
        actions: [
          {
            type: "screenshot",
            selector: ".chart",
            format: "png",
            settleAnimations: false,
          },
          {
            type: "screenshot",
            clip: { x: 0, y: 0, width: 800, height: 600 },
            format: "webp",
            quality: 75,
          },
        ],
      });
      expect(actionRes.actions).toHaveLength(2);
    });

    it("should reject mutually exclusive or out-of-bounds screenshot options", () => {
      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [{ type: "screenshot", fullPage: true, selector: "#hero" }],
        }),
      ).toThrow(/Cannot combine 'selector' with 'fullPage: true'/);

      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [
            {
              type: "screenshot",
              fullPage: true,
              clip: { x: 0, y: 0, width: 100, height: 100 },
            },
          ],
        }),
      ).toThrow(/Cannot combine 'clip' with 'fullPage: true'/);

      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [
            {
              type: "screenshot",
              selector: "#hero",
              clip: { x: 0, y: 0, width: 100, height: 100 },
            },
          ],
        }),
      ).toThrow(/Cannot combine 'selector' with 'clip'/);

      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [{ type: "screenshot", selector: "   " }],
        }),
      ).toThrow();

      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [
            {
              type: "screenshot",
              clip: { x: 0, y: 0, width: 10_000, height: 4001 },
            },
          ],
        }),
      ).toThrow(/40 megapixels/);

      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [
            {
              type: "screenshot",
              format: "webp",
              clip: { x: 0, y: 0, width: 16_384, height: 100 },
            },
          ],
        }),
      ).toThrow(/16383/);

      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [{ type: "screenshot", format: "gif" }],
        }),
      ).toThrow();

      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          actions: [{ type: "screenshot", fullPage: true, selector: "#hero" }],
        }),
      ).toThrow(/Cannot combine 'selector' with 'fullPage: true'/);
    });

    it("should accept attributes format with selectors", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        formats: [
          {
            type: "attributes",
            selectors: [
              {
                selector: ".product",
                attribute: "data-product-id",
              },
            ],
          },
        ],
      };

      const result = scrapeRequestSchema.parse(input);
      const format = result.formats[0];
      expect(format.type).toBe("attributes");
      if (format.type === "attributes") {
        expect(format.selectors).toHaveLength(1);
      }
    });

    it("should accept parse, emails, phoneNumbers, and links with includeText", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        formats: [
          {
            type: "parse",
            rules: {
              title: "h1",
              heroHref: "a.hero@href",
              items: {
                selector: ".card",
                type: "list",
                output: { name: "h2", url: "a@href" },
              },
            },
          },
          "emails",
          "phoneNumbers",
          { type: "links", includeText: true },
        ],
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.formats).toHaveLength(4);
      expect(result.formats[0].type).toBe("parse");
      expect(result.formats[1].type).toBe("emails");
      expect(result.formats[2].type).toBe("phoneNumbers");
      expect(result.formats[3]).toEqual({ type: "links", includeText: true });
    });

    it("should reject invalid URL", () => {
      const input = {
        url: "not-a-url",
      };

      expect(() => scrapeRequestSchema.parse(input)).toThrow();
    });

    it("should reject missing URL", () => {
      const input = {};

      expect(() => scrapeRequestSchema.parse(input)).toThrow();
    });

    it("should reject waitFor exceeding timeout/2", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        timeout: 1000,
        waitFor: 600,
      };

      expect(() => scrapeRequestSchema.parse(input)).toThrow(
        "waitFor must not exceed half of timeout",
      );
    });

    it("should accept waitFor within timeout/2", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        timeout: 1000,
        waitFor: 400,
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.waitFor).toBe(400);
      expect(result.timeout).toBe(1000);
    });

    it("should apply default values correctly", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.origin).toBe("api");
      expect(result.formats).toEqual([{ type: "markdown" }]);
      expect(result.onlyMainContent).toBe(true);
      expect(result.onlyCleanContent).toBe(false);
      expect(result.waitFor).toBe(0);
      expect(result.mobile).toBe(false);
      expect(result.removeBase64Images).toBe(true);
      expect(result.fastMode).toBe(false);
      expect(result.blockAds).toBe(true);
      expect(result.proxy).toBe("auto"); // v2 default is "auto"
    });

    it("should accept scrape request with onlyCleanContent=true", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        onlyCleanContent: true,
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.onlyCleanContent).toBe(true);
    });

    it("should accept valid integration value", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        integration: "dify",
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.integration).toBe("dify");
    });

    it("should accept the lovable integration value", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        integration: "lovable",
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.integration).toBe("lovable");
    });

    it("should accept integration value starting with underscore", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        integration: "_custom",
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.integration).toBe("_custom");
    });

    it("should reject invalid integration value", () => {
      const input = {
        url: "https://example.com",
        integration: "invalid-integration",
      };

      expect(() => scrapeRequestSchema.parse(input)).toThrow(
        "Invalid enum value",
      );
    });

    it("should handle iframe selector transformation", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        includeTags: ["iframe", "div"],
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.includeTags).toContain('div[data-original-tag="iframe"]');
    });

    it("should handle parsers with PDF options", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        parsers: [
          {
            type: "pdf",
            maxPages: 100,
          },
        ],
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.parsers).toBeDefined();
      const firstParser = result.parsers?.[0];
      expect(typeof firstParser).toBe("object");
      if (typeof firstParser === "object" && firstParser !== null) {
        expect(firstParser.type).toBe("pdf");
        expect(firstParser.maxPages).toBe(100);
      }
    });

    it("should reject PDF parser with maxPages exceeding limit", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        parsers: [
          {
            type: "pdf",
            maxPages: 20_000,
          },
        ],
      };

      expect(() => scrapeRequestSchema.parse(input)).toThrow();
    });

    it("should handle auto proxy timeout transformation", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        proxy: "auto",
        timeout: 30_000,
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.timeout).toBe(120_000); // Should be transformed
    });

    it("should handle location schema with valid country code", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        location: {
          country: "US",
          languages: ["en"],
        },
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.location?.country).toBe("us"); // Should be transformed to lowercase
      expect(result.location?.languages).toEqual(["en"]);
    });

    it("should reject location schema with invalid country code", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        location: {
          country: "INVALID",
        },
      };

      expect(() => scrapeRequestSchema.parse(input)).toThrow(
        "Invalid country code",
      );
    });

    it("should handle valid actions", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        actions: [
          { type: "click", selector: "button" },
          { type: "wait", milliseconds: 1000 },
          { type: "scroll", direction: "down" },
        ],
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.actions).toHaveLength(3);
      expect(result.actions?.[0].type).toBe("click");
      expect(result.actions?.[1].type).toBe("wait");
    });

    it("should accept enhanced scroll directions, amount, and maxScrolls", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        actions: [
          { type: "scroll", direction: "left", amount: 500, maxScrolls: 3 },
          { type: "scroll", direction: "right", amount: "viewport" },
          { type: "scroll", direction: "up", amount: "max", maxScrolls: 50 },
        ],
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.actions).toHaveLength(3);
      expect(result.actions?.[0]).toEqual({
        type: "scroll",
        direction: "left",
        amount: 500,
        maxScrolls: 3,
      });
      expect(result.actions?.[1]).toEqual({
        type: "scroll",
        direction: "right",
        amount: "viewport",
      });
      expect(result.actions?.[2]).toEqual({
        type: "scroll",
        direction: "up",
        amount: "max",
        maxScrolls: 50,
      });
    });

    it("should reject invalid scroll amount or maxScrolls", () => {
      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          actions: [{ type: "scroll", direction: "down", amount: 0 }],
        }),
      ).toThrow();
      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          actions: [{ type: "scroll", direction: "down", amount: 100_001 }],
        }),
      ).toThrow();
      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          actions: [{ type: "scroll", direction: "down", maxScrolls: 51 }],
        }),
      ).toThrow();
    });

    it("should validate timeoutBehavior option", () => {
      expect(
        scrapeRequestSchema.parse({
          url: "https://example.com",
          timeoutBehavior: "return-partial",
        }).timeoutBehavior,
      ).toBe("return-partial");

      expect(
        scrapeRequestSchema.parse({
          url: "https://example.com",
          timeoutBehavior: "fail",
        }).timeoutBehavior,
      ).toBe("fail");

      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          timeoutBehavior: "invalid",
        }),
      ).toThrow();
    });

    it("should reject wait action with both milliseconds and selector", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        actions: [
          {
            type: "wait",
            milliseconds: 1000,
            selector: "button",
          },
        ],
      };

      expect(() => scrapeRequestSchema.parse(input)).toThrow(
        "Either 'milliseconds' or 'selector' must be provided, but not both",
      );
    });

    it("should reject more than 50 actions", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        actions: Array.from({ length: 51 }, () => ({
          type: "click" as const,
          selector: "button",
        })),
      };

      expect(() => scrapeRequestSchema.parse(input)).toThrow(
        "Number of actions cannot exceed 50",
      );
    });

    it("should handle screenshot action with viewport", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        actions: [
          {
            type: "screenshot",
            fullPage: false,
            quality: 90,
            viewport: {
              width: 1920,
              height: 1080,
            },
          },
        ],
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.actions?.[0].type).toBe("screenshot");
    });

    it("should reject screenshot action with invalid viewport dimensions", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        actions: [
          {
            type: "screenshot",
            viewport: {
              width: 10_000, // Exceeds max
              height: 1080,
            },
          },
        ],
      };

      expect(() => scrapeRequestSchema.parse(input)).toThrow();
    });

    it("should accept valid network format on scrape and batch scrape", () => {
      const scrape = scrapeRequestSchema.parse({
        url: "https://example.com",
        formats: [
          "markdown",
          {
            type: "network",
            urls: [
              "https://api.example.com/v1/*",
              "http://localhost:3000/data?page=*",
              "*://cdn.example.com/items.json",
            ],
          },
        ],
      });
      expect(scrape.formats).toEqual([
        { type: "markdown" },
        {
          type: "network",
          urls: [
            "https://api.example.com/v1/*",
            "http://localhost:3000/data?page=*",
            "*://cdn.example.com/items.json",
          ],
        },
      ]);

      const batch = batchScrapeRequestSchema.parse({
        urls: ["https://example.com/a", "https://example.com/b"],
        formats: [
          {
            type: "network",
            urls: ["https://api.example.com/*"],
          },
        ],
      });
      expect(batch.formats).toEqual([
        {
          type: "network",
          urls: ["https://api.example.com/*"],
        },
      ]);

      const crawl = crawlRequestSchema.parse({
        url: "https://example.com",
        scrapeOptions: {
          formats: [
            "markdown",
            {
              type: "network",
              urls: ["https://api.example.com/*"],
            },
          ],
        },
      });
      expect(crawl.scrapeOptions.formats).toEqual([
        { type: "markdown" },
        {
          type: "network",
          urls: ["https://api.example.com/*"],
        },
      ]);

      expect(() =>
        searchRequestSchema.parse({
          query: "example",
          scrapeOptions: {
            formats: [
              {
                type: "network",
                urls: ["https://api.example.com/*"],
              },
            ],
          },
        }),
      ).toThrow();
    });

    it("should reject invalid network format inputs and incompatible combinations", () => {
      // Bare string "network" without urls
      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: ["network"],
        }),
      ).toThrow(/urls/i);

      // Empty urls array
      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [{ type: "network", urls: [] }],
        }),
      ).toThrow("network format requires at least 1 URL pattern");

      // More than 10 URL patterns
      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [
            {
              type: "network",
              urls: Array.from(
                { length: 11 },
                (_, i) => `https://api.example.com/${i}`,
              ),
            },
          ],
        }),
      ).toThrow("network format allows at most 10 URL patterns");

      // Pattern exceeding 2,048 chars
      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [
            {
              type: "network",
              urls: ["https://api.example.com/" + "a".repeat(2030)],
            },
          ],
        }),
      ).toThrow("Network URL patterns must be at most 2048 characters");

      // Relative path / malformed scheme / non-HTTP(S) schemes / whitespace / C0 & C1 control chars
      for (const badPattern of [
        "/api/v1/*",
        "*",
        "https*://api.example.com/*",
        "http*://api.example.com/*",
        "file:///etc/passwd",
        "chrome://settings/*",
        "https://api.example.com/has space",
        "https://api.example.com/bad\nline",
        "https://api.example.com/c1\u0085char",
      ]) {
        expect(() =>
          scrapeRequestSchema.parse({
            url: "https://example.com",
            formats: [{ type: "network", urls: [badPattern] }],
          }),
        ).toThrow(
          "Each network URL pattern must be a full URL glob starting with http://, https://, or *:// with no whitespace or control characters",
        );
      }

      // Duplicate network format
      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [
            { type: "network", urls: ["https://api.example.com/a*"] },
            { type: "network", urls: ["https://api.example.com/b*"] },
          ],
        }),
      ).toThrow("You may only specify one network format");

      // Incompatible with rawBase64
      expect(() =>
        scrapeRequestSchema.parse({
          url: "https://example.com",
          formats: [
            "rawBase64",
            { type: "network", urls: ["https://api.example.com/*"] },
          ],
        }),
      ).toThrow("The network format cannot be combined with rawBase64");
    });
  });

  describe("parseRequestSchema", () => {
    it("should reject rawBase64 for file uploads", () => {
      expect(() =>
        parseRequestSchema.parse({
          formats: ["rawBase64"],
          file: {
            buffer: Buffer.from("raw upload"),
            filename: "upload.html",
            contentType: "text/html",
            kind: "html",
          },
        }),
      ).toThrow("The rawBase64 format is not supported for parse uploads");
    });

    it("should reject network format for file uploads", () => {
      expect(() =>
        parseRequestSchema.parse({
          formats: [{ type: "network", urls: ["https://api.example.com/*"] }],
          file: {
            buffer: Buffer.from("raw upload"),
            filename: "upload.html",
            contentType: "text/html",
            kind: "html",
          },
        }),
      ).toThrow("The network format is not supported for parse uploads");
    });
  });

  describe("crawlRequestSchema", () => {
    it("should accept valid minimal crawl request", () => {
      const input: CrawlRequestInput = {
        url: "https://example.com",
      };

      const result = crawlRequestSchema.parse(input);
      expect(result.url).toBe("https://example.com");
      expect(result.origin).toBe("api");
      expect(result.limit).toBe(10_000);
      expect(result.scrapeOptions).toBeDefined();
      expect(result.sitemap).toBe("include");
    });

    it("should accept valid crawl request with all crawler options", () => {
      const input: CrawlRequestInput = {
        url: "https://example.com",
        includePaths: ["/blog"],
        excludePaths: ["/admin"],
        maxDiscoveryDepth: 10,
        limit: 5000,
        crawlEntireDomain: true,
        allowExternalLinks: true,
        allowSubdomains: true,
        ignoreRobotsTxt: true,
        sitemap: "skip",
        deduplicateSimilarURLs: false,
        ignoreQueryParameters: true,
        regexOnFullURL: true,
        delay: 1,
        prompt: "Extract blog posts",
        scrapeOptions: {
          formats: [{ type: "markdown" }],
        },
      };

      const result = crawlRequestSchema.parse(input);
      expect(result.url).toBe("https://example.com");
      expect(result.maxDiscoveryDepth).toBe(10);
      expect(result.crawlEntireDomain).toBe(true);
      expect(result.sitemap).toBe("skip");
      expect(result.prompt).toBe("Extract blog posts");
    });

    it("should apply default scrapeOptions when not provided", () => {
      const input: CrawlRequestInput = {
        url: "https://example.com",
      };

      const result = crawlRequestSchema.parse(input);
      expect(result.scrapeOptions).toBeDefined();
      expect(result.scrapeOptions.formats).toEqual([{ type: "markdown" }]);
    });

    it("should handle sitemap enum values", () => {
      const input: CrawlRequestInput = {
        url: "https://example.com",
        sitemap: "only",
      };

      const result = crawlRequestSchema.parse(input);
      expect(result.sitemap).toBe("only");
    });

    it("should reject invalid sitemap value", () => {
      const input = {
        url: "https://example.com",
        sitemap: "invalid",
      };

      expect(() => crawlRequestSchema.parse(input)).toThrow();
    });

    it("should map sitemapOnly to sitemap=only", () => {
      const result = toV2CrawlerOptions({
        sitemapOnly: true,
        ignoreSitemap: false,
      });

      expect(result.sitemap).toBe("only");
    });

    it("should accept anchored and substring path patterns", () => {
      const result = crawlRequestSchema.parse({
        url: "https://example.com",
        excludePaths: ["^/?docs(/.*)?$", "/admin"],
        includePaths: ["^/blog"],
      });

      expect(result.excludePaths).toEqual(["^/?docs(/.*)?$", "/admin"]);
      expect(result.includePaths).toEqual(["^/blog"]);
    });

    it("should reject excludePaths patterns using a negative lookahead", () => {
      expect(() =>
        crawlRequestSchema.parse({
          url: "https://example.com",
          excludePaths: ["^/?(?!blog|works-with)[^/]+/.+"],
        }),
      ).toThrow(
        /look-around, including look-ahead and look-behind, is not supported/,
      );
    });

    it("should reject includePaths patterns using a backreference", () => {
      expect(() =>
        crawlRequestSchema.parse({
          url: "https://example.com",
          includePaths: [String.raw`(a)\1`],
        }),
      ).toThrow(/backreferences/);
    });

    it("should report the real error without the look-around hint for unrelated syntax errors", () => {
      let message = "";
      try {
        crawlRequestSchema.parse({
          url: "https://example.com",
          excludePaths: ["[abc"],
        });
      } catch (error) {
        message = String(error);
      }

      expect(message).toMatch(/unclosed character class/);
      expect(message).not.toMatch(/Rewrite the pattern/);
    });

    it("should state the look-around limitation once and add a rewrite hint", () => {
      let message = "";
      try {
        crawlRequestSchema.parse({
          url: "https://example.com",
          excludePaths: ["^/?(?!blog)[^/]+/.+"],
        });
      } catch (error) {
        message = String(error);
      }

      expect(message.match(/not supported/g)).toHaveLength(1);
      expect(message).toMatch(/Rewrite the pattern/);
    });

    it("should accept counted repetitions of word classes that real path filters use", () => {
      // Unicode \w is hundreds of ranges, so these used to exceed the engine's
      // compiled-size limit and were silently dropped. Path haystacks are
      // percent-encoded ASCII, so they are compiled in ASCII mode and are cheap.
      const result = crawlRequestSchema.parse({
        url: "https://example.com",
        includePaths: [
          String.raw`^/[\w-]{1,100}/[\w-]{1,100}/[\w-]{1,100}/?$`,
          String.raw`\w{300}`,
        ],
      });

      expect(result.includePaths).toHaveLength(2);
    });

    it("should reject patterns whose compiled form exceeds the size limit", () => {
      let message = "";
      try {
        crawlRequestSchema.parse({
          url: "https://example.com",
          excludePaths: ["a{5}{5}{5}{5}{5}{5}"],
        });
      } catch (error) {
        message = String(error);
      }

      expect(message).toMatch(/exceeds size limit/);
      expect(message).toMatch(/stacked counted repetitions/);
    });

    it("should reject Unicode-only constructs with a hint", () => {
      let message = "";
      try {
        crawlRequestSchema.parse({
          url: "https://example.com",
          excludePaths: [String.raw`^/\p{Greek}+`],
        });
      } catch (error) {
        message = String(error);
      }

      expect(message).toMatch(/Unicode not allowed/);
      expect(message).toMatch(/percent-encoded ASCII/);
    });

    it("should accept several hundred keyword patterns per field", () => {
      // Keyword-based filtering sends one short pattern per term; a few
      // hundred per field must not be rejected by the count cap.
      const result = crawlRequestSchema.parse({
        url: "https://example.com",
        includePaths: Array.from({ length: 300 }, (_, i) => `topic${i}`),
        excludePaths: Array.from({ length: 300 }, (_, i) => `skip${i}`),
      });
      expect(result.includePaths).toHaveLength(300);
      expect(result.excludePaths).toHaveLength(300);
    });

    it("should reject more than the maximum number of path patterns", () => {
      expect(() =>
        crawlRequestSchema.parse({
          url: "https://example.com",
          excludePaths: Array.from(
            { length: MAX_PATH_PATTERNS + 1 },
            (_, i) => `^/p${i}`,
          ),
        }),
      ).toThrow(new RegExp(`at most ${MAX_PATH_PATTERNS} patterns`));
    });

    it("should reject more than the aggregate number of path patterns", () => {
      // Each field is within its own cap, but together they exceed the budget.
      const half = Math.floor(MAX_TOTAL_PATH_PATTERNS / 2) + 1;
      expect(() =>
        crawlRequestSchema.parse({
          url: "https://example.com",
          includePaths: Array.from({ length: half }, (_, i) => `^/a${i}`),
          excludePaths: Array.from({ length: half }, (_, i) => `^/b${i}`),
        }),
      ).toThrow(
        new RegExp(
          `together accept at most ${MAX_TOTAL_PATH_PATTERNS} patterns`,
        ),
      );
    });

    it("should report aggregate budget issues at the request root", () => {
      // excludePaths sits exactly at its own cap; one includePaths pattern
      // pushes the total over the request-wide budget.
      const result = crawlRequestSchema.safeParse({
        url: "https://example.com",
        excludePaths: Array.from(
          { length: MAX_PATH_PATTERNS },
          (_, i) => `^/b${i}`,
        ),
        includePaths: ["^/a"],
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const issue = result.error.issues.find(i =>
          /together accept at most/.test(i.message),
        );
        expect(issue).toBeDefined();
        // Neither field is individually at fault, so do not point at one.
        expect(issue!.path).toEqual([]);
      }
    });

    it("should reject path patterns exceeding the aggregate character budget", () => {
      const pattern = "^/" + "a".repeat(MAX_PATH_PATTERN_LENGTH - 2);
      const perField =
        Math.floor(MAX_TOTAL_PATH_PATTERN_CHARS / pattern.length / 2) + 1;
      expect(() =>
        crawlRequestSchema.parse({
          url: "https://example.com",
          includePaths: Array.from({ length: perField }, () => pattern),
          excludePaths: Array.from({ length: perField }, () => pattern),
        }),
      ).toThrow(
        new RegExp(
          `together accept at most ${MAX_TOTAL_PATH_PATTERN_CHARS} characters`,
        ),
      );
    });

    it("should not compile patterns once the count cap is exceeded", () => {
      let message = "";
      try {
        crawlRequestSchema.parse({
          url: "https://example.com",
          excludePaths: [
            ...Array.from({ length: MAX_PATH_PATTERNS }, (_, i) => `^/p${i}`),
            "[abc",
          ],
        });
      } catch (error) {
        message = String(error);
      }

      expect(message).toMatch(
        new RegExp(`at most ${MAX_PATH_PATTERNS} patterns`),
      );
      expect(message).not.toMatch(/unclosed character class/);
    });

    it("should not derive hints from user pattern text", () => {
      let message = "";
      try {
        crawlRequestSchema.parse({
          url: "https://example.com",
          excludePaths: ["[exceeds size limit"],
        });
      } catch (error) {
        message = String(error);
      }

      expect(message).toMatch(/unclosed character class/);
      expect(message).not.toMatch(/stacked counted repetitions/);
    });

    it("should reject path patterns longer than the maximum length", () => {
      expect(() =>
        crawlRequestSchema.parse({
          url: "https://example.com",
          includePaths: ["^/" + "a".repeat(MAX_PATH_PATTERN_LENGTH)],
        }),
      ).toThrow(new RegExp(`at most ${MAX_PATH_PATTERN_LENGTH} characters`));
    });
  });

  describe("collectPathPatternIssues", () => {
    // Options generated from a crawl prompt are merged after schema
    // validation, so the controller validates them with this helper directly.
    it("should accept merged options within every limit", () => {
      expect(
        collectPathPatternIssues({
          includePaths: Array.from({ length: 300 }, (_, i) => `topic${i}`),
          excludePaths: ["^/careers", "^/jobs"],
        }),
      ).toEqual([]);
    });

    it("should report malformed generated fields instead of throwing", () => {
      expect(
        collectPathPatternIssues({
          includePaths: "^/blog",
          excludePaths: ["^/jobs", 42],
        }),
      ).toEqual([
        {
          kind: "shape",
          path: ["includePaths"],
          message: "includePaths must be an array of strings.",
        },
        {
          kind: "shape",
          path: ["excludePaths"],
          message: "excludePaths must be an array of strings.",
        },
      ]);
      expect(collectPathPatternIssues({ includePaths: null })).toEqual([]);
    });

    it("should report per-field caps that the schema did not see", () => {
      const issues = collectPathPatternIssues({
        includePaths: Array.from(
          { length: MAX_PATH_PATTERNS + 1 },
          (_, i) => `^/p${i}`,
        ),
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].kind).toBe("field-cap");
      expect(issues[0].path).toEqual(["includePaths"]);
    });

    it("should report the aggregate budget and unsupported syntax", () => {
      const half = Math.floor(MAX_TOTAL_PATH_PATTERNS / 2) + 1;
      const budget = collectPathPatternIssues({
        includePaths: Array.from({ length: half }, (_, i) => `^/a${i}`),
        excludePaths: Array.from({ length: half }, (_, i) => `^/b${i}`),
      });
      expect(budget.map(i => i.kind)).toEqual(["budget"]);

      const syntax = collectPathPatternIssues({
        excludePaths: ["^/ok", "(?<=a)b"],
      });
      expect(syntax.map(i => i.kind)).toEqual(["syntax"]);
      expect(syntax[0].message).toMatch(/look-around/);
    });
  });

  describe("mapRequestSchema", () => {
    it("should accept valid minimal map request", () => {
      const input: MapRequestInput = {
        url: "https://example.com",
      };

      const result = mapRequestSchema.parse(input);
      expect(result.url).toBe("https://example.com");
      expect(result.origin).toBe("api");
      expect(result.limit).toBe(5000);
      expect(result.includeSubdomains).toBe(true);
      expect(result.ignoreQueryParameters).toBe(true);
      expect(result.sitemap).toBe("include");
      expect(result.sitemapMaxFiles).toBe(config.SITEMAP_MAX_FILES);
      expect(result.filterByPath).toBe(true);
    });

    it("should reject limit exceeding MAX_MAP_LIMIT", () => {
      const input: MapRequestInput = {
        url: "https://example.com",
        limit: 200_000,
      };

      expect(() => mapRequestSchema.parse(input)).toThrow();
    });

    it("should reject limit below 1", () => {
      const input: MapRequestInput = {
        url: "https://example.com",
        limit: 0,
      };

      expect(() => mapRequestSchema.parse(input)).toThrow();
    });

    it("should accept limit within valid range", () => {
      const input: MapRequestInput = {
        url: "https://example.com",
        limit: 10_000,
      };

      const result = mapRequestSchema.parse(input);
      expect(result.limit).toBe(10_000);
    });

    it("should accept sitemapMaxFiles within the supported range", () => {
      const result = mapRequestSchema.parse({
        url: "https://example.com",
        sitemapMaxFiles: 66,
      });

      expect(result.sitemapMaxFiles).toBe(66);
    });

    it("should reject sitemapMaxFiles outside the supported range", () => {
      expect(() =>
        mapRequestSchema.parse({
          url: "https://example.com",
          sitemapMaxFiles: 0,
        }),
      ).toThrow();
      expect(() =>
        mapRequestSchema.parse({
          url: "https://example.com",
          sitemapMaxFiles: 1001,
        }),
      ).toThrow();
    });

    it("should handle sitemap enum values", () => {
      const input: MapRequestInput = {
        url: "https://example.com",
        sitemap: "only",
      };

      const result = mapRequestSchema.parse(input);
      expect(result.sitemap).toBe("only");
    });

    it("should reject path patterns the engine cannot honour", () => {
      expect(() =>
        mapRequestSchema.parse({
          url: "https://example.com",
          excludePaths: ["^/?(?!blog)[^/]+/.+"],
        }),
      ).toThrow(
        /look-around, including look-ahead and look-behind, is not supported/,
      );
    });
  });

  describe("batchScrapeRequestSchema", () => {
    it("should accept valid batch scrape request", () => {
      const input: BatchScrapeRequestInput = {
        urls: ["https://example.com", "https://example.org"],
      };

      const result = batchScrapeRequestSchema.parse(input);
      expect(result.urls).toHaveLength(2);
      expect(result.origin).toBe("api");
      expect(result.ignoreInvalidURLs).toBe(true); // v2 default is true
    });

    it("should reject empty urls array", () => {
      const input = {
        urls: [],
      };

      expect(() => batchScrapeRequestSchema.parse(input)).toThrow();
    });

    it("should accept valid UUID for appendToId", () => {
      const input: BatchScrapeRequestInput = {
        urls: ["https://example.com"],
        appendToId: "123e4567-e89b-12d3-a456-426614174000",
      };

      const result = batchScrapeRequestSchema.parse(input);
      expect(result.appendToId).toBe("123e4567-e89b-12d3-a456-426614174000");
    });

    it("should reject invalid UUID for appendToId", () => {
      const input = {
        urls: ["https://example.com"],
        appendToId: "not-a-uuid",
      };

      expect(() => batchScrapeRequestSchema.parse(input)).toThrow();
    });
  });

  describe("searchRequestSchema", () => {
    it("should accept valid minimal search request", () => {
      const input: SearchRequestInput = {
        query: "test query",
      };

      const result = searchRequestSchema.parse(input);
      expect(result.query).toBe("test query");
      expect(result.limit).toBe(10); // v2 default is 10
      expect(result.lang).toBe("en");
      expect(result.origin).toBe("api");
      // Sources are transformed from string array to object array
      expect(result.sources).toEqual([
        {
          type: "web",
          tbs: undefined,
          filter: undefined,
          lang: "en",
          country: "us",
          location: undefined,
        },
      ]);
    });

    it("should accept search request with simple sources array", () => {
      const input: SearchRequestInput = {
        query: "test",
        sources: ["web", "images"],
      };

      const result = searchRequestSchema.parse(input);
      // Sources are transformed from string array to object array
      // lang defaults to "en" and is applied to web source
      expect(result.sources).toEqual([
        {
          type: "web",
          tbs: undefined,
          filter: undefined,
          lang: "en", // Default lang is applied
          country: "us",
          location: undefined,
        },
        {
          type: "images",
        },
      ]);
    });

    it("should accept search request with advanced sources format", () => {
      const input: SearchRequestInput = {
        query: "test",
        sources: [
          {
            type: "web",
            tbs: "qdr:d",
            filter: "active",
            lang: "en",
            country: "us",
            location: "New York",
          },
          {
            type: "images",
          },
        ],
      };

      const result = searchRequestSchema.parse(input);
      expect(result.sources).toBeDefined();
      expect(Array.isArray(result.sources)).toBe(true);
    });

    it("should accept search request with simple categories array", () => {
      const input: SearchRequestInput = {
        query: "test",
        categories: ["pdf"],
      };

      const result = searchRequestSchema.parse(input);
      expect(result.categories).toEqual([{ type: "pdf" }]);
    });

    it("should reject unknown categories", () => {
      expect(() =>
        searchRequestSchema.parse({ query: "test", categories: ["bogus"] }),
      ).toThrow();

      expect(() =>
        searchRequestSchema.parse({
          query: "test",
          categories: [{ type: "bogus" }],
        }),
      ).toThrow();
    });

    it("should accept search request with advanced categories format", () => {
      const input: SearchRequestInput = {
        query: "test",
        categories: [{ type: "pdf" }],
      };

      const result = searchRequestSchema.parse(input);
      expect(result.categories).toBeDefined();
      expect(Array.isArray(result.categories)).toBe(true);
    });

    it("should accept search request with includeDomains", () => {
      const input: SearchRequestInput = {
        query: "test",
        includeDomains: [" Example.com ", "docs.example.com"],
      };

      const result = searchRequestSchema.parse(input);
      expect(result.includeDomains).toEqual([
        "example.com",
        "docs.example.com",
      ]);
    });

    it("should accept search request with excludeDomains", () => {
      const input: SearchRequestInput = {
        query: "test",
        excludeDomains: ["example.com", "spam.example.com"],
      };

      const result = searchRequestSchema.parse(input);
      expect(result.excludeDomains).toEqual([
        "example.com",
        "spam.example.com",
      ]);
    });

    it("should accept search request with both includeDomains and excludeDomains", () => {
      const input: SearchRequestInput = {
        query: "test",
        includeDomains: ["example.com"],
        excludeDomains: ["blog.example.com"],
      };

      const result = searchRequestSchema.parse(input);
      expect(result.includeDomains).toEqual(["example.com"]);
      expect(result.excludeDomains).toEqual(["blog.example.com"]);
    });

    it("should reject search request with overlapping includeDomains and excludeDomains", () => {
      const input: SearchRequestInput = {
        query: "test",
        includeDomains: ["Example.com"],
        excludeDomains: ["example.com"],
      };

      expect(() => searchRequestSchema.parse(input)).toThrow(
        "includeDomains and excludeDomains cannot contain the same domain",
      );
    });

    it("should reject limit exceeding 100", () => {
      const input: SearchRequestInput = {
        query: "test",
        limit: 150,
      };

      expect(() => searchRequestSchema.parse(input)).toThrow();
    });

    it("should accept limit within valid range", () => {
      const input: SearchRequestInput = {
        query: "test",
        limit: 50,
      };

      const result = searchRequestSchema.parse(input);
      expect(result.limit).toBe(50);
    });

    it("should accept search scrapeOptions with query format", () => {
      const input: SearchRequestInput = {
        query: "test",
        scrapeOptions: {
          formats: [{ type: "query", prompt: "What is Firecrawl?" }],
        },
      };

      const result = searchRequestSchema.parse(input);
      expect(result.scrapeOptions?.formats).toEqual([
        { type: "query", prompt: "What is Firecrawl?", mode: "freeform" },
      ]);
    });

    it("should accept search scrapeOptions with question format", () => {
      const input: SearchRequestInput = {
        query: "test",
        scrapeOptions: {
          formats: [{ type: "question", question: "What is Firecrawl?" }],
        },
      };

      const result = searchRequestSchema.parse(input);
      expect(result.scrapeOptions?.formats).toEqual([
        { type: "question", question: "What is Firecrawl?" },
      ]);
    });

    it("should reject search scrapeOptions query format with invalid mode", () => {
      const input = {
        query: "test",
        scrapeOptions: {
          formats: [
            {
              type: "query",
              prompt: "What is Firecrawl?",
              mode: "quoted",
            },
          ],
        },
      };

      expect(() => searchRequestSchema.parse(input)).toThrow();
    });

    it("should reject search scrapeOptions query format with directQuote boolean", () => {
      const input = {
        query: "test",
        scrapeOptions: {
          formats: [
            {
              type: "query",
              prompt: "What is Firecrawl?",
              directQuote: true,
            },
          ],
        },
      };

      expect(() => searchRequestSchema.parse(input)).toThrow();
    });

    it("should reject search scrapeOptions query prompt over 10000 characters", () => {
      const input: SearchRequestInput = {
        query: "test",
        scrapeOptions: {
          formats: [{ type: "query", prompt: "a".repeat(10_001) }],
        },
      };

      expect(() => searchRequestSchema.parse(input)).toThrow();
    });

    it("should reject search scrapeOptions question values over 10000 characters", () => {
      expect(() =>
        searchRequestSchema.parse({
          query: "test",
          scrapeOptions: {
            formats: [{ type: "question", question: "a".repeat(10_001) }],
          },
        } satisfies SearchRequestInput),
      ).toThrow();
    });
  });

  describe("Type inference", () => {
    it("should correctly infer ScrapeRequest type", () => {
      const result: ScrapeRequest = scrapeRequestSchema.parse({
        url: "https://example.com",
      });

      expect(typeof result.url).toBe("string");
      expect(typeof result.origin).toBe("string");
      expect(Array.isArray(result.formats)).toBe(true);
    });

    it("should correctly infer CrawlRequest type", () => {
      const result: CrawlRequest = crawlRequestSchema.parse({
        url: "https://example.com",
      });

      expect(typeof result.url).toBe("string");
      expect(typeof result.limit).toBe("number");
      expect(result.scrapeOptions).toBeDefined();
    });

    it("should correctly infer MapRequest type", () => {
      const result: MapRequest = mapRequestSchema.parse({
        url: "https://example.com",
      });

      expect(typeof result.url).toBe("string");
      expect(typeof result.limit).toBe("number");
    });

    it("should correctly infer BatchScrapeRequest type", () => {
      const result: BatchScrapeRequest = batchScrapeRequestSchema.parse({
        urls: ["https://example.com"],
      });

      expect(Array.isArray(result.urls)).toBe(true);
      expect(result.urls.length).toBeGreaterThan(0);
    });

    it("should correctly infer SearchRequest type", () => {
      const result: SearchRequest = searchRequestSchema.parse({
        query: "test",
      });

      expect(typeof result.query).toBe("string");
      expect(typeof result.limit).toBe("number");
    });
  });

  describe("scrapeOptions schema", () => {
    it("should accept valid scrape options", () => {
      const input = {
        formats: [{ type: "markdown" }, { type: "html" }],
        onlyMainContent: false,
        waitFor: 1000,
      };

      const result = scrapeOptions.parse(input);
      expect(result.formats).toHaveLength(2);
      expect(result.onlyMainContent).toBe(false);
      expect(result.waitFor).toBe(1000);
    });

    it("should reject invalid actions wait time", () => {
      const input = {
        formats: [{ type: "markdown" }],
        waitFor: 0,
        actions: Array.from({ length: 100 }, () => ({
          type: "wait" as const,
          milliseconds: 1000,
        })),
      };

      expect(() => scrapeOptions.parse(input)).toThrow(
        "Total wait time (waitFor + wait actions) cannot exceed",
      );
    });

    it("should accept rendering controls (viewport, colorScheme, selector waitFor, dismissCookies, dismissPopups, includeFrames)", () => {
      const result = scrapeRequestSchema.parse({
        url: "https://example.com",
        viewport: { width: 1280, height: 720 },
        colorScheme: "dark",
        waitFor: "  #content > .ready  ",
        dismissCookies: true,
        dismissPopups: false,
        includeFrames: "auto",
      });

      expect(result.viewport).toEqual({ width: 1280, height: 720 });
      expect(result.colorScheme).toBe("dark");
      expect(result.waitFor).toBe("#content > .ready");
      expect(result.dismissCookies).toBe(true);
      expect(result.dismissPopups).toBe(false);
      expect(result.includeFrames).toBe("auto");
    });

    it("should accept boolean includeFrames and light colorScheme", () => {
      expect(
        scrapeOptions.parse({ colorScheme: "light", includeFrames: true }),
      ).toMatchObject({
        colorScheme: "light",
        includeFrames: true,
      });
      expect(scrapeOptions.parse({ includeFrames: false })).toMatchObject({
        includeFrames: false,
      });
    });

    it("should accept rendering controls in crawl and batchScrape scrapeOptions", () => {
      const crawl = crawlRequestSchema.parse({
        url: "https://example.com",
        scrapeOptions: {
          viewport: { width: 375, height: 812 },
          colorScheme: "dark",
          waitFor: ".article-body",
          dismissCookies: true,
          dismissPopups: true,
          includeFrames: false,
        },
      });
      expect(crawl.scrapeOptions.viewport).toEqual({ width: 375, height: 812 });
      expect(crawl.scrapeOptions.colorScheme).toBe("dark");
      expect(crawl.scrapeOptions.waitFor).toBe(".article-body");
      expect(crawl.scrapeOptions.dismissCookies).toBe(true);
      expect(crawl.scrapeOptions.dismissPopups).toBe(true);
      expect(crawl.scrapeOptions.includeFrames).toBe(false);

      const batch = batchScrapeRequestSchema.parse({
        urls: ["https://example.com"],
        viewport: { width: 1440, height: 900 },
        colorScheme: "light",
        waitFor: "#loaded",
        includeFrames: "auto",
      });
      expect(batch.viewport).toEqual({ width: 1440, height: 900 });
      expect(batch.waitFor).toBe("#loaded");
      expect(batch.includeFrames).toBe("auto");

      const search = searchRequestSchema.parse({
        query: "test",
        scrapeOptions: {
          viewport: { width: 1280, height: 720 },
          colorScheme: "dark",
          waitFor: "#results",
          dismissCookies: true,
          dismissPopups: false,
          includeFrames: "auto",
        },
      });
      expect(search.scrapeOptions?.viewport).toEqual({
        width: 1280,
        height: 720,
      });
      expect(search.scrapeOptions?.colorScheme).toBe("dark");
      expect(search.scrapeOptions?.waitFor).toBe("#results");
      expect(search.scrapeOptions?.dismissCookies).toBe(true);
      expect(search.scrapeOptions?.dismissPopups).toBe(false);
      expect(search.scrapeOptions?.includeFrames).toBe("auto");
    });

    it("should reject out-of-bounds or malformed viewport dimensions", () => {
      expect(() =>
        scrapeOptions.parse({ viewport: { width: 239, height: 720 } }),
      ).toThrow();
      expect(() =>
        scrapeOptions.parse({ viewport: { width: 7681, height: 720 } }),
      ).toThrow();
      expect(() =>
        scrapeOptions.parse({ viewport: { width: 1280, height: 239 } }),
      ).toThrow();
      expect(() =>
        scrapeOptions.parse({ viewport: { width: 1280, height: 4321 } }),
      ).toThrow();
      expect(() =>
        scrapeOptions.parse({ viewport: { width: 1280.5, height: 720 } }),
      ).toThrow();
      expect(() =>
        scrapeOptions.parse({
          viewport: { width: 1280, height: 720, scale: 2 },
        }),
      ).toThrow();
    });

    it("should reject invalid colorScheme and includeFrames values", () => {
      expect(() => scrapeOptions.parse({ colorScheme: "system" })).toThrow();
      expect(() => scrapeOptions.parse({ includeFrames: "all" })).toThrow();
    });

    it("should reject empty, whitespace-only, or oversized waitFor selectors", () => {
      expect(() => scrapeOptions.parse({ waitFor: "" })).toThrow(
        "waitFor selector must not be empty",
      );
      expect(() => scrapeOptions.parse({ waitFor: "   " })).toThrow(
        "waitFor selector must not be empty",
      );
      expect(() => scrapeOptions.parse({ waitFor: "a".repeat(2049) })).toThrow(
        "waitFor selector must be at most 2048 characters",
      );
      expect(() => scrapeOptions.parse({ waitFor: "2000" })).toThrow(
        "waitFor selector must be a valid CSS selector, not a numeric string",
      );
    });

    it("should allow waitFor selector with small timeout without failing half-timeout numeric check", () => {
      const result = scrapeRequestSchema.parse({
        url: "https://example.com",
        timeout: 1000,
        waitFor: "#ready",
      });
      expect(result.waitFor).toBe("#ready");
    });
  });

  describe("Edge cases", () => {
    it("should handle URL without protocol (should add http://)", () => {
      const input = {
        url: "example.com",
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.url).toMatch(/^https?:\/\//);
    });

    it("should handle undefined integration (optional field)", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
      };

      const result = scrapeRequestSchema.parse(input);
      // Integration transform converts undefined/falsy to null
      expect(result.integration).toBeNull();
    });

    it("should handle json format timeout transformation", () => {
      const input: ScrapeRequestInput = {
        url: "https://example.com",
        formats: [
          {
            type: "json",
            schema: {
              type: "object",
              properties: {
                title: { type: "string" },
              },
            },
          },
        ],
        timeout: 30_000,
        proxy: "basic",
      };

      const result = scrapeRequestSchema.parse(input);
      expect(result.timeout).toBe(60_000);
    });
  });
});
