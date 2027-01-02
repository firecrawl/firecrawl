import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/logger", () => ({
  logger: { warn: vi.fn() },
}));

import { logger } from "../../lib/logger";
import { createQueueHealthProbe } from "./nuq-health";

const MINUTE = 60_000;

beforeEach(() => {
  vi.mocked(logger.warn).mockClear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function deferred() {
  let resolve!: (ok: boolean) => void;
  const promise = new Promise<boolean>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

async function runProbe(probe: () => Promise<boolean>): Promise<boolean> {
  const result = probe();
  await vi.advanceTimersByTimeAsync(1000);
  return result;
}

describe("createQueueHealthProbe", () => {
  it("stays healthy through a stall and sends one query for it", async () => {
    const stall = deferred();
    const check = vi.fn(() => stall.promise);
    const probe = createQueueHealthProbe("nuq-test", check);

    for (let i = 0; i < 4; i++) {
      expect(await runProbe(probe)).toBe(true);
      await vi.advanceTimersByTimeAsync(MINUTE - 1000);
    }
    expect(check).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      "NuQ worker health check is slow",
      expect.objectContaining({ module: "nuq-test" }),
    );

    stall.resolve(true);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(await runProbe(probe)).toBe(true);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("reports unhealthy after five minutes without an answer", async () => {
    const probe = createQueueHealthProbe(
      "nuq-test",
      () => new Promise<boolean>(() => {}),
    );

    expect(await runProbe(probe)).toBe(true);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(await runProbe(probe)).toBe(false);
  });

  it("reports unhealthy after five minutes of errors, then recovers", async () => {
    const error = new Error("connection refused");
    const check = vi.fn<() => Promise<boolean>>();
    check.mockRejectedValue(error);
    const probe = createQueueHealthProbe("nuq-test", check);

    expect(await runProbe(probe)).toBe(true);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(await runProbe(probe)).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith("NuQ worker health check failed", {
      module: "nuq-test",
      error,
    });

    check.mockResolvedValue(true);
    expect(await runProbe(probe)).toBe(true);
  });
});
