import { afterEach, describe, expect, it, vi } from "vitest";
import { createMostRecentSuccessThrottle } from "../most-recent-success-throttle";
import type { MostRecentSuccessStore } from "../most-recent-success-throttle";

interface StoreCall {
  key: string;
  value: string;
  expiryMode: "EX";
  ttlSeconds: number;
}

function createFakeStore(handler?: (call: StoreCall) => Promise<void>) {
  const calls: Array<StoreCall> = [];
  const store: MostRecentSuccessStore = {
    async set(key, value, expiryMode, ttlSeconds) {
      const call: StoreCall = { key, value, expiryMode, ttlSeconds };
      calls.push(call);
      if (handler) {
        await handler(call);
      }
      return "OK";
    },
  };
  return { store, calls };
}

async function loadConfig(rawValue?: string) {
  vi.resetModules();
  if (rawValue === undefined) {
    vi.stubEnv("MOST_RECENT_SUCCESS_THROTTLE_MS", undefined);
  } else {
    vi.stubEnv("MOST_RECENT_SUCCESS_THROTTLE_MS", rawValue);
  }
  return await import("../../../config.js");
}

describe("createMostRecentSuccessThrottle", () => {
  it("writes on first completion and skips completions within the interval", async () => {
    let clock = Date.UTC(2026, 0, 1, 0, 0, 0);
    const { store, calls } = createFakeStore();
    const throttle = createMostRecentSuccessThrottle({
      intervalMs: 10_000,
      now: () => clock,
    });

    expect(await throttle.record("team-a", store)).toBe(true);
    expect(calls).toEqual([
      {
        key: "most-recent-success:team-a",
        value: "2026-01-01T00:00:00.000Z",
        expiryMode: "EX",
        ttlSeconds: 86_400,
      },
    ]);

    clock += 1;
    expect(await throttle.record("team-a", store)).toBe(false);

    clock += 9998;
    expect(await throttle.record("team-a", store)).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("writes again once the interval elapses", async () => {
    let clock = Date.UTC(2026, 0, 1, 0, 0, 0);
    const { store, calls } = createFakeStore();
    const throttle = createMostRecentSuccessThrottle({
      intervalMs: 10_000,
      now: () => clock,
    });

    expect(await throttle.record("team-a", store)).toBe(true);

    clock += 10_000;
    expect(await throttle.record("team-a", store)).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.value).toBe("2026-01-01T00:00:10.000Z");

    clock += 9999;
    expect(await throttle.record("team-a", store)).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it("throttles distinct teams independently", async () => {
    let clock = Date.UTC(2026, 0, 1, 0, 0, 0);
    const { store, calls } = createFakeStore();
    const throttle = createMostRecentSuccessThrottle({
      intervalMs: 10_000,
      now: () => clock,
    });

    expect(await throttle.record("team-a", store)).toBe(true);
    clock += 100;
    expect(await throttle.record("team-b", store)).toBe(true);
    clock += 100;
    expect(await throttle.record("team-a", store)).toBe(false);
    expect(await throttle.record("team-b", store)).toBe(false);
    expect(await throttle.record("team-c", store)).toBe(true);

    expect(calls.map(c => c.key)).toEqual([
      "most-recent-success:team-a",
      "most-recent-success:team-b",
      "most-recent-success:team-c",
    ]);
  });

  it("suppresses concurrent duplicate writes for the same team while in flight", async () => {
    let resolveWrite!: () => void;
    const writeGate = new Promise<void>(resolve => {
      resolveWrite = resolve;
    });
    const clock = Date.UTC(2026, 0, 1, 0, 0, 0);
    const { store, calls } = createFakeStore(() => writeGate);
    const throttle = createMostRecentSuccessThrottle({
      intervalMs: 10_000,
      now: () => clock,
    });

    const first = throttle.record("team-a", store);
    const second = throttle.record("team-a", store);
    const third = throttle.record("team-a", store);

    expect(calls).toHaveLength(1);
    resolveWrite();

    expect(await Promise.all([first, second, third])).toEqual([
      true,
      false,
      false,
    ]);
    expect(calls).toHaveLength(1);
    expect(await throttle.record("team-a", store)).toBe(false);
  });

  it("releases the throttle slot when a write fails so the next completion retries immediately", async () => {
    let clock = Date.UTC(2026, 0, 1, 0, 0, 0);
    let shouldFail = true;
    const { store, calls } = createFakeStore(async () => {
      if (shouldFail) {
        throw new Error("redis unavailable");
      }
    });
    const throttle = createMostRecentSuccessThrottle({
      intervalMs: 10_000,
      now: () => clock,
    });

    await expect(throttle.record("team-a", store)).rejects.toThrow(
      "redis unavailable",
    );

    shouldFail = false;
    clock += 1;
    expect(await throttle.record("team-a", store)).toBe(true);
    expect(calls).toHaveLength(2);

    clock += 10_000;
    shouldFail = true;
    await expect(throttle.record("team-a", store)).rejects.toThrow(
      "redis unavailable",
    );

    shouldFail = false;
    clock += 1;
    expect(await throttle.record("team-a", store)).toBe(true);
    expect(calls).toHaveLength(4);
  });

  it("bounds stored team entries to maxEntries by evicting the oldest entry", async () => {
    let clock = Date.UTC(2026, 0, 1, 0, 0, 0);
    const { store, calls } = createFakeStore();
    const throttle = createMostRecentSuccessThrottle({
      intervalMs: 10_000,
      maxEntries: 3,
      now: () => clock,
    });

    for (let i = 0; i < 6; i++) {
      clock += 10;
      expect(await throttle.record(`team-${i}`, store)).toBe(true);
    }

    expect(await throttle.record("team-3", store)).toBe(false);
    expect(await throttle.record("team-4", store)).toBe(false);
    expect(await throttle.record("team-5", store)).toBe(false);
    expect(await throttle.record("team-0", store)).toBe(true);
    expect(await throttle.record("team-3", store)).toBe(true);
    expect(calls).toHaveLength(8);

    const refreshThrottle = createMostRecentSuccessThrottle({
      intervalMs: 10_000,
      maxEntries: 2,
      now: () => clock,
    });
    expect(await refreshThrottle.record("team-a", store)).toBe(true);
    clock += 5000;
    expect(await refreshThrottle.record("team-b", store)).toBe(true);
    clock += 5000;
    expect(await refreshThrottle.record("team-a", store)).toBe(true);
    clock += 1;
    expect(await refreshThrottle.record("team-c", store)).toBe(true);
    expect(await refreshThrottle.record("team-a", store)).toBe(false);
    expect(await refreshThrottle.record("team-b", store)).toBe(true);
  });

  it("disables throttling when intervalMs is 0", async () => {
    const clock = Date.UTC(2026, 0, 1, 0, 0, 0);
    const { store, calls } = createFakeStore();
    const throttle = createMostRecentSuccessThrottle({
      intervalMs: 0,
      now: () => clock,
    });

    const results = await Promise.all([
      throttle.record("team-a", store),
      throttle.record("team-a", store),
      throttle.record("team-a", store),
    ]);

    expect(results).toEqual([true, true, true]);
    expect(calls).toHaveLength(3);
  });
});

describe("MOST_RECENT_SUCCESS_THROTTLE_MS config", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("defaults to 10000 when unset, empty, or whitespace", async () => {
    expect((await loadConfig()).config.MOST_RECENT_SUCCESS_THROTTLE_MS).toBe(
      10_000,
    );
    expect((await loadConfig("")).config.MOST_RECENT_SUCCESS_THROTTLE_MS).toBe(
      10_000,
    );
    expect(
      (await loadConfig("   ")).config.MOST_RECENT_SUCCESS_THROTTLE_MS,
    ).toBe(10_000);
  });

  it("accepts 0 and positive integers", async () => {
    expect((await loadConfig("0")).config.MOST_RECENT_SUCCESS_THROTTLE_MS).toBe(
      0,
    );
    expect(
      (await loadConfig("2500")).config.MOST_RECENT_SUCCESS_THROTTLE_MS,
    ).toBe(2500);
  });

  it("rejects negative and non-integer values", async () => {
    await expect(loadConfig("-1")).rejects.toThrow();
    await expect(loadConfig("1.5")).rejects.toThrow();
    await expect(loadConfig("not-a-number")).rejects.toThrow();
  });
});
