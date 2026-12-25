import { describe, test, expect, vi, type Mock } from "vitest";
import { getCrawlStatus } from "../../../v2/methods/crawl";
import { getBatchScrapeStatus } from "../../../v2/methods/batch";
import { getMonitorCheck } from "../../../v2/methods/monitor";
import { followPages } from "../../../v2/utils/pagination";

describe("JS SDK v2 pagination", () => {
  function makeHttp(getImpl: (url: string) => any) {
    return { get: vi.fn(async (u: string) => getImpl(u)) } as any;
  }

  test("crawl: autoPaginate=false returns next", async () => {
    const first = { status: 200, data: { success: true, status: "completed", completed: 1, total: 2, next: "https://api/next", data: [{ markdown: "a" }] } };
    const http = makeHttp(() => first);
    const res = await getCrawlStatus(http, "job1", { autoPaginate: false });
    expect(res.data.length).toBe(1);
    expect(res.next).toBe("https://api/next");
  });

  test("crawl: default autoPaginate aggregates and nulls next", async () => {
    const first = { status: 200, data: { success: true, status: "completed", completed: 1, total: 3, next: "https://api/n1", data: [{ markdown: "a" }] } };
    const second = { status: 200, data: { success: true, next: "https://api/n2", data: [{ markdown: "b" }] } };
    const third = { status: 200, data: { success: true, next: null, data: [{ markdown: "c" }] } };
    const http = makeHttp((url) => {
      if (url.includes("/v2/crawl/")) return first;
      if (url.endsWith("n1")) return second;
      return third;
    });
    const res = await getCrawlStatus(http, "job1");
    expect(res.data.length).toBe(3);
    expect(res.next).toBeNull();
  });

  test("crawl: respects maxPages and maxResults", async () => {
    const first = { status: 200, data: { success: true, status: "completed", completed: 1, total: 10, next: "https://api/n1", data: [{ markdown: "a" }] } };
    const page = (n: number) => ({ status: 200, data: { success: true, next: n < 3 ? `https://api/n${n + 1}` : null, data: [{ markdown: `p${n}` }] } });
    const http = makeHttp((url) => {
      if (url.includes("/v2/crawl/")) return first;
      if (url.endsWith("n1")) return page(1);
      if (url.endsWith("n2")) return page(2);
      return page(3);
    });
    const res = await getCrawlStatus(http, "job1", { autoPaginate: true, maxPages: 2, maxResults: 2 });
    expect(res.data.length).toBe(2);
  });

  test("batch: default autoPaginate aggregates and nulls next", async () => {
    const first = { status: 200, data: { success: true, status: "completed", completed: 1, total: 3, next: "https://api/b1", data: [{ markdown: "a" }] } };
    const second = { status: 200, data: { success: true, next: "https://api/b2", data: [{ markdown: "b" }] } };
    const third = { status: 200, data: { success: true, next: null, data: [{ markdown: "c" }] } };
    const http = makeHttp((url) => {
      if (url.includes("/v2/batch/scrape/")) return first;
      if (url.endsWith("b1")) return second;
      return third;
    });
    const res = await getBatchScrapeStatus(http, "jobB");
    expect(res.data.length).toBe(3);
    expect(res.next).toBeNull();
  });

  test("batch: autoPaginate=false returns next", async () => {
    const first = { status: 200, data: { success: true, status: "completed", completed: 1, total: 2, next: "https://api/nextBatch", data: [{ markdown: "a" }] } };
    const http = makeHttp(() => first);
    const res = await getBatchScrapeStatus(http, "jobB", { autoPaginate: false });
    expect(res.data.length).toBe(1);
    expect(res.next).toBe("https://api/nextBatch");
  });

  test("monitor check: default autoPaginate aggregates pages and nulls next", async () => {
    const first = { status: 200, data: { success: true, next: "https://api/m1", data: { id: "check1", monitorId: "mon1", status: "completed", trigger: "manual", billingStatus: "confirmed", summary: {}, createdAt: "now", updatedAt: "now", pages: [{ url: "a", status: "changed" }], next: "https://api/m1" } } };
    const second = { status: 200, data: { success: true, next: null, data: { pages: [{ url: "b", status: "same" }], next: null } } };
    const http = makeHttp((url) => {
      if (url.includes("/v2/monitor/")) return first;
      return second;
    });
    const res = await getMonitorCheck(http, "mon1", "check1");
    expect(res.pages.length).toBe(2);
    expect(res.next).toBeNull();
  });

  test("monitor check: autoPaginate=false returns next", async () => {
    const first = { status: 200, data: { success: true, next: "https://api/m1", data: { id: "check1", monitorId: "mon1", status: "completed", trigger: "manual", billingStatus: "confirmed", summary: {}, createdAt: "now", updatedAt: "now", pages: [{ url: "a", status: "changed" }], next: "https://api/m1" } } };
    const http = makeHttp(() => first);
    const res = await getMonitorCheck(http, "mon1", "check1", { autoPaginate: false });
    expect(res.pages.length).toBe(1);
    expect(res.next).toBe("https://api/m1");
  });

  test("crawl: maxWaitTime stops pagination after first page", async () => {
    const first = { status: 200, data: { success: true, status: "completed", completed: 1, total: 5, next: "https://api/n1", data: [{ markdown: "a" }] } };
    const p1 = { status: 200, data: { success: true, next: "https://api/n2", data: [{ markdown: "b" }] } };
    const http: any = makeHttp((url: string) => {
      if (url.includes("/v2/crawl/")) return first;
      if (url.endsWith("n1")) return p1;
      return { status: 200, data: { success: true, next: null, data: [{ markdown: "c" }] } };
    });
    const nowSpy = vi.spyOn(Date, "now");
    try {
      nowSpy
        .mockImplementationOnce(() => 0)   // started
        .mockImplementationOnce(() => 0)   // first loop check
        .mockImplementationOnce(() => 3000); // second loop check > maxWaitTime
      const res = await getCrawlStatus(http, "jobC", { autoPaginate: true, maxWaitTime: 1 });
      expect(res.data.length).toBe(2); // initial + first page
      expect(res.next).toBe("https://api/n2");
      expect((http.get as Mock).mock.calls.length).toBe(2); // initial + n1 only
    } finally {
      nowSpy.mockRestore();
    }
  });

  test("crawl: stops when a running job's cursor does not advance", async () => {
    const next = "https://api/v2/crawl/jobR?skip=2";
    const first = { status: 200, data: { success: true, status: "scraping", completed: 2, total: 2, next, data: [{ markdown: "a" }, { markdown: "b" }] } };
    const stalled = { status: 200, data: { success: true, status: "scraping", next, data: [] } };
    const http = makeHttp((url) => (url === next ? stalled : first));
    const res = await getCrawlStatus(http, "jobR");
    expect(res.data.length).toBe(2);
    expect(res.next).toBe(next);
    expect((http.get as Mock).mock.calls.length).toBe(2);
  });

  test("batch: stops when a running job's cursor does not advance", async () => {
    const next = "https://api/v2/batch/scrape/jobR?skip=2";
    const first = { status: 200, data: { success: true, status: "scraping", completed: 2, total: 2, next, data: [{ markdown: "a" }, { markdown: "b" }] } };
    const stalled = { status: 200, data: { success: true, status: "scraping", next, data: [] } };
    const http = makeHttp((url) => (url === next ? stalled : first));
    const res = await getBatchScrapeStatus(http, "jobR");
    expect(res.data.length).toBe(2);
    expect(res.next).toBe(next);
    expect((http.get as Mock).mock.calls.length).toBe(2);
  });

  test("batch: maxWaitTime stops pagination after first page", async () => {
    const first = { status: 200, data: { success: true, status: "completed", completed: 1, total: 5, next: "https://api/b1", data: [{ markdown: "a" }] } };
    const p1 = { status: 200, data: { success: true, next: "https://api/b2", data: [{ markdown: "b" }] } };
    const http: any = makeHttp((url: string) => {
      if (url.includes("/v2/batch/scrape/")) return first;
      if (url.endsWith("b1")) return p1;
      return { status: 200, data: { success: true, next: null, data: [{ markdown: "c" }] } };
    });
    const nowSpy = vi.spyOn(Date, "now");
    try {
      nowSpy
        .mockImplementationOnce(() => 0)   // started
        .mockImplementationOnce(() => 0)   // first loop check
        .mockImplementationOnce(() => 3000); // second loop check > maxWaitTime
      const res = await getBatchScrapeStatus(http, "jobB", { autoPaginate: true, maxWaitTime: 1 });
      expect(res.data.length).toBe(2);
      expect(res.next).toBe("https://api/b2");
      expect((http.get as Mock).mock.calls.length).toBe(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  describe.each(["crawl", "batch", "monitor"] as const)("%s: partial auto-pagination", (kind) => {
    const firstUrl = "https://api/first";
    const unreadUrl = "https://api/unread";
    const item = (value: string) =>
      kind === "monitor" ? { url: value, status: "same" } : { markdown: value };
    const page = (value: string, next: string | null) => ({
      status: 200,
      data: {
        success: true,
        status: "completed",
        completed: 3,
        total: 3,
        next,
        data: kind === "monitor"
          ? { id: "check1", monitorId: "mon1", status: "completed", pages: [item(value)], next }
          : [item(value)],
      },
    });
    const check = async (http: any, pagination?: { maxPages?: number }) => {
      if (kind === "monitor") {
        const result = await getMonitorCheck(http, "mon1", "check1", pagination);
        return { status: result.status, next: result.next, items: result.pages };
      }
      const result = kind === "crawl"
        ? await getCrawlStatus(http, "job", pagination)
        : await getBatchScrapeStatus(http, "job", pagination);
      return { status: result.status, next: result.next, items: result.data };
    };

    test.each(["transport", "HTTP 503", "unsuccessful payload"] as const)(
      "retains the failed page cursor after %s",
      async (failure) => {
        const http = makeHttp((url) => {
          if (url === unreadUrl) {
            if (failure === "transport") throw new Error("socket hang up");
            if (failure === "HTTP 503") {
              throw Object.assign(new Error("Service unavailable"), {
                isAxiosError: true,
                response: { status: 503 },
              });
            }
            return { status: 200, data: { success: false } };
          }
          if (url === firstUrl) return page("b", unreadUrl);
          return page("a", firstUrl);
        });

        const result = await check(http);
        expect(result.status).toBe("completed");
        expect(result.items).toEqual([item("a"), item("b")]);
        expect(result.next).toBe(unreadUrl);
        expect(http.get.mock.calls.map(([url]: [string]) => url).slice(1)).toEqual([
          firstUrl,
          unreadUrl,
        ]);
      },
    );

    test("retains the next page cursor when maxPages stops aggregation", async () => {
      const http = makeHttp((url) => {
        if (url === unreadUrl) return page("c", null);
        if (url === firstUrl) return page("b", unreadUrl);
        return page("a", firstUrl);
      });

      const result = await check(http, { maxPages: 1 });
      expect(result.items).toEqual([item("a"), item("b")]);
      expect(result.next).toBe(unreadUrl);
      expect(http.get).toHaveBeenCalledTimes(2);
    });
  });

  test("followPages: a maxResults stop returns the cursor after the last page read", async () => {
    const http = makeHttp((url) =>
      url.endsWith("n1")
        ? { status: 200, data: { success: true, next: "https://api/n2", data: [{ markdown: "b" }] } }
        : { status: 200, data: { success: true, next: null, data: [{ markdown: "c" }] } },
    );
    const res = await followPages(http, "https://api/n1", [{ markdown: "a" }], { maxResults: 2 });
    expect(res.docs.length).toBe(2);
    expect(res.next).toBe("https://api/n2");
  });
});


