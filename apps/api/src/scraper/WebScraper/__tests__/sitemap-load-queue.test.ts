import { setTimeout } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../scrapeURL", () => ({ scrapeURL: vi.fn() }));

import { scrapeURL } from "../../scrapeURL";
import { getLinksFromSitemap } from "../sitemap";
import { SitemapLoadQueue } from "../sitemap-load-queue";
import { logger } from "../../../lib/logger";

const LIMIT = 5;

function track(queue: SitemapLoadQueue, count: number) {
  const started: Array<(() => void) | null> = [];
  for (let i = 0; i < count; i++) {
    void queue.acquire().then(release => started.push(release));
  }
  return started;
}

const names = (prefix: string) =>
  Array.from({ length: 7 }, (_, i) => `${prefix}-${i}`);

describe("SitemapLoadQueue", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("starts the next load when one ends, and ends each load once", async () => {
    const started = track(new SitemapLoadQueue(() => false), LIMIT + 3);
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toHaveLength(LIMIT);

    started[0]?.();
    started[0]?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toHaveLength(LIMIT + 1);
  });

  it("starts one more load per interval while nothing ends", async () => {
    const started = track(new SitemapLoadQueue(() => false), LIMIT + 3);
    await vi.advanceTimersByTimeAsync(250);
    expect(started).toHaveLength(LIMIT + 1);
    await vi.advanceTimersByTimeAsync(500);
    expect(started).toHaveLength(LIMIT + 3);
  });

  it("starts no extra load while the main thread is busy", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    const started = track(new SitemapLoadQueue(() => false), LIMIT + 1);
    now.mockReturnValue(1000);
    await vi.advanceTimersByTimeAsync(250);
    expect(started).toHaveLength(LIMIT);

    now.mockReturnValue(1250);
    await vi.advanceTimersByTimeAsync(250);
    expect(started).toHaveLength(LIMIT + 1);
  });

  it("skips waiting loads once they are not needed", async () => {
    let done = false;
    const started = track(new SitemapLoadQueue(() => done), LIMIT + 3);
    await vi.advanceTimersByTimeAsync(0);
    done = true;
    started[0]?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(started.slice(LIMIT)).toEqual([null, null, null]);
  });

  it("skips a load whose request was aborted", async () => {
    const queue = new SitemapLoadQueue(() => false);
    expect(await queue.acquire(AbortSignal.abort())).toBeNull();
  });
});

describe("getLinksFromSitemap with a load queue", () => {
  it("reads every child of nested sitemap indexes, a few at a time", async () => {
    const origin = "https://example.com";
    const index = (children: Array<string>) =>
      `<sitemapindex>${children.map(name => `<sitemap><loc>${origin}/${name}.xml</loc></sitemap>`).join("")}</sitemapindex>`;
    const documents = new Map([
      ["root", index(["a", "b"])],
      ["a", index(names("a"))],
      ["b", index(names("b"))],
    ]);

    let active = 0;
    let mostActive = 0;
    vi.mocked(scrapeURL).mockImplementation(async (_id, url) => {
      active++;
      mostActive = Math.max(mostActive, active);
      await setTimeout(5);
      active--;
      const name = new URL(url).pathname.slice(1, -".xml".length);
      return {
        success: true,
        document: {
          rawHtml:
            documents.get(name) ??
            `<urlset><url><loc>${origin}/page/${name}</loc></url></urlset>`,
          metadata: { statusCode: 200, proxyUsed: "basic" },
        },
      };
    });

    const urls: Array<string> = [];
    const count = await getLinksFromSitemap(
      {
        sitemapUrl: `${origin}/root.xml`,
        urlsHandler: found => {
          urls.push(...found);
        },
        zeroDataRetention: false,
        loadQueue: new SitemapLoadQueue(() => false),
      },
      logger,
      "crawl-1",
      new Set(),
    );

    const expected = [...names("a"), ...names("b")].map(
      name => `${origin}/page/${name}`,
    );
    expect(count).toBe(expected.length);
    expect(urls.sort()).toEqual(expected.sort());
    expect(mostActive).toBeLessThanOrEqual(LIMIT);
  });
});
