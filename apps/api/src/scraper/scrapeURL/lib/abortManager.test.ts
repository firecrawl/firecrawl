import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AbortManager } from "./abortManager";
import type { AbortInstance } from "./abortManager";

const NOW = new Date("2026-01-01T00:00:00.000Z");

function abortInstance(
  tier: AbortInstance["tier"],
  timesOutAt?: Date,
): AbortInstance {
  return {
    signal: new AbortController().signal,
    tier,
    timesOutAt,
    throwable: () => new Error(`${tier} aborted`),
  };
}

function at(offsetMs: number): Date {
  return new Date(NOW.getTime() + offsetMs);
}

describe("AbortManager timeouts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("scrapeTimeout", () => {
    it("returns undefined when no scrape timeout is registered", () => {
      expect(new AbortManager().scrapeTimeout()).toBeUndefined();
      expect(
        new AbortManager(
          abortInstance("engine", at(5000)),
          abortInstance("external", at(1000)),
          abortInstance("scrape"),
        ).scrapeTimeout(),
      ).toBeUndefined();
    });

    it("returns the nearest future scrape deadline", () => {
      const manager = new AbortManager(
        abortInstance("scrape", at(10_000)),
        abortInstance("scrape", at(2500)),
        abortInstance("engine", at(100)),
      );

      expect(manager.scrapeTimeout()).toBe(2500);
    });

    it("returns 0 when a scrape deadline is already in the past", () => {
      expect(
        new AbortManager(abortInstance("scrape", at(-5000))).scrapeTimeout(),
      ).toBe(0);

      expect(
        new AbortManager(
          abortInstance("scrape", at(-5000)),
          abortInstance("scrape", at(10_000)),
        ).scrapeTimeout(),
      ).toBe(0);
    });

    it("returns 0 when a scrape deadline is exactly now", () => {
      expect(
        new AbortManager(
          abortInstance("scrape", at(0)),
          abortInstance("scrape", at(4000)),
        ).scrapeTimeout(),
      ).toBe(0);
    });
  });

  describe("engineNearestTimeout", () => {
    it("returns undefined when no engine timeout is registered", () => {
      expect(new AbortManager().engineNearestTimeout()).toBeUndefined();
      expect(
        new AbortManager(
          abortInstance("scrape", at(5000)),
          abortInstance("external", at(1000)),
          abortInstance("engine"),
        ).engineNearestTimeout(),
      ).toBeUndefined();
    });

    it("returns the nearest future engine deadline", () => {
      const manager = new AbortManager(
        abortInstance("engine", at(9000)),
        abortInstance("engine", at(1500)),
        abortInstance("scrape", at(50)),
      );

      expect(manager.engineNearestTimeout()).toBe(1500);
    });

    it("returns 0 when an engine deadline is already in the past", () => {
      expect(
        new AbortManager(
          abortInstance("engine", at(-8000)),
        ).engineNearestTimeout(),
      ).toBe(0);

      expect(
        new AbortManager(
          abortInstance("engine", at(-8000)),
          abortInstance("engine", at(6000)),
        ).engineNearestTimeout(),
      ).toBe(0);
    });

    it("returns 0 when an engine deadline is exactly now", () => {
      expect(
        new AbortManager(
          abortInstance("engine", at(0)),
          abortInstance("engine", at(6000)),
        ).engineNearestTimeout(),
      ).toBe(0);
    });
  });

  it("ignores deadlines from the other tier", () => {
    const manager = new AbortManager(
      abortInstance("scrape", at(8000)),
      abortInstance("engine", at(3000)),
      abortInstance("external", at(100)),
    );

    expect(manager.scrapeTimeout()).toBe(8000);
    expect(manager.engineNearestTimeout()).toBe(3000);
  });
});
