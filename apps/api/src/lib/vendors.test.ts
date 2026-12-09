import { register } from "prom-client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  warn: vi.fn(),
}));

vi.mock("./logger", () => ({
  logger: {
    info: vi.fn(),
    warn: mocks.warn,
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnThis(),
  },
}));

import { checkVendor, evaluateVendor } from "./vendors";
import type { RequestContext } from "../service/request-context";

async function checkCount(labels: Record<string, string>) {
  const metric = (await register.getMetricsAsJSON()).find(
    m => m.name === "firecrawl_vendor_check_total",
  );
  for (const v of metric?.values ?? []) {
    expect(Object.keys(v.labels).sort()).toEqual([
      "reason",
      "vendor",
      "would_deny",
    ]);
  }
  const value = metric?.values.find(v =>
    Object.entries(labels).every(([k, l]) => v.labels[k] === l),
  );
  return value?.value ?? 0;
}

const ctx = (extra: Partial<RequestContext> = {}): RequestContext => ({
  teamId: "team-1",
  zeroDataRetention: false,
  ...extra,
});

beforeEach(() => {
  mocks.warn.mockReset();
});

describe("evaluateVendor", () => {
  it("would deny a third-party vendor missing from the allowed list, ignoring unknown ids", () => {
    expect(
      evaluateVendor({ allowedVendors: ["unknown-vendor"] }, "openai"),
    ).toEqual({ wouldDeny: true, reason: "not_allowed" });
    expect(
      evaluateVendor(
        { allowedVendors: ["unknown-vendor", "openai"] },
        "openai",
      ),
    ).toEqual({ wouldDeny: false });
  });

  it("would deny third-party vendors without a US region under usOnly", () => {
    expect(evaluateVendor({ usOnly: true }, "duckduckgo")).toEqual({
      wouldDeny: true,
      reason: "region",
    });
    expect(evaluateVendor({ usOnly: true }, "wikimedia-enterprise")).toEqual({
      wouldDeny: false,
    });
  });

  it("never denies operator-hosted vendors", () => {
    for (const vendor of ["ollama", "searxng"] as const) {
      expect(
        evaluateVendor({ usOnly: true, allowedVendors: [] }, vendor),
      ).toEqual({ wouldDeny: false });
    }
  });
});

describe("checkVendor", () => {
  it("reads limits from the data policy, counts and logs a would-deny", async () => {
    const labels = { vendor: "openai", would_deny: "true", reason: "region" };
    const before = await checkCount(labels);

    expect(
      checkVendor(ctx({ dataPolicy: { region: "us" } }), "openai"),
    ).toEqual({ wouldDeny: true, reason: "region" });
    expect(
      checkVendor(
        ctx({ dataPolicy: { allowedVendors: ["openai"] } }),
        "duckduckgo",
      ),
    ).toEqual({ wouldDeny: true, reason: "not_allowed" });

    expect(await checkCount(labels)).toBe(before + 1);
    expect(mocks.warn).toHaveBeenCalledTimes(2);
    expect(mocks.warn.mock.calls[0][1]).toMatchObject({
      teamId: "team-1",
      vendor: "openai",
      reason: "region",
    });
  });

  it("applies overrides without a context and keeps the context's values over them", () => {
    expect(
      checkVendor(undefined, "duckduckgo", { teamId: "team-2", usOnly: true }),
    ).toEqual({ wouldDeny: true, reason: "region" });
    expect(
      checkVendor(ctx({ dataPolicy: { region: "us" } }), "openai", {
        teamId: "team-2",
        usOnly: false,
      }),
    ).toEqual({ wouldDeny: true, reason: "region" });
    expect(mocks.warn.mock.calls[0][1]).toMatchObject({ teamId: "team-2" });
    expect(mocks.warn.mock.calls[1][1]).toMatchObject({ teamId: "team-1" });
  });

  it("never throws when logging fails and still returns the evaluation", () => {
    mocks.warn.mockImplementation(() => {
      throw new Error("boom");
    });

    expect(
      checkVendor(ctx({ dataPolicy: { allowedVendors: [] } }), "openai"),
    ).toEqual({ wouldDeny: true, reason: "not_allowed" });
  });
});
