import { z } from "zod";
import type {
  WebhookDeliveryHistory,
  WebhookDeliveryRecord,
  WebhookDeliveryStatus,
} from "../../service/modules";

/** Terminal events whose failed deliveries can be inspected and redelivered. */
const TERMINAL_WEBHOOK_EVENTS = new Set([
  "crawl.completed",
  "batch_scrape.completed",
]);

export function isTerminalWebhookEvent(event: string): boolean {
  return TERMINAL_WEBHOOK_EVENTS.has(event);
}

export const MAX_DELIVERY_RECORDS_PER_TEAM = 100;
export const DEFAULT_DELIVERY_LIST_LIMIT = 20;
// Long enough to cover a redelivery attempt's HTTP timeout.
const REDELIVERY_CLAIM_TTL_SECONDS = 60;

/** The Redis commands the history store uses. */
export interface WebhookDeliveryRedisClient {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    mode: "EX",
    ttlSeconds: number,
    flag?: "NX",
  ): Promise<"OK" | null>;
  del(key: string): Promise<number>;
  mget(...keys: Array<string>): Promise<Array<string | null>>;
  zadd(key: string, score: number, member: string): Promise<number>;
  zrevrange(key: string, start: number, stop: number): Promise<Array<string>>;
  zremrangebyrank(key: string, start: number, stop: number): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

export interface WebhookDeliveryHistoryOptions {
  /** Retention in seconds; 0 or less disables the store. Resolved per call. */
  ttlSeconds: () => Promise<number> | number;
  client: () => Promise<WebhookDeliveryRedisClient>;
  maxRecordsPerTeam?: number;
}

const recordKey = (id: string) => `webhook:delivery:${id}`;
const teamKey = (teamId: string) => `webhook:deliveries:${teamId}`;
const claimKey = (id: string) => `webhook:delivery-claim:${id}`;

const webhookDeliveryRecordSchema = z.looseObject({
  id: z.string(),
  webhookId: z.string(),
  teamId: z.string(),
  jobId: z.string(),
  event: z.string(),
  url: z.string(),
  status: z.enum(["pending", "delivered", "failed", "skipped"]),
  statusCode: z.number().optional(),
  error: z.string().optional(),
  redelivery: z.boolean(),
  attempt: z.number(),
  createdAt: z.number(),
  expiresAt: z.number(),
  payload: z.unknown(),
});

function parseRecord(raw: string | null): WebhookDeliveryRecord | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = webhookDeliveryRecordSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function clampLimit(limit: number | undefined, max: number): number {
  const value = Math.trunc(limit ?? DEFAULT_DELIVERY_LIST_LIMIT);
  return Math.min(Math.max(Number.isFinite(value) ? value : max, 1), max);
}

/**
 * Redis-backed delivery history: one expiring JSON record per attempt and a
 * per-team index of the newest attempts. Disabled while the configured
 * retention is 0, so payloads are only stored when an operator opts in.
 */
export function createWebhookDeliveryHistory(
  options: WebhookDeliveryHistoryOptions,
): WebhookDeliveryHistory {
  const maxRecords = options.maxRecordsPerTeam ?? MAX_DELIVERY_RECORDS_PER_TEAM;
  const ttlSeconds = () => options.ttlSeconds();

  return {
    async save(record: WebhookDeliveryRecord): Promise<void> {
      const ttl = await ttlSeconds();
      if (ttl <= 0) {
        return;
      }
      const remainingSeconds = Math.max(
        1,
        Math.ceil((record.expiresAt - Date.now()) / 1000),
      );
      const client = await options.client();
      await client.set(
        recordKey(record.id),
        JSON.stringify(record),
        "EX",
        Math.min(ttl, remainingSeconds),
      );
      await client.zadd(teamKey(record.teamId), record.createdAt, record.id);
      await client.zremrangebyrank(
        teamKey(record.teamId),
        0,
        -(maxRecords + 1),
      );
      await client.expire(teamKey(record.teamId), ttl);
    },

    async get(id: string): Promise<WebhookDeliveryRecord | null> {
      if ((await ttlSeconds()) <= 0) {
        return null;
      }
      const client = await options.client();
      return parseRecord(await client.get(recordKey(id)));
    },

    async list(
      teamId: string,
      listOptions: {
        limit?: number;
        status?: WebhookDeliveryStatus;
      } = {},
    ): Promise<Array<WebhookDeliveryRecord>> {
      if ((await ttlSeconds()) <= 0) {
        return [];
      }
      const limit = clampLimit(listOptions.limit, maxRecords);
      const client = await options.client();
      const ids = await client.zrevrange(teamKey(teamId), 0, maxRecords - 1);
      if (ids.length === 0) {
        return [];
      }
      const raw = await client.mget(...ids.map(recordKey));
      const records = raw
        .map(parseRecord)
        .filter(
          (record): record is WebhookDeliveryRecord =>
            record !== null && record.teamId === teamId,
        );
      const filtered = listOptions.status
        ? records.filter(record => record.status === listOptions.status)
        : records;
      return filtered.slice(0, limit);
    },

    async claim(id: string): Promise<boolean> {
      if ((await ttlSeconds()) <= 0) {
        return false;
      }
      const client = await options.client();
      const result = await client.set(
        claimKey(id),
        "1",
        "EX",
        REDELIVERY_CLAIM_TTL_SECONDS,
        "NX",
      );
      return result === "OK";
    },

    async release(id: string): Promise<void> {
      if ((await ttlSeconds()) <= 0) {
        return;
      }
      const client = await options.client();
      await client.del(claimKey(id));
    },
  };
}
