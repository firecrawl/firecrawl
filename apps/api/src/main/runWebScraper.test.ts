import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/crawl-redis", async importOriginal => ({
  ...(await importOriginal<object>()),
  getCrawl: vi.fn(async () => null),
}));
vi.mock("../scraper/WebScraper/utils/blocklist", () => ({
  isUrlBlocked: vi.fn(() => false),
}));

import { scrapeOptions } from "../controllers/v2/types";
import { CostTracking } from "../lib/cost-tracking";
import { stopsCrawlRetry } from "../lib/error";
import { coreEngineFeatures } from "../scraper/scrapeURL/engines";
import { EngineError, NoEnginesLeftError } from "../scraper/scrapeURL/error";
import { createService, replaceService } from "../service/service";
import { startWebScraperPipeline } from "./runWebScraper";

class RaceEndingError extends Error {
  constructor(private readonly stopsRetry: boolean) {
    super("the engine race is over");
  }

  get abortsEngineRace(): boolean {
    return true;
  }

  get stopsCrawlRetry(): boolean {
    return this.stopsRetry;
  }
}

async function crawlPageFailingWith(error: Error) {
  const first = vi.fn(async () => {
    throw error;
  });
  const second = vi.fn(async () => {
    throw error;
  });
  const engine = {
    features: {},
    enabled: () => true,
    maxReasonableTime: () => 5000,
  };
  replaceService(
    createService(
      { modules: {} },
      {
        core: {
          name: "core",
          engines: [
            { ...engine, name: "playwright", quality: 20, scrape: first },
            { ...engine, name: "fetch", quality: 5, scrape: second },
          ],
          engineFeatures: coreEngineFeatures,
        },
        logger: { error: vi.fn() },
      },
    ),
  );

  const response = await startWebScraperPipeline({
    job: {
      id: "crawl-page",
      status: "active",
      createdAt: new Date(),
      priority: 0,
      data: {
        mode: "single_urls",
        url: "https://example.com",
        team_id: "team-1",
        crawl_id: "crawl-1",
        origin: "api",
        apiKeyId: null,
        zeroDataRetention: false,
        scrapeOptions: scrapeOptions.parse({ formats: ["markdown"] }),
      },
    },
    costTracking: new CostTracking(),
  });
  if (response.success) {
    throw new Error("expected the scrape to fail");
  }
  return { error: response.error, first, second };
}

afterEach(() => {
  replaceService(undefined);
});

describe("crawl page retries", () => {
  it("stop when the error that ended the engine race asks for it", async () => {
    const { error, first, second } = await crawlPageFailingWith(
      new RaceEndingError(true),
    );

    expect(error).toBeInstanceOf(NoEnginesLeftError);
    expect(stopsCrawlRetry(error)).toBe(true);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it("continue when the error that ended the engine race does not", async () => {
    const { error, first, second } = await crawlPageFailingWith(
      new RaceEndingError(false),
    );

    expect(error).toBeInstanceOf(NoEnginesLeftError);
    expect(stopsCrawlRetry(error)).toBe(false);
    expect(first).toHaveBeenCalledTimes(3);
    expect(second).not.toHaveBeenCalled();
  });

  it("continue after ordinary engine failures", async () => {
    const { first, second } = await crawlPageFailingWith(
      new EngineError("failed"),
    );

    expect(first).toHaveBeenCalledTimes(3);
    expect(second).toHaveBeenCalledTimes(3);
  });
});
