import { describe, expect, it, vi } from "vitest";
import {
  createWebhookDeliveryHistory,
  isTerminalWebhookEvent,
  MAX_DELIVERY_RECORDS_PER_TEAM,
} from "./history";
import type { WebhookDeliveryRedisClient } from "./history";
import type { WebhookDeliveryRecord } from "../../service";

function fakeRedis() {
  const values = new Map<string, string>();
  const zsets = new Map<string, Map<string, number>>();
  const zremrangebyrank = vi.fn(async () => 0);
  const client: WebhookDeliveryRedisClient = {
    async get(key) {
      return values.get(key) ?? null;
    },
    async set(key, value, ...args) {
      if (args.includes("NX") && values.has(key)) {
        return null;
      }
      values.set(key, String(value));
      return "OK";
    },
    async del(key) {
      return values.delete(key) ? 1 : 0;
    },
    async mget(...keys) {
      return keys.map(key => values.get(key) ?? null);
    },
    async zadd(key, score, member) {
      let zset = zsets.get(key);
      if (!zset) {
        zset = new Map();
        zsets.set(key, zset);
      }
      zset.set(member, score);
      return 1;
    },
    async zrevrange(key, start, stop) {
      const entries = [...(zsets.get(key) ?? new Map<string, number>())]
        .sort((a, b) => b[1] - a[1])
        .map(([member]) => member);
      const end = stop < 0 ? entries.length + stop + 1 : stop + 1;
      return entries.slice(start, end);
    },
    zremrangebyrank,
    async expire() {
      return 1;
    },
  };
  return { client, zremrangebyrank };
}

function record(
  overrides: Partial<WebhookDeliveryRecord> &
    Pick<WebhookDeliveryRecord, "id" | "teamId">,
): WebhookDeliveryRecord {
  const now = Date.now();
  return {
    webhookId: "webhook-1",
    jobId: "job-1",
    event: "crawl.completed",
    url: "https://hooks.example.com/hook",
    status: "failed",
    redelivery: false,
    attempt: 1,
    createdAt: now,
    expiresAt: now + 60_000,
    payload: { success: true },
    ...overrides,
  };
}

describe("webhook delivery history", () => {
  it("recognizes only the terminal webhook events in scope", () => {
    expect(isTerminalWebhookEvent("crawl.completed")).toBe(true);
    expect(isTerminalWebhookEvent("batch_scrape.completed")).toBe(true);
    expect(isTerminalWebhookEvent("crawl.page")).toBe(false);
    expect(isTerminalWebhookEvent("crawl.started")).toBe(false);
  });

  it("stores and reads records and lists a team's newest attempts", async () => {
    const { client, zremrangebyrank } = fakeRedis();
    const history = createWebhookDeliveryHistory({
      ttlSeconds: () => 600,
      client: async () => client,
    });

    await history.save(
      record({ id: "delivery-1", teamId: "team-1", createdAt: 1000 }),
    );
    await history.save(
      record({
        id: "delivery-2",
        teamId: "team-1",
        createdAt: 2000,
        status: "delivered",
      }),
    );
    await history.save(
      record({ id: "delivery-3", teamId: "team-1", createdAt: 3000 }),
    );
    await history.save(
      record({ id: "delivery-4", teamId: "team-2", createdAt: 4000 }),
    );

    const stored = await history.get("delivery-1");
    expect(stored).toMatchObject({ id: "delivery-1", teamId: "team-1" });
    await expect(history.get("missing")).resolves.toBeNull();

    const all = await history.list("team-1");
    expect(all.map(r => r.id)).toEqual([
      "delivery-3",
      "delivery-2",
      "delivery-1",
    ]);
    expect(await history.list("team-1", { limit: 2 })).toHaveLength(2);
    const failed = await history.list("team-1", { status: "failed" });
    expect(failed.map(r => r.id)).toEqual(["delivery-3", "delivery-1"]);
    expect(await history.list("team-2")).toHaveLength(1);

    expect(zremrangebyrank).toHaveBeenCalledWith(
      "webhook:deliveries:team-1",
      0,
      -(MAX_DELIVERY_RECORDS_PER_TEAM + 1),
    );
  });

  it("claims a redelivery once and releases it", async () => {
    const { client } = fakeRedis();
    const history = createWebhookDeliveryHistory({
      ttlSeconds: () => 600,
      client: async () => client,
    });

    await expect(history.claim("delivery-1")).resolves.toBe(true);
    await expect(history.claim("delivery-1")).resolves.toBe(false);
    await history.release("delivery-1");
    await expect(history.claim("delivery-1")).resolves.toBe(true);
  });

  it("is a no-op while retention is disabled", async () => {
    const { client } = fakeRedis();
    const history = createWebhookDeliveryHistory({
      ttlSeconds: () => 0,
      client: async () => client,
    });

    await history.save(record({ id: "delivery-1", teamId: "team-1" }));
    await expect(history.get("delivery-1")).resolves.toBeNull();
    await expect(history.list("team-1")).resolves.toEqual([]);
    await expect(history.claim("delivery-1")).resolves.toBe(false);
    await history.release("delivery-1");
  });
});
