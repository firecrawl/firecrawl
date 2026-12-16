import { describe, expect, it } from "vitest";
import { ddgSearch, formatDdgDateFilter } from "./ddgsearch";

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
