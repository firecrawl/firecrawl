import { describe, expect, test, vi } from "vitest";
import { SdkError } from "../../../v2/types";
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

  test("supports RateLimit-Reset, AxiosHeaders .get(), and array header values", () => {
    const axiosLikeHeaders = {
      get: (name: string) =>
        name.toLowerCase() === "ratelimit-reset" ? "30" : undefined,
    };

    expect(rateLimitMetadata(axiosLikeHeaders, {})).toEqual({
      rateLimitReset: 30,
    });

    expect(
      rateLimitMetadata({ "Retry-After": ["15"], "X-RateLimit-Reset": "2026-11-29T12:05:00Z" }, {}),
    ).toEqual({
      retryAfter: 15,
      rateLimitReset: Math.floor(Date.parse("2026-11-29T12:05:00Z") / 1000),
    });
  });

  test("falls back to body.retry_after_seconds when Retry-After header is absent or malformed", () => {
    const err: any = {
      isAxiosError: true,
      response: {
        status: 429,
        headers: { "Retry-After": "not-a-number" },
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
  });

  test("ignores negative, non-finite, empty, and malformed header values without adding keys", () => {
    for (const bad of ["", "   ", "-5", "NaN", "Infinity", "1e309", "invalid-date"]) {
      expect(
        rateLimitMetadata({ "Retry-After": bad, "X-RateLimit-Reset": bad }, {}),
      ).toEqual({});
    }
  });

  test("exposes rate-limit headers end-to-end when scrape() fails with 429", async () => {
    const http = {
      getOrigin: () => "js-sdk@test",
      post: vi.fn<any>().mockResolvedValue({
        status: 429,
        headers: {
          "retry-after": "25",
          "ratelimit-reset": "25",
        },
        data: { success: false, error: "Too many requests" },
      }),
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
    expect((caught as SdkError).rateLimitReset).toBe(25);
  });
});
