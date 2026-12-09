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

import { checkVendor, evaluateVendor, VENDORS } from "./vendors";
import type { RequestContext } from "../service/request-context";
import type { VendorId } from "./vendors";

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

beforeEach(() => {
  mocks.warn.mockReset();
});

const ctx = (extra: Partial<RequestContext> = {}): RequestContext => ({
  teamId: "team-1",
  zeroDataRetention: false,
  ...extra,
});

describe("VENDORS", () => {
  it("keys every entry by its own id", () => {
    for (const [key, vendor] of Object.entries(VENDORS)) {
      expect(vendor.id).toBe(key);
    }
  });

  it("lets operator-hosted vendors run in any region", () => {
    expect(VENDORS.ollama.regions).toBe("any");
    expect(VENDORS.searxng.regions).toBe("any");
  });
});

describe("evaluateVendor", () => {
  const vendors: Array<VendorId> = [
    "openai",
    "ollama",
    "wikimedia-enterprise",
    "duckduckgo",
    "searxng",
  ];
  const thirdParty = ["openai", "wikimedia-enterprise", "duckduckgo"] as const;

  it("allows every vendor without usOnly or an allowed list", () => {
    for (const vendor of vendors) {
      expect(evaluateVendor({}, vendor)).toEqual({ wouldDeny: false });
      expect(evaluateVendor({ usOnly: false }, vendor)).toEqual({
        wouldDeny: false,
      });
    }
  });

  it("allows a vendor on the allowed list", () => {
    expect(
      evaluateVendor({ allowedVendors: ["duckduckgo"] }, "duckduckgo"),
    ).toEqual({ wouldDeny: false });
  });

  it("would deny a third-party vendor missing from the allowed list", () => {
    for (const vendor of thirdParty) {
      expect(evaluateVendor({ allowedVendors: [] }, vendor)).toEqual({
        wouldDeny: true,
        reason: "not_allowed",
      });
    }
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
    for (const vendor of ["openai", "duckduckgo"] as const) {
      expect(evaluateVendor({ usOnly: true }, vendor)).toEqual({
        wouldDeny: true,
        reason: "region",
      });
    }
    expect(
      evaluateVendor({ usOnly: true, allowedVendors: ["openai"] }, "openai"),
    ).toEqual({ wouldDeny: true, reason: "region" });
  });

  it("allows a third-party vendor with a US region under usOnly", () => {
    expect(evaluateVendor({ usOnly: true }, "wikimedia-enterprise")).toEqual({
      wouldDeny: false,
    });
  });

  it("checks the allowed list before the region", () => {
    expect(
      evaluateVendor({ usOnly: true, allowedVendors: ["searxng"] }, "openai"),
    ).toEqual({ wouldDeny: true, reason: "not_allowed" });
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
  it("counts an allowed check without logging", async () => {
    const labels = { vendor: "searxng", would_deny: "false", reason: "none" };
    const before = await checkCount(labels);

    expect(checkVendor(ctx(), "searxng")).toEqual({ wouldDeny: false });

    expect(await checkCount(labels)).toBe(before + 1);
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it("reads the allowed list from the data policy", async () => {
    const labels = {
      vendor: "duckduckgo",
      would_deny: "true",
      reason: "not_allowed",
    };
    const before = await checkCount(labels);

    expect(
      checkVendor(
        ctx({ dataPolicy: { allowedVendors: ["openai"] } }),
        "duckduckgo",
      ),
    ).toEqual({ wouldDeny: true, reason: "not_allowed" });

    expect(await checkCount(labels)).toBe(before + 1);
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(mocks.warn.mock.calls[0][1]).toMatchObject({
      teamId: "team-1",
      vendor: "duckduckgo",
      reason: "not_allowed",
    });
  });

  it("reads the region from the data policy", async () => {
    const labels = { vendor: "openai", would_deny: "true", reason: "region" };
    const before = await checkCount(labels);

    expect(
      checkVendor(ctx({ dataPolicy: { region: "us" } }), "openai"),
    ).toEqual({ wouldDeny: true, reason: "region" });

    expect(await checkCount(labels)).toBe(before + 1);
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(mocks.warn.mock.calls[0][1]).toMatchObject({
      teamId: "team-1",
      vendor: "openai",
      reason: "region",
    });
  });

  it("allows every vendor when the data policy has no limits", () => {
    expect(
      checkVendor(ctx({ dataPolicy: { region: "any" } }), "openai"),
    ).toEqual({ wouldDeny: false });
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it("applies overrides for callers without a context", () => {
    expect(
      checkVendor(undefined, "duckduckgo", { teamId: "team-2", usOnly: true }),
    ).toEqual({ wouldDeny: true, reason: "region" });
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(mocks.warn.mock.calls[0][1]).toMatchObject({
      teamId: "team-2",
      vendor: "duckduckgo",
      reason: "region",
    });
  });

  it("keeps the context's region and team id over overrides", () => {
    expect(
      checkVendor(ctx({ dataPolicy: { region: "us" } }), "openai", {
        teamId: "team-2",
        usOnly: false,
      }),
    ).toEqual({ wouldDeny: true, reason: "region" });
    expect(mocks.warn.mock.calls[0][1]).toMatchObject({ teamId: "team-1" });
  });

  it("reads a US-only restriction from the team flags", () => {
    expect(checkVendor(ctx({ flags: { usOnly: true } }), "duckduckgo")).toEqual(
      { wouldDeny: true, reason: "region" },
    );
  });

  it("allows every vendor without a context or overrides", () => {
    expect(checkVendor(undefined, "openai")).toEqual({ wouldDeny: false });
    expect(mocks.warn).not.toHaveBeenCalled();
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
