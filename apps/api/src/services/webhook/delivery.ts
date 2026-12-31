import undici from "undici";
import { createHmac, randomUUID } from "node:crypto";
import type { Logger } from "winston";
import { config } from "../../config";
import { logger as _logger } from "../../lib/logger";
import {
  getSecureDispatcherNoCookies,
  isIPPrivate,
} from "../../scraper/scrapeURL/engines/utils/safeFetch";
import { service } from "../../service";
import type {
  WebhookContext,
  WebhookDelivery,
  WebhookDeliveryHistory,
  WebhookDeliveryRecord,
  WebhookResponse,
} from "../../service";
import { isTerminalWebhookEvent } from "./history";
import type { WebhookConfig, WebhookEvent, WebhookEventDataMap } from "./types";

type WebhookSendResult = {
  attempted: boolean;
  delivered?: boolean;
  queued?: boolean;
  skipped?: boolean;
  statusCode?: number;
};

export function webhookEventMatchesFilter(
  configuredEvents: Array<string> | undefined,
  event: WebhookEvent,
): boolean {
  if (!configuredEvents?.length) {
    return true;
  }

  const legacySubType = event.split(".")[1];
  const namespaceSuffix = event.split(".").slice(1).join(".");
  return (
    configuredEvents.includes(event) ||
    configuredEvents.includes(legacySubType) ||
    configuredEvents.includes(namespaceSuffix)
  );
}

type WebhookSenderContext = {
  teamId: string;
  jobId: string;
  v0: boolean;
  zeroDataRetention?: boolean;
};

export type WebhookPayload = {
  success: boolean;
  type: WebhookEvent;
  id?: string;
  jobId?: string;
  webhookId: string;
  data: unknown;
  error?: string;
  metadata?: Record<string, string>;
};

function errorStatusCode(error: unknown): number | undefined {
  if (error !== null && typeof error === "object" && "status" in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number") {
      return status;
    }
  }
  return undefined;
}

export class WebhookSender {
  private config: WebhookConfig;
  private secret?: string;
  private context: WebhookSenderContext;
  private logger: Logger;

  constructor(
    config: WebhookConfig,
    secret: string | undefined,
    context: WebhookSenderContext,
  ) {
    this.config = config;
    this.secret = secret;
    this.context = context;
    const logger = _logger.child({
      module: "webhook-sender",
      teamId: context.teamId,
      jobId: context.jobId,
      isV0: context.v0,
    });
    this.logger = context.zeroDataRetention
      ? logger.child({ zeroDataRetention: true })
      : logger;
  }

  async send<T extends WebhookEvent>(
    event: T,
    data: WebhookEventDataMap[T],
  ): Promise<WebhookSendResult> {
    if (!this.shouldSendEvent(event)) {
      return { attempted: false, skipped: true };
    }

    const eventData: WebhookEventDataMap[WebhookEvent] = data;
    const payload: WebhookPayload = this.context.v0
      ? {
          success: eventData.success,
          type: event,
          jobId: this.context.jobId,
          webhookId: randomUUID(), // Unique ID for this webhook delivery (used for e.g. retries)
          data: "data" in eventData ? eventData.data : [],
          error: "error" in eventData ? eventData.error : undefined,
          metadata: this.config.metadata || undefined,
        }
      : {
          success: eventData.success,
          type: event,
          id: this.context.jobId,
          webhookId: randomUUID(), // Unique ID for this webhook delivery (used for e.g. retries)
          data: "data" in eventData ? eventData.data : [],
          error: "error" in eventData ? eventData.error : undefined,
          metadata: this.config.metadata || undefined,
        };

    const scrapeId = "scrapeId" in eventData ? eventData.scrapeId : undefined;
    const delivery = this.attemptDelivery({
      event,
      webhookId: payload.webhookId,
      payload,
      scrapeId,
    });

    if (eventData.awaitWebhook) {
      const { result } = await delivery;
      if (result === null) {
        throw new Error("Webhook delivery did not complete");
      }
      return { attempted: true, ...result };
    }

    delivery.catch(() => {});
    return {
      attempted: true,
      delivered: false,
    };
  }

  /** Re-sends a stored terminal payload as a new redelivery attempt. */
  async redeliverPayload(
    payload: unknown,
    previous: WebhookDeliveryRecord,
  ): Promise<WebhookDeliveryRecord> {
    const { record } = await this.attemptDelivery({
      event: previous.event,
      webhookId: previous.webhookId,
      payload,
      previous,
      redeliver: true,
    });
    if (!record) {
      throw new Error("Webhook delivery history is not enabled");
    }
    return record;
  }

  private async attemptDelivery(input: {
    event: string;
    webhookId: string;
    payload: unknown;
    scrapeId?: string;
    previous?: WebhookDeliveryRecord;
    redeliver?: boolean;
  }): Promise<{
    result: Omit<WebhookSendResult, "attempted"> | null;
    record: WebhookDeliveryRecord | null;
  }> {
    const { event, payload, scrapeId, previous } = input;
    const history = service.modules.webhooks.deliveryHistory;
    if (!history || !isTerminalWebhookEvent(event)) {
      if (input.redeliver) {
        throw new Error("Webhook delivery history is not enabled");
      }
      return {
        result: await this.deliver(event, payload, scrapeId),
        record: null,
      };
    }

    const now = Date.now();
    let record: WebhookDeliveryRecord = {
      id: randomUUID(),
      webhookId: input.webhookId,
      teamId: this.context.teamId,
      jobId: this.context.jobId,
      event,
      url: this.config.url,
      status: "pending",
      redelivery: previous !== undefined,
      attempt: previous ? previous.attempt + 1 : 1,
      createdAt: now,
      expiresAt: now + config.WEBHOOK_DELIVERY_HISTORY_TTL_SECONDS * 1000,
      payload,
    };
    await this.saveHistoryRecord(history, record);
    try {
      const result = await this.deliver(event, payload, scrapeId);
      record = {
        ...record,
        status: result.delivered
          ? "delivered"
          : result.skipped
            ? "skipped"
            : "failed",
        statusCode: result.statusCode,
      };
      await this.saveHistoryRecord(history, record);
      return { result, record };
    } catch (error: unknown) {
      record = {
        ...record,
        status: "failed",
        statusCode: errorStatusCode(error),
        error: error instanceof Error ? error.message : String(error),
      };
      await this.saveHistoryRecord(history, record);
      if (input.redeliver) {
        return { result: null, record };
      }
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  private async saveHistoryRecord(
    history: WebhookDeliveryHistory,
    record: WebhookDeliveryRecord,
  ): Promise<void> {
    try {
      await history.save(record);
    } catch (error: unknown) {
      this.logger.warn("Failed to record webhook delivery history", {
        error,
        deliveryId: record.id,
      });
    }
  }

  private shouldSendEvent(event: WebhookEvent): boolean {
    if (config.DISABLE_WEBHOOK_DELIVERY) {
      return false;
    }

    return webhookEventMatchesFilter(this.config.events, event);
  }

  private async deliver(
    event: string,
    payload: unknown,
    scrapeId?: string,
  ): Promise<Omit<WebhookSendResult, "attempted">> {
    const webhookHost = new URL(this.config.url).hostname;
    if (isIPPrivate(webhookHost) && config.ALLOW_LOCAL_WEBHOOKS !== true) {
      this.logger.warn("Aborting webhook call to private IP address", {
        webhookHost,
      });
      return { delivered: false, skipped: true };
    }

    const timeoutMs = this.context.v0 ? 30_000 : 10_000;
    const ctx: WebhookContext = {
      teamId: this.context.teamId,
      zeroDataRetention: Boolean(this.context.zeroDataRetention),
    };
    const delivery: WebhookDelivery = {
      url: this.config.url,
      event,
      payload,
      headers: this.config.headers,
      jobId: this.context.jobId,
      scrapeId,
      timeoutMs,
    };

    const send = async (): Promise<WebhookResponse> => {
      const payloadString = JSON.stringify(payload);
      const headers = {
        "Content-Type": "application/json",
        ...this.config.headers,
      };

      if (this.secret) {
        const hmac = createHmac("sha256", this.secret);
        hmac.update(payloadString);
        headers["X-Firecrawl-Signature"] = `sha256=${hmac.digest("hex")}`;
      }

      const abortController = new AbortController();
      const timeoutHandle = setTimeout(() => {
        abortController.abort();
      }, timeoutMs);

      try {
        const res = await undici.fetch(this.config.url, {
          method: "POST",
          headers,
          body: payloadString,
          dispatcher: getSecureDispatcherNoCookies(),
          signal: abortController.signal,
        });

        if (!res.ok) {
          const error = new Error(
            `Unexpected response status: ${res.status}`,
          ) as Error & { status?: number };
          error.status = res.status;
          throw error;
        }

        return { ok: res.ok, status: res.status };
      } catch (error: unknown) {
        this.logger.error("Failed to send webhook", {
          error,
          webhookHost,
        });
        throw error;
      } finally {
        clearTimeout(timeoutHandle);
      }
    };

    return service.modules.webhooks.deliver(ctx, delivery, send);
  }

  get metadata(): Record<string, string> {
    return this.config.metadata || {};
  }
}
