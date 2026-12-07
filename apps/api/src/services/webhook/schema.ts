import { z } from "zod";
import { isSafeOutboundUrl } from "../../lib/outbound-url";

const BLACKLISTED_WEBHOOK_HEADERS = ["x-firecrawl-signature"];

// Read from the environment at parse time, as config does, so this module
// stays free of the config import for packages that only describe routes.
const allowLocalWebhooks = () =>
  z.stringbool().safeParse(process.env.ALLOW_LOCAL_WEBHOOKS).data === true;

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
        url: z
          .url({ abort: true })
          .refine(
            value => isSafeOutboundUrl(value, allowLocalWebhooks()),
            "Webhook URL must use HTTP(S) and target a public address",
          ),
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
      ),
  );
}

export const webhookSchema = createWebhookSchema([
  "completed",
  "failed",
  "page",
  "started",
]);
