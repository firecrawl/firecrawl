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
    regions: [],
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
    regions: [],
  },
  duckduckgo: {
    id: "duckduckgo",
    name: "DuckDuckGo",
    hostedBy: "third-party",
    regions: [],
  },
  searxng: {
    id: "searxng",
    name: "SearXNG",
    hostedBy: "operator",
    regions: "any",
  },
} as const satisfies Record<string, Vendor>;

export type VendorId = keyof typeof VENDORS;

export type VendorEvaluation = {
  wouldDeny: boolean;
  reason?: "not_allowed" | "region";
};

// Fixed labels only: never put team IDs or request data here.
const vendorCheckTotal = new Counter({
  name: "firecrawl_vendor_check_total",
  help: "Vendor checks by vendor and whether the request context would deny the call",
  labelNames: ["vendor", "would_deny", "reason"] as const,
});

/** Decides whether a request context would deny a vendor. Pure; operator-hosted vendors skip both the allowed list and the region check, since the operator runs them. */
export function evaluateVendor(
  ctx: { usOnly?: boolean; allowedVendors?: ReadonlyArray<string> },
  vendor: VendorId,
): VendorEvaluation {
  const entry: Vendor = VENDORS[vendor];
  if (entry.hostedBy === "operator") {
    return { wouldDeny: false };
  }

  const allowed = ctx.allowedVendors;
  if (allowed && !allowed.includes(vendor)) {
    return { wouldDeny: true, reason: "not_allowed" };
  }

  if (
    ctx.usOnly === true &&
    entry.regions !== "any" &&
    !entry.regions.includes("us")
  ) {
    return { wouldDeny: true, reason: "region" };
  }

  return { wouldDeny: false };
}

/** Evaluates the context, counts the result and logs a would-deny. Never throws and never blocks the call. */
export function checkVendor(
  ctx: {
    usOnly?: boolean;
    allowedVendors?: ReadonlyArray<string>;
    teamId?: string;
  },
  vendor: VendorId,
): VendorEvaluation {
  let evaluation: VendorEvaluation;
  try {
    evaluation = evaluateVendor(ctx, vendor);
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
  } catch {
    // The warn line below still runs when counting fails.
  }
  if (evaluation.wouldDeny) {
    try {
      // Root logger with no request content, so the line is kept for every team.
      logger.warn("Request context would deny this vendor", {
        module: "vendors",
        teamId: ctx.teamId,
        vendor,
        reason: evaluation.reason,
      });
    } catch {
      return evaluation;
    }
  }
  return evaluation;
}
