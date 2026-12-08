import { Counter } from "prom-client";
import { logger } from "./logger";

type VendorRegion = "us";

interface Vendor {
  id: string;
  name: string;
  hostedBy: "operator" | "third-party";
  regions: "any" | ReadonlyArray<VendorRegion>;
}

/** External services the API can send request data to. */
export const VENDORS = {
  openai: {
    id: "openai",
    name: "OpenAI-compatible API",
    hostedBy: "third-party",
    regions: "any",
  },
  ollama: {
    id: "ollama",
    name: "Ollama",
    hostedBy: "operator",
    regions: "any",
  },
  "wikimedia-enterprise": {
    id: "wikimedia-enterprise",
    name: "Wikimedia Enterprise",
    hostedBy: "third-party",
    regions: "any",
  },
  duckduckgo: {
    id: "duckduckgo",
    name: "DuckDuckGo",
    hostedBy: "third-party",
    regions: "any",
  },
  searxng: {
    id: "searxng",
    name: "SearXNG",
    hostedBy: "operator",
    regions: "any",
  },
} as const satisfies Record<string, Vendor>;

export type VendorId = keyof typeof VENDORS;

export type VendorPolicy = {
  region?: VendorRegion;
  allowedVendors?: ReadonlyArray<string>;
};

export type VendorEvaluation = {
  wouldDeny: boolean;
  reason?: "not_allowed" | "region";
};

// Fixed labels only: never put team IDs or request data here.
const vendorCheckTotal = new Counter({
  name: "firecrawl_vendor_check_total",
  help: "Vendor policy checks by vendor and whether the policy would deny the call",
  labelNames: ["vendor", "would_deny", "reason"] as const,
});

/** Decides whether a policy would deny a vendor. Pure; ids in allowedVendors that are not in VENDORS are ignored. */
export function evaluateVendor(
  policy: VendorPolicy | undefined,
  vendor: VendorId,
): VendorEvaluation {
  const allowed = policy?.allowedVendors;
  if (allowed) {
    const known = allowed.filter(id => Object.hasOwn(VENDORS, id));
    if (!known.includes(vendor)) {
      return { wouldDeny: true, reason: "not_allowed" };
    }
  }

  const entry: Vendor = VENDORS[vendor];
  if (
    policy?.region !== undefined &&
    entry.hostedBy === "third-party" &&
    entry.regions !== "any" &&
    !entry.regions.includes(policy.region)
  ) {
    return { wouldDeny: true, reason: "region" };
  }

  return { wouldDeny: false };
}

/** Evaluates the policy, counts the result and logs a would-deny. Never throws and never blocks the call. */
export function checkVendor(
  policy: VendorPolicy | undefined,
  vendor: VendorId,
  meta?: { teamId?: string },
): VendorEvaluation {
  let evaluation: VendorEvaluation;
  try {
    evaluation = evaluateVendor(policy, vendor);
  } catch {
    try {
      vendorCheckTotal.inc({ vendor, would_deny: "false", reason: "error" });
    } catch {
      return { wouldDeny: false };
    }
    return { wouldDeny: false };
  }
  try {
    vendorCheckTotal.inc({
      vendor,
      would_deny: String(evaluation.wouldDeny),
      reason: evaluation.reason ?? "none",
    });
    if (evaluation.wouldDeny) {
      // Root logger with no request content, so the line is kept for every team.
      logger.warn("Vendor policy would deny this vendor", {
        module: "vendors",
        teamId: meta?.teamId,
        vendor,
        reason: evaluation.reason,
      });
    }
  } catch {
    return evaluation;
  }
  return evaluation;
}
