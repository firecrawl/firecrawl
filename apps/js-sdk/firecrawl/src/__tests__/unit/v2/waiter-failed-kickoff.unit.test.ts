import { describe, test, expect, vi } from "vitest";
import { waitForBatchCompletion } from "../../../v2/methods/batch";
import { waitForCrawlCompletion } from "../../../v2/methods/crawl";
import { isRetryableError } from "../../../v2/utils/errorHandler";
import { SdkError } from "../../../v2/types";

// The status the API answers, with HTTP 200, for a crawl or batch scrape
// that failed during kickoff (for example when the team's queue is full).
const failedKickoff = {
  status: 200,
  data: {
    success: false,
    error: "Your team's concurrency queue is full.",
    status: "failed",
    completed: 0,
    total: 0,
    creditsUsed: 0,
    expiresAt: "2027-01-01T00:00:00.000Z",
    data: [],
  },
};

describe("v2 waiters stop on a job that failed during kickoff", () => {
  test("crawl: rejects with the API's error after one status request", async () => {
    const get = vi.fn(async () => failedKickoff);
    await expect(waitForCrawlCompletion({ get } as any, "job", 0, 2)).rejects.toMatchObject({
      name: "FirecrawlSdkError",
      message: "Your team's concurrency queue is full.",
      status: 200,
      jobId: "job",
    });
    expect(get).toHaveBeenCalledTimes(1);
  });

  test("batch: rejects with the API's error after one status request", async () => {
    const get = vi.fn(async () => failedKickoff);
    await expect(waitForBatchCompletion({ get } as any, "job", 0, 2)).rejects.toMatchObject({
      name: "FirecrawlSdkError",
      message: "Your team's concurrency queue is full.",
      status: 200,
      jobId: "job",
    });
    expect(get).toHaveBeenCalledTimes(1);
  });

  test("isRetryableError: a 2xx answer is final, a 5xx is still retried", () => {
    expect(isRetryableError(new SdkError("failed", 200))).toBe(false);
    expect(isRetryableError(new SdkError("bad gateway", 502))).toBe(true);
  });
});
