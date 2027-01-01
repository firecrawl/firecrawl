import type { Response } from "express";
import { z } from "zod";
import { service } from "../../service";
import type { WebhookDeliveryRecord } from "../../service";
import { redeliverTerminalDelivery } from "../../services/webhook/redelivery";
import type { RequestWithAuth } from "./types";

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  status: z.enum(["pending", "delivered", "failed", "skipped"]).optional(),
});

function publicRecord(record: WebhookDeliveryRecord) {
  const { payload: _payload, teamId: _teamId, ...rest } = record;
  return rest;
}

export async function listWebhookDeliveriesController(
  req: RequestWithAuth<Record<string, string>, unknown, unknown>,
  res: Response,
) {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: "Invalid query parameters.",
    });
  }
  const history = service.modules.webhooks.deliveryHistory;
  if (!history) {
    return res.status(404).json({
      success: false,
      error: "Webhook delivery history is not enabled.",
    });
  }
  const records = await history.list(req.auth.team_id, parsed.data);
  return res.status(200).json({
    success: true,
    deliveries: records.map(publicRecord),
  });
}

export async function redeliverWebhookDeliveryController(
  req: RequestWithAuth<{ deliveryId: string }, unknown, unknown>,
  res: Response,
) {
  const deliveryId = req.params.deliveryId;
  if (typeof deliveryId !== "string" || deliveryId.length === 0) {
    return res.status(400).json({
      success: false,
      error: "Invalid delivery id.",
    });
  }
  const result = await redeliverTerminalDelivery({
    teamId: req.auth.team_id,
    deliveryId,
  });
  if (!result.ok) {
    return res.status(result.status).json({
      success: false,
      error: result.error,
    });
  }
  return res.status(200).json({
    success: true,
    delivery: publicRecord(result.record),
  });
}
