import { describe, expect, it } from "vitest";
import { cleanUrl, ddgSearch, formatDdgDateFilter } from "./ddgsearch";

describe("formatDdgDateFilter", () => {
  const fixedNow = new Date("2026-12-16T12:00:00.000Z");

  it("passes native DuckDuckGo relative and range filters through", () => {
    expect(formatDdgDateFilter("d", fixedNow)).toEqual({
      kind: "range",
      value: "d",
    });
    expect(formatDdgDateFilter("w", fixedNow)).toEqual({
      kind: "range",
      value: "w",
    });
    expect(formatDdgDateFilter("2024-01-01..2024-12-31", fixedNow)).toEqual({
      kind: "range",
      value: "2024-01-01..2024-12-31",
    });
  });

  it("translates closed and open-ended cdr:1 date ranges", () => {
    expect(
      formatDdgDateFilter(
        "cdr:1,cd_min:01/05/2024,cd_max:12/31/2024",
        fixedNow,
      ),
    ).toEqual({ kind: "range", value: "2024-01-05..2024-12-31" });
    expect(formatDdgDateFilter("cdr:1,cd_min:01/01/2026", fixedNow)).toEqual({
      kind: "range",
      value: "2026-01-01..2026-12-16",
    });
    expect(formatDdgDateFilter("cdr:1,cd_max:06/30/2025", fixedNow)).toEqual({
      kind: "range",
      value: "1970-01-01..2025-06-30",
    });
  });

  it("returns empty for valid dates outside the supported range and none for invalid syntax", () => {
    expect(formatDdgDateFilter(undefined, fixedNow)).toEqual({ kind: "none" });
    expect(formatDdgDateFilter("cdr:1", fixedNow)).toEqual({ kind: "none" });
    expect(
      formatDdgDateFilter(
        "cdr:1,cd_min:02/29/2025,cd_max:12/31/2025",
        fixedNow,
      ),
    ).toEqual({ kind: "none" });
    expect(formatDdgDateFilter("cdr:1,cd_min:01/01/2027", fixedNow)).toEqual({
      kind: "empty",
    });
    expect(formatDdgDateFilter("cdr:1,cd_max:12/31/1969", fixedNow)).toEqual({
      kind: "empty",
    });
    expect(
      formatDdgDateFilter(
        "cdr:1,cd_min:12/31/2025,cd_max:01/01/2025",
        fixedNow,
      ),
    ).toEqual({ kind: "empty" });
  });

  it("returns empty results without querying DuckDuckGo for an empty translated date range", async () => {
    const result = await ddgSearch("firecrawl", 5, {
      tbs: "cdr:1,cd_min:01/01/2999",
    });
    expect(result).toEqual({});
  });
});

describe("cleanUrl", () => {
  it("unwraps a DuckDuckGo redirect whose target contains a literal percent", () => {
    expect(
      cleanUrl(
        "https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2F100%25off",
      ),
    ).toBe("https://example.com/100%off");
  });

  it("unwraps a DuckDuckGo redirect whose target contains an invalid percent sequence", () => {
    expect(
      cleanUrl(
        "https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%25ZZb",
      ),
    ).toBe("https://example.com/a%ZZb");
  });

  it("percent-decodes uddg once and keeps escapes that belong to the target", () => {
    expect(
      cleanUrl(
        "https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpath%3Fq%3Dhello%2520world",
      ),
    ).toBe("https://example.com/path?q=hello%20world");
    expect(
      cleanUrl(
        "https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2F%3Fnext%3D%252Fhome",
      ),
    ).toBe("https://example.com/?next=%2Fhome");
    expect(
      cleanUrl(
        "https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fmy%2520file.pdf",
      ),
    ).toBe("https://example.com/my%20file.pdf");
  });

  it("returns a direct href and an empty uddg value unchanged", () => {
    const direct = "https://example.com/path";
    expect(cleanUrl(direct)).toBe(direct);

    const directWithPercent = "https://example.com/100%off";
    expect(cleanUrl(directWithPercent)).toBe(directWithPercent);

    const directWithInvalidEscape = "https://example.com/a%ZZb";
    expect(cleanUrl(directWithInvalidEscape)).toBe(directWithInvalidEscape);

    const empty = "https://duckduckgo.com/l/?uddg=";
    expect(cleanUrl(empty)).toBe(empty);

    const emptyWithTracking = "https://duckduckgo.com/l/?uddg=&rut=abc";
    expect(cleanUrl(emptyWithTracking)).toBe(emptyWithTracking);
  });

  it("unwraps a protocol-relative DuckDuckGo redirect", () => {
    expect(
      cleanUrl(
        "//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2F100%25off",
      ),
    ).toBe("https://example.com/100%off");
    expect(
      cleanUrl(
        "//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpath%3Fq%3Dhello%2520world",
      ),
    ).toBe("https://example.com/path?q=hello%20world");
    expect(
      cleanUrl("//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%25ZZb"),
    ).toBe("https://example.com/a%ZZb");
  });

  it("cleans a mixed result list without throwing", () => {
    const hrefs = [
      "https://duckduckgo.com/l/?uddg=https%3A%2F%2Fok.example%2F",
      "https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2F100%25off",
      "https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%25ZZb",
      "https://direct.example/page",
      "//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpath%3Fq%3Dhello%2520world",
    ];

    expect(hrefs.map(cleanUrl)).toEqual([
      "https://ok.example/",
      "https://example.com/100%off",
      "https://example.com/a%ZZb",
      "https://direct.example/page",
      "https://example.com/path?q=hello%20world",
    ]);
  });
});
