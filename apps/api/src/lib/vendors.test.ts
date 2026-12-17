import { describe, expect, it } from "vitest";
import type { RequestContext } from "../service/request-context";
import { checkVendor } from "./vendors";

describe("checkVendor", () => {
  it("would deny a third-party vendor missing from the allowed list", () => {
    const ctx: RequestContext = {
      teamId: "team-1",
      zeroDataRetention: false,
      dataPolicy: { allowedVendors: ["searxng"] },
    };
    expect(checkVendor(ctx, "openai")).toEqual({
      wouldDeny: true,
      reason: "not_allowed",
    });
  });

  it("would deny a third-party vendor without a US region under usOnly", () => {
    expect(checkVendor(undefined, "duckduckgo", { usOnly: true })).toEqual({
      wouldDeny: true,
      reason: "region",
    });
  });
});
