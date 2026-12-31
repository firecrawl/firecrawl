import { config } from "../../config";
import { service } from "../../service";
import type { WebhookDeliveryRecord } from "../../service";
import { WebhookSender } from "./delivery";
import { isTerminalWebhookEvent } from "./history";

export type RedeliveryResult =
  | { ok: true; record: WebhookDeliveryRecord }
  | { ok: false; status: number; error: string };

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_PER_TEAM = 10;
const redeliveryTimes = new Map<string, Array<number>>();

function takeRateLimitSlot(teamId: string, now: number): boolean {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const recent = (redeliveryTimes.get(teamId) ?? []).filter(
    time => time > cutoff,
  );
  if (recent.length >= RATE_LIMIT_MAX_PER_TEAM) {
    redeliveryTimes.set(teamId, recent);
    return false;
  }
  recent.push(now);
  redeliveryTimes.set(teamId, recent);
  return true;
}

/**
 * Re-sends one failed terminal webhook delivery to the destination stored
 * with the record, signed with the team's current signing secret.
 */
export async function redeliverTerminalDelivery(params: {
  teamId: string;
  deliveryId: string;
}): Promise<RedeliveryResult> {
  const history = service.modules.webhooks.deliveryHistory;
  if (!history) {
    return {
      ok: false,
      status: 404,
      error: "Webhook delivery history is not enabled.",
    };
  }

  const record = await history.get(params.deliveryId);
  if (!record || record.teamId !== params.teamId) {
    return {
      ok: false,
      status: 404,
      error: "Terminal webhook delivery not found.",
    };
  }
  if (Date.now() >= record.expiresAt) {
    return {
      ok: false,
      status: 410,
      error: "This webhook delivery record has expired.",
    };
  }
  if (record.status === "pending") {
    return {
      ok: false,
      status: 409,
      error: "This webhook delivery attempt is still in flight.",
    };
  }
  if (record.status === "delivered") {
    return {
      ok: false,
      status: 409,
      error: "This webhook delivery already succeeded.",
    };
  }
  if (record.status !== "failed") {
    return {
      ok: false,
      status: 409,
      error: "Only failed webhook deliveries can be redelivered.",
    };
  }
  if (!isTerminalWebhookEvent(record.event)) {
    return {
      ok: false,
      status: 400,
      error: "Only terminal webhook events can be redelivered.",
    };
  }
  if (config.DISABLE_WEBHOOK_DELIVERY) {
    return {
      ok: false,
      status: 409,
      error: "Webhook delivery is disabled.",
    };
  }
  if (!takeRateLimitSlot(record.teamId, Date.now())) {
    return {
      ok: false,
      status: 429,
      error: "Too many webhook redelivery requests. Try again later.",
    };
  }

  const claimed = await history.claim(record.id);
  if (!claimed) {
    return {
      ok: false,
      status: 409,
      error: "A redelivery for this webhook delivery is already in progress.",
    };
  }

  try {
    const secret = await service.modules.webhooks.signingSecret({
      teamId: record.teamId,
      zeroDataRetention: false,
    });
    const sender = new WebhookSender(
      { url: record.url, headers: {}, metadata: {}, events: [] },
      secret,
      { teamId: record.teamId, jobId: record.jobId, v0: false },
    );
    const attempt = await sender.redeliverPayload(record.payload, record);
    return { ok: true, record: attempt };
  } finally {
    try {
      await history.release(record.id);
    } catch {
      // The claim expires on its own.
    }
  }
}
