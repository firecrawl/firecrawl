import {
  concurrentIf,
  describeIf,
  HAS_PROXY,
  HAS_SEARCH,
  TEST_PRODUCTION,
} from "../lib";
import type { Identity } from "./lib";
import { search, searchRaw, searchWithFailure, idmux } from "./lib";
import { config } from "../../../config";

let identity: Identity;

beforeAll(async () => {
  identity = await idmux({
    name: "search",
    concurrency: 100,
    credits: 1_000_000,
  });
}, 10_000);

describeIf(!TEST_PRODUCTION)("self-hosted search client compatibility", () => {
  it("returns web results for the CLI's mixed-source request", async () => {
    const res = await searchRaw(
      {
        query: "firecrawl documentation",
        limit: 1,
        sources: [{ type: "web" }, { type: "alexandria" }],
        toolDetail: "compact",
        domainTools: true,
        integration: "cli",
        origin: "cli.firecrawl@1.30.0",
        ignoreInvalidURLs: false,
      },
      identity,
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.web?.length).toBeGreaterThan(0);
  }, 60_000);

  it("still rejects unrelated unknown fields", async () => {
    const res = await searchRaw(
      { query: "firecrawl", toolDetail: "compact", unknownField: true },
      identity,
    );

    expect(res.statusCode).toBe(400);
    expect(res.body.details).toContainEqual(
      expect.objectContaining({
        code: "unrecognized_keys",
        keys: ["unknownField"],
      }),
    );
  });

  it("still rejects an explicitly Alexandria-only search", async () => {
    const res = await searchRaw(
      { query: "firecrawl", sources: [{ type: "alexandria" }] },
      identity,
    );

    expect(res.statusCode).toBe(400);
    expect(res.body.success).toBe(false);
  });
});

// NOTE: if DDG gives us issues with this, we can disable if SEARXNG is not enabled
describeIf(TEST_PRODUCTION || HAS_SEARCH || HAS_PROXY)("Search tests", () => {
  it.concurrent("works", async () => {
    const res = await search(
      {
        query: "firecrawl",
      },
      identity,
    );
    expect(res.web).toBeDefined();
    expect(res.web?.length).toBeGreaterThan(0);
  }, 60_000);

  it.concurrent("ignores legacy client model on search requests", async () => {
    const body = {
      query: "firecrawl documentation",
      clientModel: "claude-sonnet-4-6",
      limit: 1,
    };
    const res = await search(body, identity);
    expect(res.web?.length).toBeGreaterThan(0);
  }, 60_000);

  it.concurrent("ignores legacy objective on search requests", async () => {
    const body = {
      query: "firecrawl",
      objective: "Find official documentation",
      limit: 1,
    };
    const res = await searchRaw(body, identity);
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.web?.length).toBeGreaterThan(0);
  }, 60_000);

  it.concurrent("works with includeDomains", async () => {
    const res = await search(
      {
        query: "firecrawl",
        includeDomains: ["firecrawl.dev"],
        limit: 3,
      },
      identity,
    );

    expect(res.web).toBeDefined();
    expect(res.web?.length).toBeGreaterThan(0);
    for (const result of res.web ?? []) {
      expect(result.url).toBeDefined();
      const hostname = new URL(result.url).hostname;
      expect(
        hostname === "firecrawl.dev" || hostname.endsWith(".firecrawl.dev"),
      ).toBe(true);
    }
  }, 60_000);

  it.concurrent("works with includeDomains and excludeDomains together", async () => {
    const res = await search(
      {
        query: "firecrawl",
        includeDomains: ["firecrawl.dev"],
        excludeDomains: ["docs.firecrawl.dev"],
        limit: 3,
      },
      identity,
    );

    expect(res.web).toBeDefined();
    expect(res.web?.length).toBeGreaterThan(0);
    for (const result of res.web ?? []) {
      expect(result.url).toBeDefined();
      const hostname = new URL(result.url).hostname.toLowerCase();
      expect(
        hostname === "firecrawl.dev" || hostname.endsWith(".firecrawl.dev"),
      ).toBe(true);
      expect(
        hostname === "docs.firecrawl.dev" ||
          hostname.endsWith(".docs.firecrawl.dev"),
      ).toBe(false);
    }
  }, 60_000);

  it.concurrent("rejects overlapping includeDomains and excludeDomains", async () => {
    const res = await searchWithFailure(
      {
        query: "firecrawl",
        includeDomains: ["firecrawl.dev"],
        excludeDomains: ["firecrawl.dev"],
      },
      identity,
    );

    expect(res.error).toBe("Invalid request body");
  }, 60_000);

  it.concurrent("works with scrape", async () => {
    const res = await search(
      {
        query: "firecrawl.dev",
        limit: 5,
        scrapeOptions: {
          formats: ["markdown"],
        },
        timeout: 120_000,
      },
      identity,
    );

    expect(res.web).toBeDefined();
    expect(res.web?.length).toBeGreaterThan(0);

    let markdownCount = 0;

    for (const doc of res.web ?? []) {
      if (doc.markdown) {
        markdownCount += 1;
      } else {
        // Search can return URLs that are not consistently scrapeable in test environments,
        // so log the failing entries to make partial scrape failures easier to debug.
        console.warn("Search scrape result missing markdown", {
          url: doc.url,
          error: doc.metadata?.error,
          statusCode: doc.metadata?.statusCode,
        });
        expect(
          doc.metadata?.error !== undefined ||
            (doc.metadata?.statusCode ?? 200) >= 400,
        ).toBe(true);
      }
    }

    expect(markdownCount).toBeGreaterThan(0);
  }, 125_000);

  concurrentIf(TEST_PRODUCTION)(
    "works for news",
    async () => {
      const res = await search(
        {
          query: "firecrawl",
          sources: ["news"],
        },
        identity,
      );
      expect(res.news).toBeDefined();
      expect(res.news?.length).toBeGreaterThan(0);
    },
    60_000,
  );

  concurrentIf(TEST_PRODUCTION)(
    "works for images",
    async () => {
      const res = await search(
        {
          query: "firecrawl",
          sources: ["images"],
        },
        identity,
      );
      expect(res.images).toBeDefined();
      expect(res.images?.length).toBeGreaterThan(0);
    },
    60_000,
  );

  concurrentIf(TEST_PRODUCTION)(
    "works for multiple sources",
    async () => {
      const res = await search(
        {
          query: "firecrawl",
          sources: ["web", "news", "images"],
        },
        identity,
      );
      expect(res.web).toBeDefined();
      expect(res.web?.length).toBeGreaterThan(0);
      expect(res.news).toBeDefined();
      expect(res.news?.length).toBeGreaterThan(0);
      expect(res.images).toBeDefined();
      expect(res.images?.length).toBeGreaterThan(0);
    },
    60_000,
  );

  it.concurrent("respects limit for web", async () => {
    const res = await search(
      {
        query: "firecrawl",
        limit: 3,
      },
      identity,
    );
    expect(res.web).toBeDefined();
    expect(res.web?.length).toBeGreaterThan(0);
    expect(res.web?.length).toBeLessThanOrEqual(3);
  }, 60_000);

  concurrentIf(TEST_PRODUCTION)(
    "respects limit for news",
    async () => {
      const res = await search(
        {
          query: "firecrawl",
          sources: ["news"],
          limit: 2,
        },
        identity,
      );
      expect(res.news).toBeDefined();
      expect(res.news?.length).toBeGreaterThan(0);
      expect(res.news?.length).toBeLessThanOrEqual(2);
    },
    60_000,
  );

  it.concurrent("respects limit for above 10", async () => {
    const res = await search(
      {
        query: "firecrawl",
        limit: 20,
      },
      identity,
    );
    expect(res.web).toBeDefined();
    expect(res.web?.length).toBeGreaterThan(0);
    expect(res.web?.length).toBeLessThanOrEqual(20);
  }, 60_000);

  concurrentIf(TEST_PRODUCTION)(
    "respects limit for above 10 images",
    async () => {
      const res = await search(
        {
          query: "firecrawl",
          sources: ["images"],
          limit: 20,
        },
        identity,
      );
      expect(res.images).toBeDefined();
      expect(res.images?.length).toBeGreaterThan(0);
      expect(res.images?.length).toBeLessThanOrEqual(20);
    },
    60_000,
  );

  concurrentIf(TEST_PRODUCTION)(
    "respects limit for above 10 multiple sources",
    async () => {
      const res = await search(
        {
          query: "firecrawl",
          sources: ["web", "news"],
          limit: 20,
        },
        identity,
      );
      expect(res.web).toBeDefined();
      expect(res.web?.length).toBeGreaterThan(0);
      expect(res.web?.length).toBeLessThanOrEqual(20);
      expect(res.news).toBeDefined();
      expect(res.news?.length).toBeGreaterThan(0);
      expect(res.news?.length).toBeLessThanOrEqual(20);
    },
    60_000,
  );

  concurrentIf(TEST_PRODUCTION)(
    "works with safe",
    async () => {
      const res = await search(
        {
          query: "firecrawl",
          safe: true,
        },
        identity,
      );
      expect(res.web).toBeDefined();
      expect(res.web?.length).toBeGreaterThan(0);
    },
    60_000,
  );

  it.concurrent("rejects non-boolean safe", async () => {
    const res = await searchWithFailure(
      {
        query: "firecrawl",
        safe: "active",
      },
      identity,
    );

    expect(res.error).toBe("Invalid request body");
  }, 60_000);

  it.concurrent("country defaults to undefined when location is set", async () => {
    const res = await search(
      {
        query: "firecrawl",
        location: "San Francisco",
      },
      identity,
    );
    expect(res.web).toBeDefined();
    expect(res.web?.length).toBeGreaterThan(0);
  }, 60_000);

  concurrentIf(TEST_PRODUCTION)(
    "targets the country named by location when country is omitted",
    async () => {
      const res = await search(
        {
          query: "gobierno",
          location: "Mexico",
        },
        identity,
      );
      const topHosts = (res.web ?? [])
        .slice(0, 3)
        .map(result => new URL(result.url).hostname);
      expect(topHosts.some(host => host.endsWith("gob.mx"))).toBe(true);
    },
    60_000,
  );

  concurrentIf(TEST_PRODUCTION)(
    "targets the country's location when location is omitted",
    async () => {
      const res = await search(
        {
          query: "gobierno",
          country: "mx",
        },
        identity,
      );
      const topHosts = (res.web ?? [])
        .slice(0, 3)
        .map(result => new URL(result.url).hostname);
      expect(topHosts.some(host => host.endsWith("gob.mx"))).toBe(true);
    },
    60_000,
  );

  it.concurrent("rejects non-string location", async () => {
    const res = await searchWithFailure(
      {
        query: "firecrawl",
        location: 123,
      },
      identity,
    );

    expect(res.error).toBe("Invalid request body");
  }, 60_000);

  // SEARXNG-specific pagination tests
  concurrentIf(!!config.SEARXNG_ENDPOINT)(
    "searxng respects limit of 2 results",
    async () => {
      const res = await search(
        {
          query: "firecrawl",
          limit: 2,
        },
        identity,
      );
      expect(res.web).toBeDefined();
      expect(res.web?.length).toBeGreaterThan(0);
      expect(res.web?.length).toBeLessThanOrEqual(2);
    },
    60_000,
  );

  concurrentIf(!!config.SEARXNG_ENDPOINT)(
    "searxng fetches multiple pages for 21 results",
    async () => {
      const res = await search(
        {
          query: "firecrawl",
          limit: 21,
        },
        identity,
      );
      expect(res.web).toBeDefined();
      expect(res.web?.length).toBeGreaterThan(0);
      expect(res.web?.length).toBeLessThanOrEqual(21);
    },
    60_000,
  );
});
