import { describe, expect, it } from "vitest";
import { hasCustomRequestContext } from "./request-context";

describe("hasCustomRequestContext", () => {
  it("returns false for default request options", () => {
    expect(hasCustomRequestContext({})).toBe(false);
    expect(
      hasCustomRequestContext({
        headers: {},
        actions: [],
        skipTlsVerification: false,
      }),
    ).toBe(false);
  });

  it("returns true when skipTlsVerification is enabled", () => {
    expect(hasCustomRequestContext({ skipTlsVerification: true })).toBe(true);
  });

  it("returns true for headers, actions, or profile", () => {
    expect(
      hasCustomRequestContext({ headers: { Authorization: "Bearer tok" } }),
    ).toBe(true);
    expect(
      hasCustomRequestContext({
        actions: [{ type: "wait", milliseconds: 50 }],
      }),
    ).toBe(true);
    expect(hasCustomRequestContext({ profile: { name: "acct" } })).toBe(true);
  });
});
