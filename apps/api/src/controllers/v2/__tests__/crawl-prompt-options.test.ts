import { describe, expect, it } from "vitest";
import type { PromptCrawlerOptions } from "../crawl-prompt-options";
import {
  applyPromptCrawlerOptions,
  parsePromptCrawlerOptions,
} from "../crawl-prompt-options";

describe("crawl-prompt-options", () => {
  it("parses supported prompt options and omits robots override fields", () => {
    const parsed = parsePromptCrawlerOptions({
      includePaths: ["docs/.*"],
      excludePaths: ["docs/private/.*"],
      limit: 50,
      sitemap: "skip",
      delay: 2,
      robotsUserAgent: "CustomBot",
      ignoreRobotsTxt: true,
    });

    expect(parsed).toEqual({
      includePaths: ["docs/.*"],
      excludePaths: ["docs/private/.*"],
      limit: 50,
      sitemap: "skip",
      delay: 2,
    });
    expect("robotsUserAgent" in parsed).toBe(false);
    expect("ignoreRobotsTxt" in parsed).toBe(false);
  });

  it("does not apply prompt-generated robotsUserAgent or ignoreRobotsTxt onto target", () => {
    const target: PromptCrawlerOptions & {
      robotsUserAgent?: string;
      ignoreRobotsTxt?: boolean;
    } = {
      limit: 10_000,
      ignoreRobotsTxt: false,
    };

    applyPromptCrawlerOptions(
      target,
      {
        includePaths: ["blog/.*"],
        limit: 25,
        robotsUserAgent: "CustomBot",
        ignoreRobotsTxt: true,
      },
      { url: "https://example.com", prompt: "crawl the blog" },
    );

    expect(target.includePaths).toEqual(["blog/.*"]);
    expect(target.limit).toBe(25);
    expect(target.robotsUserAgent).toBeUndefined();
    expect(target.ignoreRobotsTxt).toBe(false);
  });

  it("preserves caller-supplied robotsUserAgent and ignoreRobotsTxt on target", () => {
    const target: PromptCrawlerOptions & {
      robotsUserAgent?: string;
      ignoreRobotsTxt?: boolean;
    } = {
      robotsUserAgent: "ApprovedBot",
      ignoreRobotsTxt: true,
    };

    applyPromptCrawlerOptions(
      target,
      {
        includePaths: ["docs/.*"],
        robotsUserAgent: "OtherBot",
        ignoreRobotsTxt: false,
      },
      {
        url: "https://example.com",
        prompt: "crawl docs",
        robotsUserAgent: "ApprovedBot",
        ignoreRobotsTxt: true,
      },
    );

    expect(target.includePaths).toEqual(["docs/.*"]);
    expect(target.robotsUserAgent).toBe("ApprovedBot");
    expect(target.ignoreRobotsTxt).toBe(true);
  });
});
