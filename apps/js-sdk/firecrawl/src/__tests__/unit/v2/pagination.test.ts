import { describe, test, expect, vi, type Mock } from "vitest";
import { getCrawlStatus, waitForCrawlCompletion } from "../../../v2/methods/crawl";
import { getBatchScrapeStatus, waitForBatchCompletion } from "../../../v2/methods/batch";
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
    const res = await getCrawlStatus(http, "jobR", { autoPaginate: true });
    expect(res.data.length).toBe(2);
    expect((http.get as Mock).mock.calls.length).toBe(2);
  });

  test("batch: stops when a running job's cursor does not advance", async () => {
    const next = "https://api/v2/batch/scrape/jobR?skip=2";
    const first = { status: 200, data: { success: true, status: "scraping", completed: 2, total: 2, next, data: [{ markdown: "a" }, { markdown: "b" }] } };
    const stalled = { status: 200, data: { success: true, status: "scraping", next, data: [] } };
    const http = makeHttp((url) => (url === next ? stalled : first));
    const res = await getBatchScrapeStatus(http, "jobR", { autoPaginate: true });
    expect(res.data.length).toBe(2);
    expect((http.get as Mock).mock.calls.length).toBe(2);
  });

  test("crawl: does not auto-paginate by default while job is scraping", async () => {
    const next = "https://api/v2/crawl/jobRun?skip=1";
    const first = { status: 200, data: { success: true, status: "scraping", completed: 1, total: 5, next, data: [{ markdown: "a" }] } };
    const second = { status: 200, data: { success: true, status: "scraping", next: "https://api/v2/crawl/jobRun?skip=2", data: [{ markdown: "b" }] } };
    const http = makeHttp((url) => (url === next ? second : first));
    const res = await getCrawlStatus(http, "jobRun");
    expect(res.status).toBe("scraping");
    expect(res.data.length).toBe(1);
    expect(res.next).toBe(next);
    expect((http.get as Mock).mock.calls.length).toBe(1);
  });

  test("crawl: auto-paginates while scraping when autoPaginate=true", async () => {
    const next = "https://api/v2/crawl/jobRun?skip=1";
    const first = { status: 200, data: { success: true, status: "scraping", completed: 1, total: 2, next, data: [{ markdown: "a" }] } };
    const second = { status: 200, data: { success: true, status: "scraping", next: null, data: [{ markdown: "b" }] } };
    const http = makeHttp((url) => (url === next ? second : first));
    const res = await getCrawlStatus(http, "jobRun", { autoPaginate: true });
    expect(res.data.length).toBe(2);
    expect(res.next).toBeNull();
    expect((http.get as Mock).mock.calls.length).toBe(2);
  });

  test("batch: does not auto-paginate by default while job is scraping", async () => {
    const next = "https://api/v2/batch/scrape/jobRun?skip=1";
    const first = { status: 200, data: { success: true, status: "scraping", completed: 1, total: 5, next, data: [{ markdown: "a" }] } };
    const second = { status: 200, data: { success: true, status: "scraping", next: "https://api/v2/batch/scrape/jobRun?skip=2", data: [{ markdown: "b" }] } };
    const http = makeHttp((url) => (url === next ? second : first));
    const res = await getBatchScrapeStatus(http, "jobRun");
    expect(res.status).toBe("scraping");
    expect(res.data.length).toBe(1);
    expect(res.next).toBe(next);
    expect((http.get as Mock).mock.calls.length).toBe(1);
  });

  test("batch: auto-paginates while scraping when autoPaginate=true", async () => {
    const next = "https://api/v2/batch/scrape/jobRun?skip=1";
    const first = { status: 200, data: { success: true, status: "scraping", completed: 1, total: 2, next, data: [{ markdown: "a" }] } };
    const second = { status: 200, data: { success: true, status: "scraping", next: null, data: [{ markdown: "b" }] } };
    const http = makeHttp((url) => (url === next ? second : first));
    const res = await getBatchScrapeStatus(http, "jobRun", { autoPaginate: true });
    expect(res.data.length).toBe(2);
    expect(res.next).toBeNull();
    expect((http.get as Mock).mock.calls.length).toBe(2);
  });

  test("waitForCrawlCompletion: skips pagination while scraping and auto-paginates when completed", async () => {
    let polls = 0;
    const http = makeHttp((url) => {
      if (url === "/v2/crawl/jobW") {
        polls += 1;
        if (polls === 1) {
          return { status: 200, data: { success: true, status: "scraping", completed: 1, total: 2, next: "https://api/v2/crawl/jobW?skip=1", data: [{ markdown: "a" }] } };
        }
        return { status: 200, data: { success: true, status: "completed", completed: 2, total: 2, next: "https://api/v2/crawl/jobW?skip=1", data: [{ markdown: "a" }] } };
      }
      return { status: 200, data: { success: true, next: null, data: [{ markdown: "b" }] } };
    });
    const res = await waitForCrawlCompletion(http, "jobW", 1);
    expect(res.status).toBe("completed");
    expect(res.data.length).toBe(2);
    expect(res.next).toBeNull();
    expect((http.get as Mock).mock.calls.length).toBe(3); // 1 scraping poll + 1 completed poll + 1 next page
  });

  test("waitForBatchCompletion: skips pagination while scraping and auto-paginates when completed", async () => {
    let polls = 0;
    const http = makeHttp((url) => {
      if (url === "/v2/batch/scrape/jobWB") {
        polls += 1;
        if (polls === 1) {
          return { status: 200, data: { success: true, status: "scraping", completed: 1, total: 2, next: "https://api/v2/batch/scrape/jobWB?skip=1", data: [{ markdown: "a" }] } };
        }
        return { status: 200, data: { success: true, status: "completed", completed: 2, total: 2, next: "https://api/v2/batch/scrape/jobWB?skip=1", data: [{ markdown: "a" }] } };
      }
      return { status: 200, data: { success: true, next: null, data: [{ markdown: "b" }] } };
    });
    const res = await waitForBatchCompletion(http, "jobWB", 1);
    expect(res.status).toBe("completed");
    expect(res.data.length).toBe(2);
    expect(res.next).toBeNull();
    expect((http.get as Mock).mock.calls.length).toBe(3); // 1 scraping poll + 1 completed poll + 1 next page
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
      expect((http.get as Mock).mock.calls.length).toBe(2);
    } finally {
      nowSpy.mockRestore();
    }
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


