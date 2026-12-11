import { z } from "zod";
import {
  isInternalTargetBlockingEnabled,
  isInternalUrl,
} from "../../lib/internal-target";

const BLACKLISTED_WEBHOOK_HEADERS = ["x-firecrawl-signature"];

export function createWebhookSchema<T extends [string, ...Array<string>]>(
  events: T,
) {
  const blacklistedLower = new Set(
    BLACKLISTED_WEBHOOK_HEADERS.map(h => h.toLowerCase()),
  );
  return z.preprocess(
    x => (typeof x === "string" ? { url: x } : x),
    z
      .strictObject({
        url: z.url(),
        headers: z.record(z.string(), z.string()).prefault({}),
        metadata: z.record(z.string(), z.string()).prefault({}),
        events: z.array(z.enum(events)).prefault([...events]),
      })
      .refine(
        obj =>
          !Object.keys(obj.headers).some(key =>
            blacklistedLower.has(key.toLowerCase()),
          ),
        `The following headers are not allowed: ${BLACKLISTED_WEBHOOK_HEADERS.join(", ")}`,
      )
      .refine(
        obj => !isInternalTargetBlockingEnabled() || !isInternalUrl(obj.url),
        "Webhook URL must not point to a private, local or internal network address",
      ),
  );
}

export const webhookSchema = createWebhookSchema([
  "completed",
  "failed",
  "page",
  "started",
]);
