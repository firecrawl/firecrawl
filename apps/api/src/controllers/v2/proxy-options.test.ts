import { describe, expect, it } from "vitest";
import { scrapeOptions, scrapeRequestSchema } from "./types";

describe("v2 scrape proxy options", () => {
  it("accepts all four documented proxy values", () => {
    for (const proxy of ["basic", "stealth", "enhanced", "auto"] as const) {
      expect(scrapeOptions.parse({ proxy }).proxy).toBe(proxy);
    }
  });

  it("applies the longer timeout transform to stealth, enhanced and auto", () => {
    for (const proxy of ["stealth", "enhanced", "auto"] as const) {
      expect(
        scrapeRequestSchema.parse({
          url: "https://example.com",
          proxy,
          timeout: 30_000,
        }).timeout,
      ).toBe(120_000);
    }
  });

  it("leaves the default timeout for basic proxy", () => {
    expect(
      scrapeRequestSchema.parse({
        url: "https://example.com",
        proxy: "basic",
        timeout: 30_000,
      }).timeout,
    ).toBe(30_000);
  });
});
