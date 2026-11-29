import { describe, expect, test, vi } from "vitest";
import { SdkError } from "../../../v2/types";
import { waitForBatchCompletion } from "../../../v2/methods/batch";
import { waitForCrawlCompletion } from "../../../v2/methods/crawl";
import { scrape } from "../../../v2/methods/scrape";
import {
  normalizeAxiosError,
  throwForBadResponse,
} from "../../../v2/utils/errorHandler";
import { rateLimitMetadata } from "../../../v2/utils/rateLimitMetadata";

describe("v2 utils: rateLimitMetadata & SdkError exposure", () => {
  test("parses numeric Retry-After and X-RateLimit-Reset headers case-insensitively", () => {
    const resp: any = {
      status: 429,
      headers: {
        "Retry-After": "42",
        "X-RateLimit-Reset": "1735689600",
      },
      data: { error: "Rate limit exceeded" },
    };

    let caught: unknown;
    try {
      throwForBadResponse(resp, "scrape");
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(SdkError);
    expect((caught as SdkError).status).toBe(429);
    expect((caught as SdkError).retryAfter).toBe(42);
    expect((caught as SdkError).rateLimitReset).toBe(1735689600);
  });

  test("parses HTTP-date Retry-After and clamps past dates to 0", () => {
    const nowMs = Date.UTC(2026, 10, 29, 12, 0, 0);
    const futureDate = new Date(nowMs + 90_000).toUTCString();
    const pastDate = new Date(nowMs - 10_000).toUTCString();

    expect(rateLimitMetadata({ "retry-after": futureDate }, {}, nowMs)).toEqual({
      retryAfter: 90,
    });
    expect(rateLimitMetadata({ "retry-after": pastDate }, {}, nowMs)).toEqual({
      retryAfter: 0,
    });
  });

  test("normalizes delta-seconds, epoch seconds, epoch ms, and ISO-date RateLimit-Reset to Unix epoch seconds", () => {
    const nowMs = Date.UTC(2026, 10, 29, 12, 0, 0);
    const nowSec = nowMs / 1000;

    const axiosLikeHeaders = {
      get: (name: string) =>
        name.toLowerCase() === "ratelimit-reset" ? "30" : undefined,
    };

    expect(rateLimitMetadata(axiosLikeHeaders, {}, nowMs)).toEqual({
      rateLimitReset: nowSec + 30,
    });

    expect(
      rateLimitMetadata(
        {
          "Retry-After": ["15"],
          "X-RateLimit-Reset": "2026-11-29T12:05:00Z",
        },
        {},
        nowMs,
      ),
    ).toEqual({
      retryAfter: 15,
      rateLimitReset: Date.parse("2026-11-29T12:05:00Z") / 1000,
    });

    expect(
      rateLimitMetadata({ "X-RateLimit-Reset": "1735689600000" }, {}, nowMs),
    ).toEqual({
      rateLimitReset: 1735689600,
    });
  });

  test("falls back to X-RateLimit-Reset when RateLimit-Reset is malformed", () => {
    const nowMs = Date.UTC(2026, 10, 29, 12, 0, 0);
    expect(
      rateLimitMetadata(
        {
          "RateLimit-Reset": "not-a-valid-reset",
          "X-RateLimit-Reset": "1735689600",
        },
        {},
        nowMs,
      ),
    ).toEqual({
      rateLimitReset: 1735689600,
    });
  });

  test("falls back to body.retry_after_seconds when Retry-After header is absent or malformed", () => {
    for (const headers of [{}, { "Retry-After": "not-a-number" }]) {
      const err: any = {
        isAxiosError: true,
        response: {
          status: 429,
          headers,
          data: { error: "Rate limit exceeded", retry_after_seconds: 18 },
        },
        message: "Request failed with status code 429",
      };

      let caught: unknown;
      try {
        normalizeAxiosError(err, "scrape");
      } catch (e) {
        caught = e;
      }

      expect(caught).toBeInstanceOf(SdkError);
      expect((caught as SdkError).retryAfter).toBe(18);
    }
  });

  test("ignores negative, non-finite, empty, and malformed header values without adding keys", () => {
    for (const bad of ["", "   ", "-5", "NaN", "Infinity", "1e309", "invalid-date"]) {
      expect(
        rateLimitMetadata({ "Retry-After": bad, "X-RateLimit-Reset": bad }, {}),
      ).toEqual({});
    }
  });

  test("exposes rate-limit headers end-to-end when scrape() rejects with an Axios 429 error", async () => {
    const axiosErr = Object.assign(new Error("Request failed with status code 429"), {
      isAxiosError: true,
      response: {
        status: 429,
        headers: {
          "retry-after": "25",
          "x-ratelimit-reset": "1735689600",
        },
        data: { success: false, error: "Too many requests" },
      },
    });
    const http = {
      getOrigin: () => "js-sdk@test",
      post: vi.fn<any>().mockRejectedValue(axiosErr),
    } as any;

    let caught: unknown;
    try {
      await scrape(http, "https://example.com");
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(SdkError);
    expect((caught as SdkError).status).toBe(429);
    expect((caught as SdkError).retryAfter).toBe(25);
    expect((caught as SdkError).rateLimitReset).toBe(1735689600);
  });

  test("preserves retryAfter and rateLimitReset when batch and crawl waiters attach jobId", async () => {
    const axiosErr = Object.assign(new Error("Request failed with status code 429"), {
      isAxiosError: true,
      response: {
        status: 429,
        headers: {
          "Retry-After": "12",
          "X-RateLimit-Reset": "1735689600",
        },
        data: { success: false, error: "Rate limit exceeded" },
      },
    });
    const http = {
      getOrigin: () => "js-sdk@test",
      get: vi.fn<any>().mockRejectedValue(axiosErr),
    } as any;

    for (const [expectedJobId, run] of [
      ["batch-123", () => waitForBatchCompletion(http, "batch-123", 1, 5)],
      ["crawl-456", () => waitForCrawlCompletion(http, "crawl-456", 1, 5)],
    ] as const) {
      let caught: unknown;
      try {
        await run();
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(SdkError);
      expect((caught as SdkError).status).toBe(429);
      expect((caught as SdkError).retryAfter).toBe(12);
      expect((caught as SdkError).rateLimitReset).toBe(1735689600);
      expect((caught as SdkError).jobId).toBe(expectedJobId);
    }
  });
});
