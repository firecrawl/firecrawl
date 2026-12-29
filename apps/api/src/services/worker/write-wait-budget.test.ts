import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WriteWaitBudget } from "./write-wait-budget";

function settleAfter<T>(ms: number, value: T): Promise<T> {
  return new Promise(resolve => {
    setTimeout(() => resolve(value), ms);
  });
}

describe("WriteWaitBudget", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "performance"],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shares one total across stalled writes", async () => {
    const budget = new WriteWaitBudget(2000);
    const startedAt = performance.now();

    const run = (async () => {
      const outcomes: Array<string> = [];
      for (const write of [
        settleAfter(60_000, "done"),
        settleAfter(60_000, "done"),
        settleAfter(60_000, "done"),
      ]) {
        outcomes.push(await budget.waitWithin(write, "late"));
      }
      return { outcomes, waitedMs: performance.now() - startedAt };
    })();

    await vi.advanceTimersByTimeAsync(2100);
    const { outcomes, waitedMs } = await run;
    expect(outcomes).toEqual(["late", "late", "late"]);
    expect(waitedMs).toBeGreaterThanOrEqual(2000);
    expect(waitedMs).toBeLessThan(2010);
    expect(budget.remainingMs).toBe(0);
  });

  it("charges only the time spent waiting", async () => {
    const budget = new WriteWaitBudget(2000);

    const first = budget.waitWithin(settleAfter(5, "done"), "late");
    await vi.advanceTimersByTimeAsync(5);
    expect(await first).toBe("done");

    await vi.advanceTimersByTimeAsync(10_000);
    expect(budget.remainingMs).toBe(1995);
  });

  it("waits in full for a write the caller needs, then leaves nothing for the rest", async () => {
    const budget = new WriteWaitBudget(2000);

    const required = budget.waitFully(settleAfter(3000, "done"));
    await vi.advanceTimersByTimeAsync(3000);
    expect(await required).toBe("done");
    expect(budget.remainingMs).toBe(0);

    const next = budget.waitWithin(settleAfter(60_000, "done"), "late");
    await vi.advanceTimersByTimeAsync(1);
    expect(await next).toBe("late");
  });

  it("passes a write's rejection through and still charges it", async () => {
    const budget = new WriteWaitBudget(2000);
    const failing = budget.waitWithin(
      settleAfter(100, null).then(() => {
        throw new Error("store down");
      }),
      "late",
    );
    const assertion = expect(failing).rejects.toThrow("store down");
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
    expect(budget.remainingMs).toBe(1900);
  });
});
