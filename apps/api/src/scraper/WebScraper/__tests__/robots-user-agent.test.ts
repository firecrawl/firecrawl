import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../scrapeURL", () => ({
  scrapeURL: vi.fn(async () => ({ success: false, error: "unreachable" })),
}));

import { scrapeURL } from "../../scrapeURL";
import { crawlToCrawler } from "../../../lib/crawl-redis";
import type { StoredCrawl } from "../../../lib/crawl-redis";
import { scrapeOptions } from "../../../controllers/v2/types";
import type { TeamFlags } from "../../../controllers/v2/types";

const ROBOTS_TXT = [
  "User-agent: CustomBot",
  "Allow: /",
  "",
  "User-agent: *",
  "Disallow: /private",
].join("\n");

function makeStoredCrawl(options?: {
  crawlerRobotsUserAgent?: string;
  ctxRobotsUserAgent?: string;
  ctxFlags?: TeamFlags;
}): StoredCrawl {
  const ctx: NonNullable<StoredCrawl["ctx"]> = {
    teamId: "team-a",
    zeroDataRetention: false,
  };
  if (options?.ctxRobotsUserAgent !== undefined) {
    ctx.robotsUserAgent = options.ctxRobotsUserAgent;
  }
  if (options?.ctxFlags !== undefined) {
    ctx.flags = options.ctxFlags;
  }

  return {
    originUrl: "https://example.com/",
    crawlerOptions: options?.crawlerRobotsUserAgent
      ? { robotsUserAgent: options.crawlerRobotsUserAgent }
      : {},
    scrapeOptions: scrapeOptions.parse({}),
    ctx,
    internalOptions: { teamId: "team-a", orgId: null },
    team_id: "team-a",
    createdAt: 0,
  };
}

beforeEach(() => {
  vi.mocked(scrapeURL).mockClear();
});

describe("crawlToCrawler robotsUserAgent flag gating", () => {
  it("ignores robotsUserAgent when team flags omit customRobotsAgent", async () => {
    const sc = makeStoredCrawl({ crawlerRobotsUserAgent: "CustomBot" });
    const crawler = crawlToCrawler("crawl-no-flag", sc, {});
    crawler.importRobotsTxt(ROBOTS_TXT);

    expect(crawler.isRobotsAllowed("https://example.com/private")).toBe(false);

    await crawler.getRobotsTxt();
    expect(scrapeURL).toHaveBeenCalledTimes(1);
    const scrapeOpts = vi.mocked(scrapeURL).mock.calls[0]?.[2];
    expect(scrapeOpts?.headers?.["User-Agent"]).toBeUndefined();
  });

  it("ignores robotsUserAgent when customRobotsAgent is disabled in live team flags", () => {
    const sc = makeStoredCrawl({
      crawlerRobotsUserAgent: "CustomBot",
      ctxRobotsUserAgent: "CustomBot",
      ctxFlags: { customRobotsAgent: "allowed" },
    });
    const crawler = crawlToCrawler("crawl-disabled", sc, {
      customRobotsAgent: "disabled",
    });
    crawler.importRobotsTxt(ROBOTS_TXT);

    expect(crawler.isRobotsAllowed("https://example.com/private")).toBe(false);
  });

  it("ignores robotsUserAgent when ctx.flags omits customRobotsAgent and live teamFlags is null", () => {
    const sc = makeStoredCrawl({
      crawlerRobotsUserAgent: "CustomBot",
      ctxFlags: {},
    });
    const crawler = crawlToCrawler("crawl-ctx-flags", sc, null);
    crawler.importRobotsTxt(ROBOTS_TXT);

    expect(crawler.isRobotsAllowed("https://example.com/private")).toBe(false);
  });

  it("applies robotsUserAgent when customRobotsAgent is allowed", async () => {
    const sc = makeStoredCrawl({ crawlerRobotsUserAgent: "CustomBot" });
    const crawler = crawlToCrawler("crawl-allowed", sc, {
      customRobotsAgent: "allowed",
    });
    crawler.importRobotsTxt(ROBOTS_TXT);

    expect(crawler.isRobotsAllowed("https://example.com/private")).toBe(true);

    await crawler.getRobotsTxt();
    expect(scrapeURL).toHaveBeenCalledTimes(1);
    const scrapeOpts = vi.mocked(scrapeURL).mock.calls[0]?.[2];
    expect(scrapeOpts?.headers?.["User-Agent"]).toBe("CustomBot");
  });

  it("preserves robotsUserAgent when no team flags are present", () => {
    const sc = makeStoredCrawl({ crawlerRobotsUserAgent: "CustomBot" });
    const crawler = crawlToCrawler("crawl-unflagged", sc, null);
    crawler.importRobotsTxt(ROBOTS_TXT);

    expect(crawler.isRobotsAllowed("https://example.com/private")).toBe(true);
  });
});
