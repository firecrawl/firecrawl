import { createLogger } from "winston";
import type { performLLMExtract as performLLMExtractFn } from "./llmExtract";
import type { Meta } from "..";
import type { Document } from "../../../controllers/v2/types";
import {
  applyScrapeOptionsDefaults,
  scrapeOptions,
} from "../../../controllers/v2/types";
import { CostTracking } from "../../../lib/cost-tracking";
import { AbortManager } from "../lib/abortManager";
import { executeTransformers } from ".";
import { performLLMExtract } from "./llmExtract";

vi.mock("./llmExtract", async importOriginal => {
  const actual = await importOriginal<{
    performLLMExtract: typeof performLLMExtractFn;
  }>();

  return {
    ...actual,
    performLLMExtract: vi.fn(actual.performLLMExtract),
  };
});

const mockedPerformLLMExtract = vi.mocked(performLLMExtract);

describe("executeTransformers", () => {
  beforeEach(() => {
    mockedPerformLLMExtract.mockClear();
  });

  it("runs JSON extraction on markdown an engine delivered natively", async () => {
    mockedPerformLLMExtract.mockImplementationOnce(async (_meta, document) => ({
      ...document,
      json: { name: "Example Person" },
    }));

    const meta: Meta = {
      id: "test-scrape",
      url: "https://www.linkedin.com/in/example",
      ctx: { teamId: "test-team", zeroDataRetention: false },
      state: {},
      options: {
        ...applyScrapeOptionsDefaults(scrapeOptions.parse({})),
        formats: [
          { type: "markdown" },
          { type: "json", schema: { type: "object" } },
        ],
        onlyMainContent: false,
      },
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

    const inputDoc: Document = {
      rawHtml:
        "<html><head><title>Example</title></head><body><h1>Example Person</h1></body></html>",
      markdown: "# Example Person",
      metadata: {
        sourceURL: "https://www.linkedin.com/in/example",
        url: "https://www.linkedin.com/in/example",
        statusCode: 200,
        contentType: "text/markdown; charset=utf-8",
        proxyUsed: "basic",
      },
    };

    const document = await executeTransformers(meta, inputDoc);

    expect(mockedPerformLLMExtract).toHaveBeenCalledTimes(1);
    expect(document.markdown).toBe("# Example Person");
    expect(document.json).toEqual({ name: "Example Person" });
  });

  it("strips NUL characters from engine-delivered markdown and rawHtml", async () => {
    const meta: Meta = {
      id: "test-scrape-nul",
      url: "https://example.com/form.pdf",
      ctx: { teamId: "test-team", zeroDataRetention: false },
      state: {},
      options: {
        ...applyScrapeOptionsDefaults(scrapeOptions.parse({})),
        formats: [{ type: "markdown" }, { type: "rawHtml" }],
        onlyMainContent: false,
      },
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

    const inputDoc: Document = {
      rawHtml: "<p>field: S\u0000c\u0000h</p>",
      markdown: "field: S\u0000c\u0000h",
      metadata: {
        sourceURL: "https://example.com/form.pdf",
        url: "https://example.com/form.pdf",
        statusCode: 200,
        contentType: "application/pdf",
        proxyUsed: "basic",
      },
    };

    const document = await executeTransformers(meta, inputDoc);

    expect(document.markdown).toBe("field: Sch");
    expect(document.rawHtml).toBe("<p>field: Sch</p>");
  });

  it("passes a text/markdown body through untouched when no markdown is set", async () => {
    // Index cache hits return only the stored raw body, with no markdown.
    const rawBody =
      "# Pricing\n\n### Free\n\n**Price**: $0\n\n- 500 credits\n- [Docs](https://docs.firecrawl.dev/some_path)\n";

    const meta: Meta = {
      id: "test-scrape-md-passthrough",
      url: "https://www.firecrawl.dev/pricing.md",
      ctx: { teamId: "test-team", zeroDataRetention: false },
      state: {},
      options: {
        ...applyScrapeOptionsDefaults(scrapeOptions.parse({})),
        formats: [{ type: "markdown" }],
        onlyMainContent: true,
      },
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

    const document = await executeTransformers(meta, {
      rawHtml: rawBody,
      metadata: {
        sourceURL: "https://www.firecrawl.dev/pricing.md",
        url: "https://www.firecrawl.dev/pricing.md",
        statusCode: 200,
        contentType: "text/markdown; charset=utf-8",
        proxyUsed: "basic",
      },
    });

    expect(document.markdown).toBe(rawBody);
    expect(document.markdown).not.toContain("\\");
  });

  it("runs deterministic CSS parse rules, contacts, and links with includeText", async () => {
    const html = `
      <html>
        <body>
          <nav><a href="/nav">Navigation</a></nav>
          <main>
            <h1>Acme Corp</h1>
            <a class="cta" href="/contact">Contact Us</a>
            <a href="mailto:hello@acme.com">hello@acme.com</a>
            <a href="tel:+1-415-555-0199">(415) 555-0199</a>
            <p>Also reach +44 (0) 20 7946 0958 or logo@2x.png.</p>
            <div class="product" data-sku="A1">
              <span class="name">Hammer</span>
              <span class="price">$12</span>
            </div>
            <div class="product" data-sku="B2">
              <span class="name">Wrench</span>
            </div>
          </main>
        </body>
      </html>
    `;

    const meta: Meta = {
      id: "test-scrape-parse",
      url: "https://acme.com/store",
      ctx: { teamId: "test-team", zeroDataRetention: false },
      state: {},
      options: {
        ...applyScrapeOptionsDefaults(
          scrapeOptions.parse({
            formats: [
              {
                type: "parse",
                rules: {
                  heading: "h1",
                  ctaHref: "a.cta@href",
                  missing: ".not-here",
                  products: {
                    selector: ".product",
                    type: "list",
                    output: {
                      sku: ":scope@data-sku",
                      name: ".name",
                      price: ".price",
                    },
                  },
                },
              },
              "emails",
              "phoneNumbers",
              { type: "links", includeText: true },
            ],
            onlyMainContent: true,
          }),
        ),
      },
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

    const document = await executeTransformers(meta, {
      rawHtml: html,
      metadata: {
        sourceURL: "https://acme.com/store",
        url: "https://acme.com/store",
        statusCode: 200,
        contentType: "text/html; charset=utf-8",
        proxyUsed: "basic",
      },
    });

    expect(document.parsed).toEqual({
      heading: "Acme Corp",
      ctaHref: "https://acme.com/contact",
      missing: null,
      products: [
        { sku: "A1", name: "Hammer", price: "$12" },
        { sku: "B2", name: "Wrench", price: null },
      ],
    });
    expect(document.emails).toEqual(["hello@acme.com"]);
    expect(document.phoneNumbers).toEqual(["+14155550199", "+442079460958"]);
    expect(document.links).toEqual([
      "https://acme.com/contact",
      "mailto:hello@acme.com",
      "tel:+1-415-555-0199",
    ]);
    expect(document.linksWithText).toEqual([
      { url: "https://acme.com/contact", text: "Contact Us" },
      { url: "mailto:hello@acme.com", text: "hello@acme.com" },
      { url: "tel:+1-415-555-0199", text: "(415) 555-0199" },
    ]);
    expect(document.html).toBeUndefined();
    expect(document.markdown).toBeUndefined();
    expect(meta.costTracking.toJSON().calls).toEqual([]);
    expect(meta.costTracking.toJSON().totalCost).toBe(0);
  });

  it("keeps plain links format backwards-compatible without linksWithText", async () => {
    const meta: Meta = {
      id: "test-scrape-links-plain",
      url: "https://acme.com/",
      ctx: { teamId: "test-team", zeroDataRetention: false },
      state: {},
      options: {
        ...applyScrapeOptionsDefaults(
          scrapeOptions.parse({
            formats: ["links"],
            onlyMainContent: false,
          }),
        ),
      },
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

    const document = await executeTransformers(meta, {
      rawHtml: '<html><body><a href="/docs">Docs</a></body></html>',
      metadata: {
        sourceURL: "https://acme.com/",
        url: "https://acme.com/",
        statusCode: 200,
        contentType: "text/html; charset=utf-8",
        proxyUsed: "basic",
      },
    });

    expect(document.links).toEqual(["https://acme.com/docs"]);
    expect(document.linksWithText).toBeUndefined();
    expect(document.emails).toBeUndefined();
    expect(document.phoneNumbers).toBeUndefined();
    expect(document.parsed).toBeUndefined();
  });

  it("extracts contacts from raw text/markdown even when markdown format is also requested", async () => {
    const meta: Meta = {
      id: "test-scrape-md-contacts",
      url: "https://acme.com/llms.txt",
      ctx: { teamId: "test-team", zeroDataRetention: false },
      state: {},
      options: {
        ...applyScrapeOptionsDefaults(
          scrapeOptions.parse({
            formats: ["markdown", "emails", "phoneNumbers"],
            onlyMainContent: false,
          }),
        ),
      },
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

    const document = await executeTransformers(meta, {
      rawHtml:
        "Reach <sales@acme.com>, john_doe@acme.com, [UK](tel:+44%2020%207946%200958), or <tel:+14155550199>.",
      metadata: {
        sourceURL: "https://acme.com/llms.txt",
        url: "https://acme.com/llms.txt",
        statusCode: 200,
        contentType: "text/markdown; charset=utf-8",
        proxyUsed: "basic",
      },
    });

    expect(document.emails).toEqual(["sales@acme.com", "john_doe@acme.com"]);
    expect(document.phoneNumbers).toEqual(["+442079460958", "+14155550199"]);
  });

  it("extracts contacts from engine-delivered native markdown when rawHtml is a synthetic HTML wrapper", async () => {
    const meta: Meta = {
      id: "test-scrape-native-md-contacts",
      url: "https://acme.com/profile",
      ctx: { teamId: "test-team", zeroDataRetention: false },
      state: {},
      options: {
        ...applyScrapeOptionsDefaults(
          scrapeOptions.parse({
            formats: ["markdown", "emails", "phoneNumbers"],
            onlyMainContent: false,
          }),
        ),
      },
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

    const document = await executeTransformers(meta, {
      rawHtml:
        "<html><head><title>Acme</title></head><body><h1>Acme</h1></body></html>",
      markdown: String.raw`Contact jane\_smith@acme.com or +1 (415) 555-0199.`,
      metadata: {
        sourceURL: "https://acme.com/profile",
        url: "https://acme.com/profile",
        statusCode: 200,
        contentType: "text/markdown; charset=utf-8",
        proxyUsed: "basic",
      },
    });

    expect(document.emails).toEqual(["jane_smith@acme.com"]);
    expect(document.phoneNumbers).toEqual(["+14155550199"]);
  });
});
