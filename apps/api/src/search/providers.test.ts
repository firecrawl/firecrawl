import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  searxngSearchLegacy: vi.fn(),
  searxngSearchV2: vi.fn(),
  ddgSearch: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("undici", async importOriginal => {
  const actual = await importOriginal();
  if (typeof actual === "object" && actual !== null) {
    return { ...actual, fetch: mocks.fetch };
  }
  return { fetch: mocks.fetch };
});

vi.mock("./searxng", () => ({
  searxng_search: mocks.searxngSearchLegacy,
}));
vi.mock("./v2/searxng", () => ({
  searxng_search: mocks.searxngSearchV2,
}));
vi.mock("./v2/ddgsearch", () => ({
  ddgSearch: mocks.ddgSearch,
}));

import { createLogger } from "winston";
import { config } from "../config";
import { coreSearchProviderSpecs } from "../service/search-providers";
import { coreSearchProviders } from "./providers";

const logger = createLogger({ silent: true });

const originalSearxngEndpoint = config.SEARXNG_ENDPOINT;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.fetch.mockReset();
  config.SEARXNG_ENDPOINT = undefined;
});

afterEach(() => {
  config.SEARXNG_ENDPOINT = originalSearxngEndpoint;
});

const byName = (name: string) =>
  coreSearchProviders.find(provider => provider.name === name)!;

describe("coreSearchProviders", () => {
  it("registers only SearXNG and DuckDuckGo matching coreSearchProviderSpecs", () => {
    expect(coreSearchProviders.map(provider => provider.name)).toEqual([
      "searxng",
      "duckduckgo",
    ]);
    expect(
      coreSearchProviders.map(provider =>
        provider.supportsUsOnly
          ? {
              name: provider.name,
              priority: provider.priority,
              supportsUsOnly: true,
            }
          : {
              name: provider.name,
              priority: provider.priority,
            },
      ),
    ).toEqual(coreSearchProviderSpecs);
  });

  it("evaluates enabled() dynamically from config", () => {
    expect(byName("searxng").enabled()).toBe(false);
    expect(byName("duckduckgo").enabled()).toBe(true);

    config.SEARXNG_ENDPOINT = "http://searxng.test";

    expect(byName("searxng").enabled()).toBe(true);
    expect(byName("duckduckgo").enabled()).toBe(true);
  });

  it("returns null from searxng when results are empty or filtered out by domains", async () => {
    mocks.searxngSearchV2.mockResolvedValue({
      web: [{ url: "https://example.com", title: "Example", description: "" }],
    });

    const filteredOut = await byName("searxng").search({
      query: "firecrawl",
      numResults: 5,
      logger,
      includeDomains: ["firecrawl.dev"],
    });
    expect(filteredOut).toBeNull();

    mocks.searxngSearchLegacy.mockResolvedValue([]);
    const legacyEmpty = await byName("searxng").search({
      query: "firecrawl",
      numResults: 5,
      logger,
      legacy: true,
    });
    expect(legacyEmpty).toBeNull();
  });

  it("preserves DuckDuckGo options without forwarding location and filters domains in v2", async () => {
    mocks.ddgSearch.mockResolvedValue({
      web: [
        { url: "https://example.com", title: "Example", description: "" },
        { url: "https://firecrawl.dev", title: "Firecrawl", description: "" },
      ],
    });

    const result = await byName("duckduckgo").search({
      query: "firecrawl",
      numResults: 7,
      logger,
      tbs: "d",
      lang: "en",
      country: "us",
      location: "San Francisco,California,United States",
      proxy: "http://proxy.test",
      timeout: 3000,
      includeDomains: ["firecrawl.dev"],
    });

    expect(mocks.ddgSearch).toHaveBeenCalledWith("firecrawl", 7, {
      tbs: "d",
      lang: "en",
      country: "us",
      proxy: "http://proxy.test",
      timeout: 3000,
    });
    expect(result).toEqual({
      web: [
        { url: "https://firecrawl.dev", title: "Firecrawl", description: "" },
      ],
    });
  });

  it("returns null from DuckDuckGo when legacy search returns no results", async () => {
    mocks.ddgSearch.mockResolvedValue({ web: [] });

    const result = await byName("duckduckgo").search({
      query: "firecrawl",
      numResults: 5,
      logger,
      legacy: true,
    });

    expect(result).toBeNull();
  });

  it("matches includeDomains and excludeDomains against unwrapped redirect destinations", async () => {
    mocks.searxngSearchV2.mockResolvedValue({
      web: [
        {
          url: "https://www.google.com/url?q=https%3A%2F%2Ffirecrawl.dev%2Fpricing",
          title: "Pricing",
          description: "",
        },
        {
          url: "https://www.google.com/url?q=https%3A%2F%2Fblog.firecrawl.dev%2Fpost",
          title: "Blog",
          description: "",
        },
        {
          url: "https://www.google.com/url?q=https%3A%2F%2Fexample.com%2Fother",
          title: "Other",
          description: "",
        },
      ],
    });

    const result = await byName("searxng").search({
      query: "firecrawl",
      numResults: 5,
      logger,
      includeDomains: ["firecrawl.dev"],
      excludeDomains: ["blog.firecrawl.dev"],
    });

    expect(result).toEqual({
      web: [
        {
          url: "https://firecrawl.dev/pricing",
          title: "Pricing",
          description: "",
        },
      ],
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("resolves opaque Google redirect wrappers before DuckDuckGo domain filtering", async () => {
    mocks.ddgSearch.mockResolvedValue({
      web: [
        {
          url: "https://www.google.com/goto?url=CAESkeep&gsessionid=a",
          title: "Keep",
          description: "",
        },
        {
          url: "https://www.google.com/goto?url=CAESdrop&gsessionid=b",
          title: "Drop",
          description: "",
        },
      ],
    });
    mocks.fetch.mockImplementation(async (url: unknown) => ({
      status: 302,
      headers: new Headers({
        location: String(url).includes("CAESkeep")
          ? "https://firecrawl.dev/story"
          : "https://example.com/story",
      }),
      body: null,
    }));

    const result = await byName("duckduckgo").search({
      query: "story",
      numResults: 5,
      logger,
      timeout: 3000,
      includeDomains: ["firecrawl.dev"],
    });

    expect(result).toEqual({
      web: [
        {
          url: "https://firecrawl.dev/story",
          title: "Keep",
          description: "",
        },
      ],
    });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });
});
