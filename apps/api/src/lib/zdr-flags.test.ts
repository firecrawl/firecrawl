import { describe, expect, it } from "vitest";
import { isZdrForced, zdrUmbrella } from "./zdr-flags";

describe("zdrUmbrella", () => {
  it("is off when the setting is absent or null", () => {
    expect(zdrUmbrella(undefined)).toBeNull();
    expect(zdrUmbrella(null)).toBeNull();
    expect(zdrUmbrella({})).toBeNull();
    expect(zdrUmbrella({ zdr: null })).toBeNull();
    expect(zdrUmbrella("forced")).toBeNull();
  });

  it("reads forced and allowed", () => {
    expect(zdrUmbrella({ zdr: "forced" })).toBe("forced");
    expect(zdrUmbrella({ zdr: "allowed" })).toBe("allowed");
  });

  it("reads a malformed marker as forced even without a value", () => {
    expect(zdrUmbrella({ zdrMalformed: true })).toBe("forced");
    expect(zdrUmbrella({ zdr: null, zdrMalformed: true })).toBe("forced");
    expect(zdrUmbrella({ zdr: "allowed", zdrMalformed: true })).toBe("forced");
    expect(zdrUmbrella({ zdrMalformed: false })).toBeNull();
  });

  it("reads any other value as forced", () => {
    for (const zdr of [true, false, "on", "Forced", 1, 0, {}, []]) {
      expect(zdrUmbrella({ zdr })).toBe("forced");
    }
  });
});

describe("isZdrForced", () => {
  it("matches today's checks when the setting is absent", () => {
    expect(isZdrForced(undefined, "scrape")).toBe(false);
    expect(isZdrForced({}, "scrape")).toBe(false);
    expect(isZdrForced({ forceZDR: true }, "scrape")).toBe(true);
    expect(isZdrForced({ forceZDR: true }, "browser")).toBe(true);
    expect(isZdrForced({ scrapeZDR: "forced" }, "scrape")).toBe(true);
    expect(isZdrForced({ scrapeZDR: "allowed" }, "scrape")).toBe(false);
    expect(isZdrForced({ scrapeZDR: "forced" }, "search")).toBe(false);
  });

  it("forces every surface, including unknown ones, under a forced setting", () => {
    for (const surface of ["scrape", "search", "alexandria", "browser"]) {
      expect(isZdrForced({ zdr: "forced" }, surface)).toBe(true);
      expect(isZdrForced({ zdr: "on" }, surface)).toBe(true);
      expect(isZdrForced({ zdr: "allowed" }, surface)).toBe(false);
    }
  });

  it("lets a present per-surface key decide over the setting", () => {
    expect(isZdrForced({ zdr: "forced", scrapeZDR: "allowed" }, "scrape")).toBe(
      false,
    );
    expect(isZdrForced({ zdr: "forced", scrapeZDR: "allowed" }, "search")).toBe(
      true,
    );
    expect(isZdrForced({ zdr: "allowed", scrapeZDR: "forced" }, "scrape")).toBe(
      true,
    );
    expect(
      isZdrForced({ zdr: "forced", browserZDR: "allowed" }, "browser"),
    ).toBe(false);
    expect(isZdrForced({ zdr: "forced", scrapeZDR: null }, "scrape")).toBe(
      true,
    );
  });

  it("treats every forced search mode as forced", () => {
    for (const searchZDR of ["forced", "forced-zdr", "forced-anon"]) {
      expect(isZdrForced({ searchZDR }, "search")).toBe(true);
    }
    expect(isZdrForced({ zdr: "forced", searchZDR: "allowed" }, "search")).toBe(
      false,
    );
  });

  it("keeps forceZDR stronger than a loosening per-surface key", () => {
    expect(
      isZdrForced(
        { forceZDR: true, zdr: "allowed", scrapeZDR: "allowed" },
        "scrape",
      ),
    ).toBe(true);
  });
});
