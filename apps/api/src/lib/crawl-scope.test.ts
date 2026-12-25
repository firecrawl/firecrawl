import { describe, expect, it } from "vitest";
import {
  describeCrawlScope,
  getCrawlScope,
  isWithinCrawlScope,
  stripNonRouteHash,
} from "./crawl-scope";

describe("crawl-scope", () => {
  it("allows canonical non-trailing-slash path for trailing-slash subpath seeds", () => {
    const scope = getCrawlScope("https://example.com/docs/");
    expect(scope).toEqual({ prefix: "/docs/", exact: "/docs" });
    expect(isWithinCrawlScope("/docs", scope)).toBe(true);
    expect(isWithinCrawlScope("/docs/", scope)).toBe(true);
    expect(isWithinCrawlScope("/docs/guide", scope)).toBe(true);
    expect(isWithinCrawlScope("/docsearch", scope)).toBe(false);
    expect(isWithinCrawlScope("/docsearch/page", scope)).toBe(false);
    expect(describeCrawlScope(scope)).toBe("/docs or /docs/*");
  });

  it("normalizes multiple trailing slashes without matching root as empty", () => {
    expect(getCrawlScope("https://example.com/docs///")).toEqual({
      prefix: "/docs/",
      exact: "/docs",
    });
    expect(getCrawlScope("https://example.com/")).toEqual({
      prefix: "/",
      exact: null,
    });
    expect(getCrawlScope("https://example.com")).toEqual({
      prefix: "/",
      exact: null,
    });
  });

  it("keeps document seed scoping to its parent directory", () => {
    const scope = getCrawlScope("https://example.com/docs/guide.html");
    expect(scope).toEqual({ prefix: "/docs/", exact: null });
    expect(isWithinCrawlScope("/docs/other.html", scope)).toBe(true);
    expect(isWithinCrawlScope("/docs", scope)).toBe(false);
  });
});

describe("stripNonRouteHash", () => {
  it("strips section anchors and bare hashes while preserving query params", () => {
    expect(
      stripNonRouteHash(
        "https://example.com/tutorial/commands/#decorator-details",
      ),
    ).toBe("https://example.com/tutorial/commands/");
    expect(stripNonRouteHash("https://example.com/docs/page#")).toBe(
      "https://example.com/docs/page",
    );
    expect(stripNonRouteHash("https://example.com/docs?tab=cli#section")).toBe(
      "https://example.com/docs?tab=cli",
    );
  });

  it("preserves SPA hash routes and URLs without hashes", () => {
    expect(stripNonRouteHash("https://example.com/app#/settings")).toBe(
      "https://example.com/app#/settings",
    );
    expect(stripNonRouteHash("https://example.com/app#!/settings")).toBe(
      "https://example.com/app#!/settings",
    );
    expect(stripNonRouteHash("https://example.com/docs/")).toBe(
      "https://example.com/docs/",
    );
  });

  it("preserves root SPA hash routes and strips section anchors", () => {
    expect(stripNonRouteHash("https://example.com/app#/")).toBe(
      "https://example.com/app#/",
    );
    expect(stripNonRouteHash("https://example.com/app#!/")).toBe(
      "https://example.com/app#!/",
    );
    expect(stripNonRouteHash("https://example.com/app#")).toBe(
      "https://example.com/app",
    );
    expect(stripNonRouteHash("https://example.com/app#a")).toBe(
      "https://example.com/app",
    );
    expect(stripNonRouteHash("https://example.com/app#section")).toBe(
      "https://example.com/app",
    );
  });
});
