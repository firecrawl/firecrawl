import { describe, expect, vi, test } from "vitest";
import {
  processingContinuesDelayMs,
  scrape,
} from "../../../v2/methods/scrape";

const DOC = { markdown: "# big doc" };

function processingContinues408(retryAfterSeconds = 10) {
  return {
    isAxiosError: true,
    response: {
      status: 408,
      headers: { "retry-after": String(retryAfterSeconds) },
      data: {
        success: false,
        code: "SCRAPE_TIMEOUT",
        error: "Request timed out, but this 700-page PDF is still being processed on our side.",
        details: {
          state: "processing_continues",
          documentPages: 700,
          jobStatus: "running",
          estimatedRemainingSeconds: retryAfterSeconds,
          retryAfterSeconds,
        },
      },
    },
  };
}

function headerOnly408(retryAfter: string) {
  const err = processingContinues408(0);
  delete (err.response.data.details as { retryAfterSeconds?: number }).retryAfterSeconds;
  err.response.headers["retry-after"] = retryAfter;
  return err;
}

describe("v2.scrape auto-resume", () => {
  test("resumes after processing_continues and returns the finished document", async () => {
    const post = vi
      .fn()
      .mockRejectedValueOnce(processingContinues408(10))
      .mockResolvedValueOnce({ status: 200, data: { success: true, data: DOC } });
    const sleeps: number[] = [];
    const sleepImpl = async (ms: number) => {
      sleeps.push(ms);
    };

    const doc = await scrape({ post } as any, "https://example.com/big.pdf", undefined, {
      sleepImpl,
    });

    expect(doc).toEqual(DOC);
    expect(post).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([10_000]);
  });

  test("autoResume: false surfaces the timeout immediately and never sleeps", async () => {
    const post = vi.fn().mockRejectedValueOnce(processingContinues408());
    const sleepImpl = vi.fn();

    await expect(
      scrape({ post } as any, "https://example.com/big.pdf", { autoResume: false }, {
        sleepImpl: sleepImpl as any,
      }),
    ).rejects.toBeDefined();
    expect(post).toHaveBeenCalledTimes(1);
    expect(sleepImpl).not.toHaveBeenCalled();
  });

  test("autoResume never enters the wire payload", async () => {
    const post = vi
      .fn()
      .mockResolvedValueOnce({ status: 200, data: { success: true, data: DOC } });
    await scrape({ post } as any, "https://example.com/x", { autoResume: true });
    const payload = post.mock.calls[0][1];
    expect(payload).toEqual({ url: "https://example.com/x" });
  });

  test("gives up after the attempt bound and surfaces the error", async () => {
    const post = vi.fn().mockRejectedValue(processingContinues408(10));
    const sleepImpl = vi.fn().mockResolvedValue(undefined);

    await expect(
      scrape({ post } as any, "https://example.com/big.pdf", undefined, {
        sleepImpl: sleepImpl as any,
      }),
    ).rejects.toBeDefined();
    // 1 initial + 5 resumes.
    expect(post).toHaveBeenCalledTimes(6);
    expect(sleepImpl).toHaveBeenCalledTimes(5);
  });

  test("plain timeouts without the processing signal do not resume", async () => {
    const post = vi.fn().mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        status: 408,
        headers: {},
        data: { success: false, code: "SCRAPE_TIMEOUT", error: "Request timed out" },
      },
    });
    const sleepImpl = vi.fn();

    await expect(
      scrape({ post } as any, "https://example.com/slow", undefined, {
        sleepImpl: sleepImpl as any,
      }),
    ).rejects.toBeDefined();
    expect(post).toHaveBeenCalledTimes(1);
    expect(sleepImpl).not.toHaveBeenCalled();
  });

  test("request timeout: opt-out keeps legacy behavior, resume adds the cushion", async () => {
    const ok = { status: 200, data: { success: true, data: DOC } };
    // Opt-out, no explicit timeout → no per-request override at all.
    const post1 = vi.fn().mockResolvedValueOnce(ok);
    await scrape({ post: post1 } as any, "https://example.com/x", { autoResume: false });
    expect(post1.mock.calls[0][2]).toEqual({});
    // Opt-out with explicit timeout → the pre-existing +5s.
    const post2 = vi.fn().mockResolvedValueOnce(ok);
    await scrape({ post: post2 } as any, "https://example.com/x", {
      autoResume: false,
      timeout: 10_000,
    });
    expect(post2.mock.calls[0][2]).toEqual({ timeoutMs: 15_000 });
    // Resume enabled → cushion over the server wall, respecting a larger
    // configured client default as the floor.
    const post3 = vi.fn().mockResolvedValueOnce(ok);
    await scrape(
      { post: post3, getTimeoutMs: () => 600_000 } as any,
      "https://example.com/x",
    );
    expect(post3.mock.calls[0][2]).toEqual({ timeoutMs: 630_000 });
    // Resume enabled, no client getter → server wall default + cushion.
    const post4 = vi.fn().mockResolvedValueOnce(ok);
    await scrape({ post: post4 } as any, "https://example.com/x", { timeout: 900_000 });
    expect(post4.mock.calls[0][2]).toEqual({ timeoutMs: 930_000 });
  });

  test("processingContinuesDelayMs clamps and falls back sensibly", () => {
    expect(processingContinuesDelayMs(processingContinues408(1))).toBe(5_000);
    expect(processingContinuesDelayMs(processingContinues408(3_600))).toBe(600_000);
    // No payload field → Retry-After header.
    const headerOnly = processingContinues408(0);
    delete (headerOnly.response.data.details as any).retryAfterSeconds;
    headerOnly.response.headers["retry-after"] = "90";
    expect(processingContinuesDelayMs(headerOnly)).toBe(90_000);
    expect(processingContinuesDelayMs(new Error("net"))).toBeUndefined();
    expect(processingContinuesDelayMs(undefined)).toBeUndefined();
  });

  test("future HTTP-date retry-after is respected instead of the 60s default", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-21T07:28:00.000Z"));
    try {
      // Wed, 21 Oct 2026 07:30:00 GMT is 120s after the frozen clock.
      const delay = processingContinuesDelayMs(
        headerOnly408("Wed, 21 Oct 2026 07:30:00 GMT"),
      );
      expect(delay).toBe(120_000);
      expect(delay).not.toBe(60_000);
    } finally {
      vi.useRealTimers();
    }
  });

  test("past HTTP-date retry-after is clamped to the minimum delay", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-21T07:28:00.000Z"));
    try {
      const delay = processingContinuesDelayMs(
        headerOnly408("Wed, 21 Oct 2026 07:27:00 GMT"),
      );
      expect(delay).toBe(5_000);
    } finally {
      vi.useRealTimers();
    }
  });

  test("empty, whitespace, or malformed retry-after falls back to 60s", () => {
    for (const raw of ["", "   ", "\t\n", "not-a-date", "Wed, 99 Foo 2026 00:00:00 GMT"]) {
      expect(processingContinuesDelayMs(headerOnly408(raw))).toBe(60_000);
    }
  });
});
