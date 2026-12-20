import { describe, test, expect, vi, afterEach } from "vitest";
import { batchScrape, waitForBatchCompletion } from "../../../v2/methods/batch";
import { crawl, waitForCrawlCompletion } from "../../../v2/methods/crawl";
import { JobTimeoutError } from "../../../v2/types";

const running = (kind: string) => ({
  status: 200,
  data: { success: true, status: "scraping", completed: 1, total: 2, next: `https://api/v2/${kind}/job?skip=1`, data: [{ markdown: "a" }] },
});
const done = (kind: string) => ({
  status: 200,
  data: { success: true, status: "completed", completed: 2, total: 2, next: `https://api/v2/${kind}/job?skip=1`, data: [{ markdown: "a" }] },
});
const lastPage = { status: 200, data: { success: true, status: "completed", next: null, data: [{ markdown: "b" }] } };

function makeHttp(kind: string) {
  let polls = 0;
  const get = vi.fn(async (url: string) => {
    if (url.includes("skip=")) return lastPage;
    polls += 1;
    return polls === 1 ? running(kind) : done(kind);
  });
  return { http: { get } as any, get };
}

describe("v2 waiters page through results once the job ends", () => {
  test("batch: running polls skip pagination, the final snapshot carries every page", async () => {
    const { http, get } = makeHttp("batch/scrape");
    const job = await waitForBatchCompletion(http, "job", 0, 30);
    expect(job.status).toBe("completed");
    expect(job.data.map((d) => d.markdown)).toEqual(["a", "b"]);
    expect(job.next).toBeNull();
    expect(get.mock.calls.map(([u]) => u)).toEqual([
      "/v2/batch/scrape/job",
      "/v2/batch/scrape/job",
      "https://api/v2/batch/scrape/job?skip=1",
    ]);
  });

  test("crawl: running polls skip pagination, the final snapshot carries every page", async () => {
    const { http, get } = makeHttp("crawl");
    const job = await waitForCrawlCompletion(http, "job", 0, 30);
    expect(job.status).toBe("completed");
    expect(job.data.map((d) => d.markdown)).toEqual(["a", "b"]);
    expect(job.next).toBeNull();
    expect(get.mock.calls.map(([u]) => u)).toEqual([
      "/v2/crawl/job",
      "/v2/crawl/job",
      "https://api/v2/crawl/job?skip=1",
    ]);
  });

  test("batch: a page that fails leaves next at the unread cursor", async () => {
    const get = vi.fn(async (url: string) => {
      if (url.includes("skip=")) throw new Error("socket hang up");
      return done("batch/scrape");
    });
    const job = await waitForBatchCompletion({ get } as any, "job", 0, 30);
    expect(job.data.map((d) => d.markdown)).toEqual(["a"]);
    expect(job.next).toBe("https://api/v2/batch/scrape/job?skip=1");
  });

  test("crawl: aborting during the final pagination rejects and requests no further pages", async () => {
    const controller = new AbortController();
    let releasePage!: (v: unknown) => void;
    const get = vi.fn((url: string) => {
      if (url.endsWith("skip=1")) {
        controller.abort();
        return new Promise((resolve) => { releasePage = resolve; });
      }
      return Promise.resolve(done("crawl"));
    });
    await expect(waitForCrawlCompletion({ get } as any, "job", 0, 30, controller.signal)).rejects.toThrow("aborted");
    releasePage({ status: 200, data: { success: true, next: "https://api/v2/crawl/job?skip=2", data: [{ markdown: "b" }] } });
    await new Promise((r) => setTimeout(r, 10));
    expect(get.mock.calls.map(([u]) => u)).toEqual(["/v2/crawl/job", "https://api/v2/crawl/job?skip=1"]);
  });

  test("batchScrape and crawl reject a wait limit they do not read before starting a job", async () => {
    const post = vi.fn();
    const http = { post, prepareHeaders: () => ({}) } as any;
    await expect(batchScrape(http, ["https://a.dev"], { pollTimeout: 60 } as any)).rejects.toThrow(
      "batchScrape: pollTimeout is not an option; set timeout, in seconds, to limit the wait",
    );
    await expect(crawl(http, { url: "https://a.dev", waitTimeout: 60 } as any)).rejects.toThrow(
      "crawl: waitTimeout is not an option; set timeout, in seconds, to limit the wait",
    );
    expect(post).not.toHaveBeenCalled();
  });
});

describe.each([
  { kind: "batch/scrape", wait: waitForBatchCompletion },
  { kind: "crawl", wait: waitForCrawlCompletion },
])("$kind waiter", ({ kind, wait }) => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("stops at the deadline without another poll", async () => {
    vi.useFakeTimers();
    const get = vi.fn(async () => running(kind));
    const onError = vi.fn();
    const job = wait({ get } as any, "job", 30, 2).catch(onError);

    await vi.advanceTimersByTimeAsync(1999);
    expect(onError).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onError).toHaveBeenCalledWith(expect.any(JobTimeoutError));
    expect(get).toHaveBeenCalledTimes(1);
    await job;
  });

  test("keeps the poll interval when the timeout is NaN", async () => {
    vi.useFakeTimers();
    const { http, get } = makeHttp(kind);
    const job = wait(http, "job", 2, NaN);

    await vi.advanceTimersByTimeAsync(1999);
    expect(get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await job).status).toBe("completed");
  });
});
