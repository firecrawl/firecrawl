import type { RequestContext } from "../service/request-context";
import { logger } from "./logger";
import { contextAllowedVendors, contextUsOnly } from "./request-context";
import { VENDORS } from "./vendor-registry";
import type { Vendor, VendorId } from "./vendor-registry";

export type { VendorId };

export type VendorEvaluation = {
  wouldDeny: boolean;
  reason?: "not_allowed" | "region";
};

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
 * Evaluates the request context and logs a would-deny. Never throws and never blocks the call.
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
    return { wouldDeny: false };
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
