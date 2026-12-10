import { Counter, register } from "prom-client";
import type { RequestContext } from "../service/request-context";
import { logger } from "./logger";
import { contextAllowedVendors, contextUsOnly } from "./request-context";

type VendorRegion = "us";

interface Vendor {
  id: string;
  name: string;
  hostedBy: "operator" | "third-party";
  regions: "any" | ReadonlyArray<VendorRegion>;
}

/** External services the API can send request data to. */
const VENDORS = {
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
    regions: ["us"],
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
const VENDOR_CHECK_METRIC = "firecrawl_vendor_check_total";
type VendorCheckLabel = "vendor" | "would_deny" | "reason";

// Reused when already registered, so re-importing this module does not throw.
const registeredVendorCheckTotal =
  register.getSingleMetric(VENDOR_CHECK_METRIC);
const vendorCheckTotal: Counter<VendorCheckLabel> =
  registeredVendorCheckTotal instanceof Counter
    ? registeredVendorCheckTotal
    : new Counter({
        name: VENDOR_CHECK_METRIC,
        help: "Vendor checks by vendor and whether the request context would deny the call",
        labelNames: ["vendor", "would_deny", "reason"] as const,
      });

/** Decides whether a resolved region and vendor list would deny a vendor. Pure; operator-hosted vendors skip both the allowed list and the region check, since the operator runs them. */
function evaluateVendor(
  limits: { usOnly?: boolean; allowedVendors?: ReadonlyArray<string> },
  vendor: VendorId,
): VendorEvaluation {
  const entry: Vendor = VENDORS[vendor];
  if (entry.hostedBy === "operator") {
    return { wouldDeny: false };
  }

  const allowed = limits.allowedVendors;
  if (allowed && !allowed.includes(vendor)) {
    return { wouldDeny: true, reason: "not_allowed" };
  }

  if (
    limits.usOnly === true &&
    entry.regions !== "any" &&
    !entry.regions.includes("us")
  ) {
    return { wouldDeny: true, reason: "region" };
  }

  return { wouldDeny: false };
}

/**
 * Evaluates the request context, counts the result and logs a would-deny. Never throws and never blocks the call.
 * `overrides.usOnly` can only add the US-only restriction, and `overrides.teamId` is used when there is no context.
 */
export function checkVendor(
  ctx: RequestContext | undefined,
  vendor: VendorId,
  overrides?: { teamId?: string; usOnly?: boolean },
): VendorEvaluation {
  let evaluation: VendorEvaluation;
  try {
    evaluation = evaluateVendor(
      {
        usOnly: contextUsOnly(ctx) || overrides?.usOnly === true,
        allowedVendors: contextAllowedVendors(ctx),
      },
      vendor,
    );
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
        teamId: ctx?.teamId ?? overrides?.teamId,
        vendor,
        reason: evaluation.reason,
      });
    } catch {
      return evaluation;
    }
  }
  return evaluation;
}
