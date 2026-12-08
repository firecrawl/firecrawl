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
import type { VendorId, VendorPolicy } from "./vendors";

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

  it("allows every vendor without a policy or an allowed list", () => {
    for (const vendor of vendors) {
      expect(evaluateVendor(undefined, vendor)).toEqual({ wouldDeny: false });
      expect(evaluateVendor({}, vendor)).toEqual({ wouldDeny: false });
    }
  });

  it("allows a vendor on the allowed list", () => {
    expect(
      evaluateVendor({ allowedVendors: ["duckduckgo"] }, "duckduckgo"),
    ).toEqual({ wouldDeny: false });
  });

  it("would deny a vendor missing from the allowed list", () => {
    expect(evaluateVendor({ allowedVendors: ["searxng"] }, "openai")).toEqual({
      wouldDeny: true,
      reason: "not_allowed",
    });
    expect(evaluateVendor({ allowedVendors: [] }, "ollama")).toEqual({
      wouldDeny: true,
      reason: "not_allowed",
    });
  });

  it("ignores unknown ids in the allowed list", () => {
    expect(
      evaluateVendor(
        { allowedVendors: ["unknown-vendor", "openai"] },
        "openai",
      ),
    ).toEqual({ wouldDeny: false });
    expect(
      evaluateVendor({ allowedVendors: ["unknown-vendor"] }, "openai"),
    ).toEqual({ wouldDeny: true, reason: "not_allowed" });
  });

  it("would deny third-party vendors with no known region", () => {
    for (const vendor of [
      "openai",
      "wikimedia-enterprise",
      "duckduckgo",
    ] as const) {
      expect(evaluateVendor({ region: "us" }, vendor)).toEqual({
        wouldDeny: true,
        reason: "region",
      });
    }
  });

  it("checks the allowed list before the region", () => {
    expect(
      evaluateVendor({ region: "us", allowedVendors: ["searxng"] }, "openai"),
    ).toEqual({ wouldDeny: true, reason: "not_allowed" });
  });

  it("never denies operator-hosted vendors for region", () => {
    expect(evaluateVendor({ region: "us" }, "ollama").reason).not.toBe(
      "region",
    );
    expect(evaluateVendor({ region: "us" }, "searxng").reason).not.toBe(
      "region",
    );
    expect(
      evaluateVendor(
        { region: "us", allowedVendors: ["ollama", "searxng"] },
        "ollama",
      ),
    ).toEqual({ wouldDeny: false });
  });
});

describe("checkVendor", () => {
  it("counts an allowed check without logging", async () => {
    const labels = { vendor: "searxng", would_deny: "false", reason: "none" };
    const before = await checkCount(labels);

    expect(checkVendor(undefined, "searxng", { teamId: "team-1" })).toEqual({
      wouldDeny: false,
    });

    expect(await checkCount(labels)).toBe(before + 1);
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it("counts and logs a would-deny without blocking", async () => {
    const labels = {
      vendor: "duckduckgo",
      would_deny: "true",
      reason: "not_allowed",
    };
    const before = await checkCount(labels);

    expect(
      checkVendor({ allowedVendors: ["searxng"] }, "duckduckgo", {
        teamId: "team-1",
      }),
    ).toEqual({ wouldDeny: true, reason: "not_allowed" });

    expect(await checkCount(labels)).toBe(before + 1);
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(mocks.warn.mock.calls[0][1]).toMatchObject({
      teamId: "team-1",
      vendor: "duckduckgo",
      reason: "not_allowed",
    });
  });

  it("logs a would-deny without a team id", () => {
    const policy: VendorPolicy = { allowedVendors: ["ollama"] };

    expect(checkVendor(policy, "wikimedia-enterprise")).toEqual({
      wouldDeny: true,
      reason: "not_allowed",
    });
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(mocks.warn.mock.calls[0][1]).toMatchObject({
      vendor: "wikimedia-enterprise",
      reason: "not_allowed",
    });
  });

  it("never throws when logging fails and still returns the evaluation", () => {
    mocks.warn.mockImplementation(() => {
      throw new Error("boom");
    });

    expect(
      checkVendor({ allowedVendors: [] }, "openai", { teamId: "team-1" }),
    ).toEqual({ wouldDeny: true, reason: "not_allowed" });
  });
});
