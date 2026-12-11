vi.mock("uuid", () => ({
  v7: vi.fn(() => "job-1"),
}));

import { describe, expect, it, vi } from "vitest";
import { createLogger } from "winston";
import { scrapeOptions } from "../controllers/v2/types";
import { getItemsToScrape, scrapeSearchResults } from "./scrape";
import { processJobInternal } from "../services/worker/scrape-worker";
import {
  defaultModules,
  noBlocklist,
  noLimits,
  unrestrictedPolicy,
} from "../service/defaults";
import type { RequestContext } from "../service/request-context";
import type { CoreParts } from "../service/service";
import { testService, withService } from "../service/testing";

interface PolicyRequestContext extends RequestContext {
  policy: {
    threatProtection: {
      mode: string;
    };
  };
}

const defaultScrapeOptions = scrapeOptions.parse({});
const logger = createLogger({ silent: true });

vi.mock("../services/worker/scrape-worker", () => ({
  processJobInternal: vi.fn().mockResolvedValue({
    markdown: "body",
    metadata: { creditsUsed: 1, statusCode: 200, proxyUsed: "basic" },
  }),
}));

const parts: CoreParts = { core: { name: "core" }, logger: { error: vi.fn() } };

describe("scrapeSearchResults", () => {
  it.each([
    {
      name: "inherits the search timeout when no scrape timeout is set",
      searchTimeout: 60_000,
      scrapeTimeout: undefined,
      expectedTimeout: 60_000,
    },
    {
      name: "preserves an explicitly set scrape timeout",
      searchTimeout: 60_000,
      scrapeTimeout: 12_000,
      expectedTimeout: 12_000,
    },
    {
      name: "applies the minimum scrape timeout to a smaller search timeout",
      searchTimeout: 500,
      scrapeTimeout: undefined,
      expectedTimeout: 1000,
    },
    {
      name: "preserves an inherited search timeout at Node's timer limit",
      searchTimeout: 2_147_483_647,
      scrapeTimeout: undefined,
      expectedTimeout: 2_147_483_647,
    },
    {
      name: "caps a larger inherited search timeout at Node's timer limit",
      searchTimeout: 2_147_483_648,
      scrapeTimeout: undefined,
      expectedTimeout: 2_147_483_647,
    },
    {
      name: "caps an inherited search timeout of 2,147,484,647 ms at Node's timer limit",
      searchTimeout: 2_147_484_647,
      scrapeTimeout: undefined,
      expectedTimeout: 2_147_483_647,
    },
    {
      name: "does not cap an explicit scrape timeout above Node's timer limit",
      searchTimeout: 60_000,
      scrapeTimeout: 2_147_483_648,
      expectedTimeout: 2_147_483_648,
    },
  ])("$name", async ({ searchTimeout, scrapeTimeout, expectedTimeout }) => {
    vi.mocked(processJobInternal).mockClear();
    const searchScrapeOptions = { ...defaultScrapeOptions };
    if (scrapeTimeout !== undefined) {
      searchScrapeOptions.timeout = scrapeTimeout;
    }

    await scrapeSearchResults(
      [
        {
          url: "https://example.com",
          title: "Example",
          description: "Desc",
        },
      ],
      {
        teamId: "team-1",
        origin: "api",
        timeout: searchTimeout,
        scrapeOptions: searchScrapeOptions,
        apiKeyId: 123,
      },
      logger,
      null,
    );

    expect(processJobInternal).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          scrapeOptions: expect.objectContaining({ timeout: expectedTimeout }),
        }),
      }),
    );
  });

  it("preserves billing metadata and uses limits.jobPriority on spawned scrape jobs", async () => {
    const jobPriority = vi.fn().mockResolvedValue(17);

    await withService(
      testService(defaultModules(), parts, {
        limits: {
          ...noLimits(),
          jobPriority,
        },
      }),
      async () => {
        await scrapeSearchResults(
          [
            {
              url: "https://example.com",
              title: "Example",
              description: "Desc",
            },
          ],
          {
            teamId: "team-1",
            origin: "api",
            timeout: 60_000,
            scrapeOptions: defaultScrapeOptions,
            apiKeyId: 123,
            requestId: "req-1",
            billing: { endpoint: "agent" },
          },
          logger,
          null,
        );
      },
    );

    expect(jobPriority).toHaveBeenCalledWith({
      ctx: {
        teamId: "team-1",
        zeroDataRetention: false,
        flags: null,
        orgId: null,
        apiKeyId: 123,
        billing: { endpoint: "agent" },
      },
      base: 10,
    });
    expect(processJobInternal).toHaveBeenCalledWith(
      expect.objectContaining({
        priority: 17,
        data: expect.objectContaining({
          billing: { endpoint: "agent" },
        }),
      }),
    );
  });

  it("puts the request context on spawned scrape jobs", async () => {
    await scrapeSearchResults(
      [
        {
          url: "https://example.com",
          title: "Example",
          description: "Desc",
        },
      ],
      {
        teamId: "team-1",
        orgId: "org-1",
        origin: "api",
        timeout: 60_000,
        scrapeOptions: defaultScrapeOptions,
        apiKeyId: 123,
        zeroDataRetention: true,
        billing: { endpoint: "search" },
      },
      logger,
      { checkRobotsOnScrape: true },
    );

    expect(processJobInternal).toHaveBeenLastCalledWith(
      expect.objectContaining({
        priority: 10,
        data: expect.objectContaining({
          ctx: {
            teamId: "team-1",
            zeroDataRetention: true,
            flags: { checkRobotsOnScrape: true },
            orgId: "org-1",
            apiKeyId: 123,
            billing: { endpoint: "search" },
          },
          team_id: "team-1",
          zeroDataRetention: true,
          apiKeyId: 123,
          billing: { endpoint: "search" },
          internalOptions: expect.objectContaining({
            orgId: "org-1",
            teamFlags: { checkRobotsOnScrape: true },
          }),
        }),
      }),
    );
  });
  it("enforces forced scrape ZDR and dual-writes threatProtection on child scrapes", async () => {
    const parentCtx: PolicyRequestContext = {
      teamId: "team-zdr",
      zeroDataRetention: false,
      flags: { scrapeZDR: "forced" },
      orgId: "org-zdr",
      apiKeyId: 55,
      billing: { endpoint: "search", jobId: "search-1" },
      policy: { threatProtection: { mode: "block" } },
    };

    await scrapeSearchResults(
      [
        {
          url: "https://example.com",
          title: "Example",
          description: "Desc",
        },
      ],
      {
        teamId: "team-zdr",
        orgId: "org-zdr",
        origin: "api",
        timeout: 60_000,
        scrapeOptions: defaultScrapeOptions,
        apiKeyId: 55,
        zeroDataRetention: false,
        billing: { endpoint: "search", jobId: "search-1" },
        ctx: parentCtx,
      },
      logger,
      { scrapeZDR: "forced" },
    );

    expect(processJobInternal).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          zeroDataRetention: true,
          ctx: expect.objectContaining({
            teamId: "team-zdr",
            zeroDataRetention: true,
            billing: { endpoint: "search", jobId: "search-1" },
          }),
          internalOptions: expect.objectContaining({
            zeroDataRetention: true,
            threatProtection: { mode: "block" },
          }),
        }),
      }),
    );
  });
});

describe("getItemsToScrape", () => {
  const parts = { core: { name: "core" }, logger: { error: vi.fn() } };
  const sampleResults = {
    web: [
      { url: "https://allowed.example/a", title: "A", description: "a" },
      { url: "https://blocked.example/b", title: "B", description: "b" },
    ],
    news: [
      { url: "https://blocked.example/n", title: "N", snippet: "n" },
      { url: "https://allowed.example/n", title: "N2", snippet: "n2" },
    ],
    images: [
      { url: "https://allowed.example/i.png", title: "I" },
      { url: "https://blocked.example/i.png", title: "I2" },
    ],
  };

  it("keeps all items under noBlocklist()", async () => {
    await withService(testService(defaultModules(), parts), async () => {
      const items = await getItemsToScrape(sampleResults, null, {
        team_id: "team-1",
        org_id: "org-1",
        origin: "search",
      });
      expect(items.map(i => i.scrapeInput.url)).toEqual([
        "https://allowed.example/a",
        "https://blocked.example/b",
        "https://blocked.example/n",
        "https://allowed.example/n",
        "https://allowed.example/i.png",
        "https://blocked.example/i.png",
      ]);
    });
  });

  it("filters URLs blocked by the installed blocklist module and disables recording when context is omitted", async () => {
    const isBlocked = vi.fn(
      (url: string) => new URL(url).hostname === "blocked.example",
    );

    await withService(
      testService(defaultModules(), parts, {
        blocklist: { ...noBlocklist(), isBlocked },
      }),
      async () => {
        const items = await getItemsToScrape(sampleResults, null, {
          team_id: "team-1",
          org_id: "org-1",
          origin: "search",
        });
        expect(items.map(i => i.scrapeInput.url)).toEqual([
          "https://allowed.example/a",
          "https://allowed.example/n",
          "https://allowed.example/i.png",
        ]);
        expect(isBlocked).toHaveBeenCalledWith(
          "https://blocked.example/b",
          expect.objectContaining({ teamId: "team-1", orgId: "org-1" }),
          { origin: "search" },
        );

        isBlocked.mockClear();
        await getItemsToScrape(
          {
            web: [
              { url: "https://allowed.example/a", title: "A", description: "" },
            ],
          },
          null,
        );
        expect(isBlocked).toHaveBeenCalledWith(
          "https://allowed.example/a",
          expect.objectContaining({ teamId: "", orgId: null }),
          { record: false },
        );
      },
    );
  });

  it("delegates candidate filtering to policy.admitScrapeUrl when installed", async () => {
    const isBlocked = vi.fn(() => true);
    const admitScrapeUrl = vi.fn(
      async ({ url }: { url: string }) =>
        url.endsWith("/b") || url.endsWith("/n"),
    );

    await withService(
      testService(defaultModules(), parts, {
        blocklist: { ...noBlocklist(), isBlocked },
        policy: { ...unrestrictedPolicy(), admitScrapeUrl },
      }),
      async () => {
        const items = await getItemsToScrape(sampleResults, null, {
          team_id: "team-1",
          org_id: "org-1",
          origin: "search",
          scrapeOptions: defaultScrapeOptions,
        });
        expect(items.map(i => i.scrapeInput.url)).toEqual([
          "https://blocked.example/b",
          "https://blocked.example/n",
          "https://allowed.example/n",
        ]);
        expect(isBlocked).not.toHaveBeenCalled();
        expect(admitScrapeUrl).toHaveBeenCalledWith({
          url: "https://blocked.example/b",
          ctx: expect.objectContaining({ teamId: "team-1", orgId: "org-1" }),
          origin: "search",
          scrapeOptions: defaultScrapeOptions,
        });

        admitScrapeUrl.mockClear();
        await getItemsToScrape(
          {
            web: [
              { url: "https://allowed.example/a", title: "A", description: "" },
            ],
          },
          null,
        );
        expect(admitScrapeUrl).toHaveBeenCalledWith({
          url: "https://allowed.example/a",
          ctx: expect.objectContaining({ teamId: "", orgId: null }),
          record: false,
        });
      },
    );
  });

  it("drops only the failing candidate when policy.admitScrapeUrl rejects", async () => {
    const admitScrapeUrl = vi.fn(async ({ url }: { url: string }) => {
      if (url.endsWith("/b")) {
        throw new Error("transient failure");
      }
      return url.endsWith("/a") || url.endsWith("/n");
    });

    await withService(
      testService(defaultModules(), parts, {
        policy: { ...unrestrictedPolicy(), admitScrapeUrl },
      }),
      async () => {
        const items = await getItemsToScrape(sampleResults, null, {
          team_id: "team-1",
          org_id: "org-1",
          origin: "search",
        });
        expect(items.map(i => i.scrapeInput.url)).toEqual([
          "https://allowed.example/a",
          "https://blocked.example/n",
          "https://allowed.example/n",
        ]);
      },
    );
  });
});
