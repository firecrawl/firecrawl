import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { scrapeURL } from ".";
import { scrapeOptions } from "../../controllers/v2/types";
import type { NetworkResponse } from "../../controllers/v2/types";
import { coreEngineFeatures } from "./engines";
import type { EngineScrapeResult } from "./engines";
import { coreLlmProviders } from "../../lib/generic-ai";
import { CostTracking } from "../../lib/cost-tracking";
import {
  AgentIndexOnlyError,
  NoCachedDataError,
  NoEnginesLeftError,
} from "./error";
import { createService, replaceService } from "../../service/service";
import type { Engine } from "../../service/engines";

function makeBrowserEngine(
  scrapeImpl: (
    ...args: Parameters<Engine["scrape"]>
  ) => Promise<EngineScrapeResult>,
): Engine {
  return {
    name: "playwright",
    quality: 50,
    features: {
      network: true,
      waitFor: true,
      actions: true,
    },
    enabled: () => true,
    scrape: scrapeImpl,
  };
}

function makeCacheEngine(scrapeImpl: Engine["scrape"]): Engine {
  return {
    name: "fetch",
    quality: 1000,
    cache: true,
    features: {
      waitFor: true,
    },
    enabled: () => true,
    scrape: scrapeImpl,
  };
}

describe("scrapeURL network format pipeline", () => {
  afterEach(() => {
    replaceService(undefined);
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("passes captured network responses through to document.network and skips cache engines", async () => {
    const cacheScrape = vi.fn<Engine["scrape"]>();
    const captured: Array<NetworkResponse> = [
      {
        url: "https://api.example.com/v1/items?page=1",
        status: 200,
        contentType: "application/json",
        body: '{"items":[1,2,3]}',
        encoding: "utf8",
      },
      {
        url: "https://api.example.com/v1/icon.png",
        status: 200,
        contentType: "image/png",
        body: "iVBORw0KGgo=",
        encoding: "base64",
      },
    ];
    const browserScrape = vi.fn<Engine["scrape"]>(async meta => ({
      url: meta.url,
      html: "<html><body><h1>Hello</h1></body></html>",
      statusCode: 200,
      proxyUsed: "basic",
      network: captured,
    }));

    replaceService(
      createService(
        { modules: {} },
        {
          core: {
            name: "core",
            engines: [
              makeCacheEngine(cacheScrape),
              makeBrowserEngine(browserScrape),
            ],
            engineFeatures: coreEngineFeatures,
            llmProviders: coreLlmProviders,
          },
          logger: { error: vi.fn() },
        },
      ),
    );

    const out = await scrapeURL(
      "test:network-passthrough",
      "https://example.com",
      scrapeOptions.parse({
        formats: [
          "markdown",
          { type: "network", urls: ["https://api.example.com/v1/*"] },
        ],
      }),
      { teamId: "test", orgId: null },
      new CostTracking(),
    );

    expect(cacheScrape).not.toHaveBeenCalled();
    expect(browserScrape).toHaveBeenCalledTimes(1);
    expect(out.success).toBe(true);
    if (out.success) {
      expect(out.document.network).toEqual(captured);
      expect(out.document.markdown).toContain("Hello");
    }
  });

  it("returns empty array cleanly when network format matches nothing", async () => {
    const browserScrape = vi.fn<Engine["scrape"]>(async meta => ({
      url: meta.url,
      html: "<html><body><p>Page</p></body></html>",
      statusCode: 200,
      proxyUsed: "basic",
      network: [],
    }));

    replaceService(
      createService(
        { modules: {} },
        {
          core: {
            name: "core",
            engines: [makeBrowserEngine(browserScrape)],
            engineFeatures: coreEngineFeatures,
            llmProviders: coreLlmProviders,
          },
          logger: { error: vi.fn() },
        },
      ),
    );

    const out = await scrapeURL(
      "test:network-empty",
      "https://example.com",
      scrapeOptions.parse({
        formats: [{ type: "network", urls: ["https://api.example.com/*"] }],
      }),
      { teamId: "test", orgId: null },
      new CostTracking(),
    );

    expect(out.success).toBe(true);
    if (out.success) {
      expect(out.document.network).toEqual([]);
      expect(out.document.markdown).toBeUndefined();
    }
  });

  it("strips unexpected document.network when network format was not requested", async () => {
    const browserScrape = vi.fn<Engine["scrape"]>(async meta => ({
      url: meta.url,
      html: "<html><body><p>Page</p></body></html>",
      statusCode: 200,
      proxyUsed: "basic",
      network: [
        {
          url: "https://api.example.com/unexpected",
          status: 200,
          body: "secret",
          encoding: "utf8",
        },
      ],
    }));

    replaceService(
      createService(
        { modules: {} },
        {
          core: {
            name: "core",
            engines: [makeBrowserEngine(browserScrape)],
            engineFeatures: coreEngineFeatures,
            llmProviders: coreLlmProviders,
          },
          logger: { error: vi.fn() },
        },
      ),
    );

    const out = await scrapeURL(
      "test:network-stripped",
      "https://example.com",
      scrapeOptions.parse({ formats: ["markdown"] }),
      { teamId: "test", orgId: null },
      new CostTracking(),
    );

    expect(out.success).toBe(true);
    if (out.success) {
      expect(out.document.network).toBeUndefined();
    }
  });

  it("rejects network format when agentIndexOnly or minAge is set", async () => {
    replaceService(
      createService(
        { modules: {} },
        {
          core: {
            name: "core",
            engines: [
              makeBrowserEngine(async meta => ({
                url: meta.url,
                html: "<html></html>",
                statusCode: 200,
                proxyUsed: "basic",
              })),
            ],
            engineFeatures: coreEngineFeatures,
            llmProviders: coreLlmProviders,
          },
          logger: { error: vi.fn() },
        },
      ),
    );

    const agentIndexOut = await scrapeURL(
      "test:network-agent-index-only",
      "https://example.com",
      scrapeOptions.parse({
        formats: [{ type: "network", urls: ["https://api.example.com/*"] }],
      }),
      { teamId: "test", orgId: null, agentIndexOnly: true },
      new CostTracking(),
    );
    expect(agentIndexOut.success).toBe(false);
    if (!agentIndexOut.success) {
      expect(agentIndexOut.error).toBeInstanceOf(AgentIndexOnlyError);
    }

    const minAgeOut = await scrapeURL(
      "test:network-min-age",
      "https://example.com",
      {
        ...scrapeOptions.parse({
          formats: [{ type: "network", urls: ["https://api.example.com/*"] }],
        }),
        minAge: 0,
      } as Parameters<typeof scrapeURL>[2],
      { teamId: "test", orgId: null },
      new CostTracking(),
    );
    expect(minAgeOut.success).toBe(false);
    if (!minAgeOut.success) {
      expect(minAgeOut.error).toBeInstanceOf(NoCachedDataError);
    }
  });

  it("succeeds for network-only scrapes even when the main document HTML is empty", async () => {
    const captured: Array<NetworkResponse> = [
      {
        url: "https://api.example.com/v1/bootstrap",
        status: 200,
        contentType: "application/json",
        body: '{"ready":true}',
        encoding: "utf8",
      },
    ];
    const browserScrape = vi.fn<Engine["scrape"]>(async meta => ({
      url: meta.url,
      html: "",
      statusCode: 200,
      proxyUsed: "basic",
      network: captured,
    }));

    replaceService(
      createService(
        { modules: {} },
        {
          core: {
            name: "core",
            engines: [makeBrowserEngine(browserScrape)],
            engineFeatures: coreEngineFeatures,
            llmProviders: coreLlmProviders,
          },
          logger: { error: vi.fn() },
        },
      ),
    );

    const out = await scrapeURL(
      "test:network-only-empty-html",
      "https://example.com",
      scrapeOptions.parse({
        formats: [{ type: "network", urls: ["https://api.example.com/*"] }],
      }),
      { teamId: "test", orgId: null },
      new CostTracking(),
    );

    expect(out.success).toBe(true);
    if (out.success) {
      expect(out.document.network).toEqual(captured);
    }
  });

  it("filters out non-network engines in core selectFallbackList when a network-capable engine is available", async () => {
    const fetchScrape = vi.fn<Engine["scrape"]>(async meta => ({
      url: meta.url,
      html: "<html><body>fetch</body></html>",
      statusCode: 200,
      proxyUsed: "basic",
    }));
    const browserScrape = vi.fn<Engine["scrape"]>(async meta => ({
      url: meta.url,
      html: "<html><body>browser</body></html>",
      statusCode: 200,
      proxyUsed: "basic",
      network: [],
    }));

    const nonNetworkHighFeatureEngine: Engine = {
      name: "fetch",
      quality: 100,
      features: {
        useFastMode: true,
        skipTlsVerification: true,
        disableAdblock: true,
        location: true,
        mobile: true,
      },
      enabled: () => true,
      scrape: fetchScrape,
    };

    replaceService(
      createService(
        { modules: {} },
        {
          core: {
            name: "core",
            engines: [
              nonNetworkHighFeatureEngine,
              makeBrowserEngine(browserScrape),
            ],
            engineFeatures: coreEngineFeatures,
            llmProviders: coreLlmProviders,
          },
          logger: { error: vi.fn() },
        },
      ),
    );

    const out = await scrapeURL(
      "test:network-hard-filter",
      "https://example.com",
      scrapeOptions.parse({
        formats: [{ type: "network", urls: ["https://api.example.com/*"] }],
        fastMode: true,
        skipTlsVerification: true,
        blockAds: false,
        mobile: true,
      }),
      { teamId: "test", orgId: null },
      new CostTracking(),
    );

    expect(fetchScrape).not.toHaveBeenCalled();
    expect(browserScrape).toHaveBeenCalledTimes(1);
    expect(out.success).toBe(true);
  });

  it("fails closed with NoEnginesLeftError when no enabled engine supports network capture", async () => {
    const fetchScrape = vi.fn<Engine["scrape"]>(async meta => ({
      url: meta.url,
      html: "<html><body>fetch</body></html>",
      statusCode: 200,
      proxyUsed: "basic",
    }));

    replaceService(
      createService(
        { modules: {} },
        {
          core: {
            name: "core",
            engines: [
              {
                name: "fetch",
                quality: 5,
                features: { useFastMode: true, skipTlsVerification: true },
                enabled: () => true,
                scrape: fetchScrape,
              },
            ],
            engineFeatures: coreEngineFeatures,
            llmProviders: coreLlmProviders,
          },
          logger: { error: vi.fn() },
        },
      ),
    );

    const out = await scrapeURL(
      "test:network-no-engine",
      "https://example.com",
      scrapeOptions.parse({
        formats: [
          "markdown",
          { type: "network", urls: ["https://api.example.com/*"] },
        ],
      }),
      { teamId: "test", orgId: null },
      new CostTracking(),
    );

    expect(fetchScrape).not.toHaveBeenCalled();
    expect(out.success).toBe(false);
    if (!out.success) {
      expect(out.error).toBeInstanceOf(NoEnginesLeftError);
    }
  });
});
