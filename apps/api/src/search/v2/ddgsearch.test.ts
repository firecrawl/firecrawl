import { describe, expect, it } from "vitest";
import { formatDdgDateFilter } from "./ddgsearch";

describe("formatDdgDateFilter", () => {
  const fixedNow = new Date("2026-12-16T12:00:00.000Z");

  it("passes native DuckDuckGo relative and range filters through", () => {
    expect(formatDdgDateFilter("d", fixedNow)).toBe("d");
    expect(formatDdgDateFilter("w", fixedNow)).toBe("w");
    expect(formatDdgDateFilter("2024-01-01..2024-12-31", fixedNow)).toBe(
      "2024-01-01..2024-12-31",
    );
  });

  it("translates closed and open-ended cdr:1 date ranges", () => {
    expect(
      formatDdgDateFilter(
        "cdr:1,cd_min:01/05/2024,cd_max:12/31/2024",
        fixedNow,
      ),
    ).toBe("2024-01-05..2024-12-31");
    expect(formatDdgDateFilter("cdr:1,cd_min:01/01/2026", fixedNow)).toBe(
      "2026-01-01..2026-12-16",
    );
    expect(formatDdgDateFilter("cdr:1,cd_max:06/30/2025", fixedNow)).toBe(
      "1970-01-01..2025-06-30",
    );
  });

  it("returns undefined for invalid or inverted cdr:1 date bounds", () => {
    expect(formatDdgDateFilter(undefined, fixedNow)).toBeUndefined();
    expect(formatDdgDateFilter("cdr:1", fixedNow)).toBeUndefined();
    expect(
      formatDdgDateFilter(
        "cdr:1,cd_min:02/29/2025,cd_max:12/31/2025",
        fixedNow,
      ),
    ).toBeUndefined();
    expect(
      formatDdgDateFilter("cdr:1,cd_min:01/01/2027", fixedNow),
    ).toBeUndefined();
    expect(
      formatDdgDateFilter(
        "cdr:1,cd_min:12/31/2025,cd_max:01/01/2025",
        fixedNow,
      ),
    ).toBeUndefined();
  });
});
