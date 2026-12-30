import { describe, expect, it } from "vitest";

import { parseApi } from "./parseApi";

describe("parseApi", () => {
  it("returns a legacy key without the fc- prefix unchanged", () => {
    expect(parseApi("legacy-api-key")).toBe("legacy-api-key");
    expect(parseApi("01234567-89ab-4cde-8123-456789abcdef")).toBe(
      "01234567-89ab-4cde-8123-456789abcdef",
    );
  });

  it("formats an undashed fc-<32hex> key as 8-4-4-4-12", () => {
    expect(parseApi("fc-0123456789ab4cde8123456789abcdef")).toBe(
      "01234567-89ab-4cde-8123-456789abcdef",
    );
    expect(parseApi("fc-0123456789AB4CDE8123456789ABCDEF")).toBe(
      "01234567-89AB-4CDE-8123-456789ABCDEF",
    );
  });

  it("keeps an already-dashed fc- UUID without double dashes", () => {
    expect(parseApi("fc-01234567-89ab-4cde-8123-456789abcdef")).toBe(
      "01234567-89ab-4cde-8123-456789abcdef",
    );
    expect(parseApi("fc-01234567-89AB-4CDE-8123-456789ABCDEF")).toBe(
      "01234567-89AB-4CDE-8123-456789ABCDEF",
    );
  });

  it("returns non-UUID, short, and overlong fc- values without inserting hyphens", () => {
    expect(parseApi("fc-short")).toBe("short");
    expect(parseApi("fc-not-a-uuid")).toBe("not-a-uuid");
    expect(parseApi("fc-notauuidnotauuidnotauuidnotauuid")).toBe(
      "notauuidnotauuidnotauuidnotauuid",
    );
    expect(parseApi("fc-0123456789ab4cde8123456789abcdefEXTRA")).toBe(
      "0123456789ab4cde8123456789abcdefEXTRA",
    );
    expect(parseApi("fc-01234567-89ab-4cde-8123-456789abcdef-extra")).toBe(
      "01234567-89ab-4cde-8123-456789abcdef-extra",
    );
  });
});
