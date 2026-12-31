import { createHmac } from "node:crypto";
import express from "express";
import request from "supertest";
import type undici from "undici";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  getSecureDispatcherNoCookies,
  isIPPrivate,
} from "../../scraper/scrapeURL/engines/utils/safeFetch";
import type {
  WebhookDeliveryHistory,
  WebhookDeliveryRecord,
} from "../../service";

type SafeFetchModule = {
  getSecureDispatcherNoCookies: typeof getSecureDispatcherNoCookies;
  isIPPrivate: typeof isIPPrivate;
};

type MockFetchInit = {
  method: string;
  headers: Record<string, string>;
  body: string;
  dispatcher: unknown;
  signal: AbortSignal;
};

interface MockLogger {
  info: ReturnType<typeof vi.fn>;
  warn: ReturnType<typeof vi.fn>;
  error: ReturnType<typeof vi.fn>;
  debug: ReturnType<typeof vi.fn>;
  child: () => MockLogger;
}

const mocks = vi.hoisted(() => ({
  fetch:
    vi.fn<
      (
        url: string,
        init: MockFetchInit,
      ) => Promise<{ ok: boolean; status: number }>
    >(),
  dispatcher: {},
}));

vi.mock("undici", async importOriginal => {
  const actual = await importOriginal<typeof undici>();
  return {
    ...actual,
    default: { ...actual, fetch: mocks.fetch },
    fetch: mocks.fetch,
  };
});

vi.mock(
  "../../scraper/scrapeURL/engines/utils/safeFetch",
  async importOriginal => {
    const actual = await importOriginal<SafeFetchModule>();
    return {
      ...actual,
      getSecureDispatcherNoCookies: () => mocks.dispatcher,
    };
  },
);

vi.mock("../../lib/logger", () => {
  const mk = (): MockLogger => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => mk(),
  });
  return { logger: mk() };
});

import { config } from "../../config";
import { defaultModules, directWebhooks } from "../../service";
import type { CoreParts } from "../../service";
import { testService, withService } from "../../service/testing";
import {
  listWebhookDeliveriesController,
  redeliverWebhookDeliveryController,
} from "../../controllers/v2/webhook-deliveries";
import { createWebhookSender, WebhookEvent } from "./index";
import { redeliverTerminalDelivery } from "./redelivery";

const parts: CoreParts = { core: { name: "core" }, logger: { error: vi.fn() } };

function memoryHistory(): WebhookDeliveryHistory & {
  records: Map<string, WebhookDeliveryRecord>;
} {
  const records = new Map<string, WebhookDeliveryRecord>();
  const claims = new Set<string>();
  return {
    records,
    async save(record) {
      records.set(record.id, record);
    },
    async get(id) {
      return records.get(id) ?? null;
    },
    async list(teamId, options = {}) {
      const teamRecords = [...records.values()]
        .filter(record => record.teamId === teamId)
        .sort((a, b) => b.createdAt - a.createdAt);
      const filtered = options.status
        ? teamRecords.filter(record => record.status === options.status)
        : teamRecords;
      return filtered.slice(0, options.limit ?? 20);
    },
    async claim(id) {
      if (claims.has(id)) {
        return false;
      }
      claims.add(id);
      return true;
    },
    async release(id) {
      claims.delete(id);
    },
  };
}

function storedRecord(
  overrides: Partial<WebhookDeliveryRecord> &
    Pick<WebhookDeliveryRecord, "id" | "teamId">,
): WebhookDeliveryRecord {
  const now = Date.now();
  return {
    webhookId: "webhook-1",
    jobId: "crawl-1",
    event: WebhookEvent.CRAWL_COMPLETED,
    url: "https://hooks.example.com/events",
    status: "failed",
    redelivery: false,
    attempt: 1,
    createdAt: now,
    expiresAt: now + 60_000,
    payload: {
      success: true,
      type: WebhookEvent.CRAWL_COMPLETED,
      data: [],
      webhookId: "webhook-1",
    },
    ...overrides,
  };
}

async function sendTerminal(
  teamId = "team-1",
  jobId = "crawl-1",
  headers: Record<string, string> = {},
) {
  const sender = await createWebhookSender({
    teamId,
    jobId,
    webhook: {
      url: "https://hooks.example.com/events",
      headers,
      metadata: {},
      events: ["page", "completed"],
    },
    v0: false,
  });
  expect(sender).not.toBeNull();
  return sender!.send(WebhookEvent.CRAWL_COMPLETED, {
    success: true,
    data: [],
    awaitWebhook: true,
  });
}

describe("terminal webhook redelivery", () => {
  const originalTtl = config.WEBHOOK_DELIVERY_HISTORY_TTL_SECONDS;
  const originalDisable = config.DISABLE_WEBHOOK_DELIVERY;
  const originalAllowLocal = config.ALLOW_LOCAL_WEBHOOKS;
  let secret = "current-secret";

  beforeEach(() => {
    mocks.fetch.mockReset();
    secret = "current-secret";
    config.WEBHOOK_DELIVERY_HISTORY_TTL_SECONDS = 3600;
    config.DISABLE_WEBHOOK_DELIVERY = undefined;
    config.ALLOW_LOCAL_WEBHOOKS = undefined;
  });

  afterEach(() => {
    config.WEBHOOK_DELIVERY_HISTORY_TTL_SECONDS = originalTtl;
    config.DISABLE_WEBHOOK_DELIVERY = originalDisable;
    config.ALLOW_LOCAL_WEBHOOKS = originalAllowLocal;
  });

  function serviceWith(history: WebhookDeliveryHistory) {
    return testService(defaultModules(), parts, {
      webhooks: directWebhooks({
        secret: () => secret,
        deliveryHistory: history,
      }),
    });
  }

  it("records a failed terminal delivery and redelivers the same body to the same destination", async () => {
    const history = memoryHistory();
    mocks.fetch.mockResolvedValueOnce({ ok: false, status: 503 });

    await withService(serviceWith(history), async () => {
      await expect(
        sendTerminal("team-1", "crawl-1", {
          Authorization: "Bearer header-secret",
        }),
      ).rejects.toMatchObject({ status: 503 });

      const [failed] = [...history.records.values()];
      expect(failed).toMatchObject({
        teamId: "team-1",
        jobId: "crawl-1",
        event: WebhookEvent.CRAWL_COMPLETED,
        url: "https://hooks.example.com/events",
        status: "failed",
        statusCode: 503,
        attempt: 1,
        redelivery: false,
      });
      const [firstUrl, firstInit] = mocks.fetch.mock.calls[0];
      expect(firstUrl).toBe("https://hooks.example.com/events");
      const sentPayload = JSON.parse(firstInit.body);
      expect(failed.payload).toEqual(sentPayload);
      expect(failed.webhookId).toBe(sentPayload.webhookId);
      const serialized = JSON.stringify(failed);
      expect(serialized).not.toContain("header-secret");
      expect(serialized).not.toContain("current-secret");

      secret = "rotated-secret";
      mocks.fetch.mockResolvedValueOnce({ ok: true, status: 200 });
      const result = await redeliverTerminalDelivery({
        teamId: "team-1",
        deliveryId: failed.id,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.record).toMatchObject({
        webhookId: failed.webhookId,
        status: "delivered",
        statusCode: 200,
        attempt: 2,
        redelivery: true,
      });
      expect(result.record.id).not.toBe(failed.id);
      expect(mocks.fetch).toHaveBeenCalledTimes(2);
      const [secondUrl, secondInit] = mocks.fetch.mock.calls[1];
      expect(secondUrl).toBe(firstUrl);
      expect(secondInit.body).toBe(firstInit.body);
      const expectedSignature = createHmac("sha256", "rotated-secret")
        .update(secondInit.body)
        .digest("hex");
      expect(secondInit.headers["X-Firecrawl-Signature"]).toBe(
        `sha256=${expectedSignature}`,
      );

      await expect(
        history.list("team-1", { status: "failed" }),
      ).resolves.toHaveLength(1);
      await expect(history.list("team-1")).resolves.toHaveLength(2);
    });
  });

  it("rejects redelivery for unknown, foreign, expired, in-flight, and non-failed records", async () => {
    const history = memoryHistory();
    await withService(serviceWith(history), async () => {
      const base = { createdAt: Date.now(), expiresAt: Date.now() + 60_000 };

      await expect(
        redeliverTerminalDelivery({ teamId: "team-1", deliveryId: "missing" }),
      ).resolves.toMatchObject({ ok: false, status: 404 });

      await history.save(
        storedRecord({ id: "foreign", teamId: "team-other", ...base }),
      );
      await expect(
        redeliverTerminalDelivery({ teamId: "team-1", deliveryId: "foreign" }),
      ).resolves.toMatchObject({ ok: false, status: 404 });

      await history.save(
        storedRecord({
          id: "delivered",
          teamId: "team-1",
          ...base,
          status: "delivered",
        }),
      );
      await expect(
        redeliverTerminalDelivery({
          teamId: "team-1",
          deliveryId: "delivered",
        }),
      ).resolves.toMatchObject({ ok: false, status: 409 });

      await history.save(
        storedRecord({
          id: "pending",
          teamId: "team-1",
          ...base,
          status: "pending",
        }),
      );
      await expect(
        redeliverTerminalDelivery({ teamId: "team-1", deliveryId: "pending" }),
      ).resolves.toMatchObject({ ok: false, status: 409 });

      await history.save(
        storedRecord({
          id: "expired",
          teamId: "team-1",
          createdAt: Date.now() - 120_000,
          expiresAt: Date.now() - 1,
        }),
      );
      await expect(
        redeliverTerminalDelivery({ teamId: "team-1", deliveryId: "expired" }),
      ).resolves.toMatchObject({ ok: false, status: 410 });

      await history.save(
        storedRecord({
          id: "skipped",
          teamId: "team-1",
          ...base,
          status: "skipped",
        }),
      );
      await expect(
        redeliverTerminalDelivery({ teamId: "team-1", deliveryId: "skipped" }),
      ).resolves.toMatchObject({ ok: false, status: 409 });

      await history.save(
        storedRecord({ id: "claimed", teamId: "team-1", ...base }),
      );
      await history.claim("claimed");
      await expect(
        redeliverTerminalDelivery({ teamId: "team-1", deliveryId: "claimed" }),
      ).resolves.toMatchObject({ ok: false, status: 409 });
      await history.release("claimed");

      expect(mocks.fetch).not.toHaveBeenCalled();
    });
  });

  it("rate limits redelivery requests per team", async () => {
    const history = memoryHistory();
    mocks.fetch.mockResolvedValue({ ok: false, status: 503 });

    await withService(serviceWith(history), async () => {
      const now = Date.now();
      for (let i = 0; i < 11; i++) {
        await history.save(
          storedRecord({
            id: `rate-${i}`,
            teamId: "rate-team",
            webhookId: `webhook-${i}`,
            createdAt: now + i,
            expiresAt: now + 60_000,
          }),
        );
      }

      for (let i = 0; i < 10; i++) {
        const result = await redeliverTerminalDelivery({
          teamId: "rate-team",
          deliveryId: `rate-${i}`,
        });
        expect(result.ok).toBe(true);
      }
      await expect(
        redeliverTerminalDelivery({
          teamId: "rate-team",
          deliveryId: "rate-10",
        }),
      ).resolves.toMatchObject({ ok: false, status: 429 });
    });
  });

  it("does not persist non-terminal events", async () => {
    const history = memoryHistory();
    mocks.fetch.mockResolvedValue({ ok: true, status: 200 });

    await withService(serviceWith(history), async () => {
      const sender = await createWebhookSender({
        teamId: "team-1",
        jobId: "crawl-1",
        webhook: {
          url: "https://hooks.example.com/events",
          headers: {},
          metadata: {},
          events: ["page", "completed"],
        },
        v0: false,
      });
      await sender!.send(WebhookEvent.CRAWL_PAGE, {
        success: true,
        data: [],
        scrapeId: "scrape-1",
        awaitWebhook: true,
      });
      expect(history.records.size).toBe(0);
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
    });
  });

  it("lists records and redelivers them through the v2 controller", async () => {
    const history = memoryHistory();
    const now = Date.now();
    await history.save(
      storedRecord({
        id: "failed-1",
        teamId: "team-1",
        createdAt: now,
        expiresAt: now + 60_000,
      }),
    );
    await history.save(
      storedRecord({
        id: "ok-1",
        teamId: "team-1",
        createdAt: now + 1,
        expiresAt: now + 60_000,
        status: "delivered",
      }),
    );
    mocks.fetch.mockResolvedValue({ ok: true, status: 200 });

    const app = express();
    app.use(express.json());
    app.get("/webhooks/deliveries", (req, res) => {
      const authed = Object.assign(req, { auth: { team_id: "team-1" } });
      return listWebhookDeliveriesController(authed, res);
    });
    app.post("/webhooks/deliveries/:deliveryId/redeliver", (req, res) => {
      const authed = Object.assign(req, { auth: { team_id: "team-1" } });
      return redeliverWebhookDeliveryController(authed, res);
    });

    await withService(serviceWith(history), async () => {
      const listed = await request(app).get(
        "/webhooks/deliveries?status=failed",
      );
      expect(listed.status).toBe(200);
      expect(listed.body.deliveries).toHaveLength(1);
      expect(listed.body.deliveries[0]).toMatchObject({
        id: "failed-1",
        status: "failed",
      });
      expect(listed.body.deliveries[0]).not.toHaveProperty("payload");
      expect(listed.body.deliveries[0]).not.toHaveProperty("teamId");

      const redelivered = await request(app).post(
        "/webhooks/deliveries/failed-1/redeliver",
      );
      expect(redelivered.status).toBe(200);
      expect(redelivered.body.success).toBe(true);
      expect(redelivered.body.delivery).toMatchObject({
        status: "delivered",
        attempt: 2,
        redelivery: true,
      });
      expect(redelivered.body.delivery).not.toHaveProperty("payload");

      const missing = await request(app).post(
        "/webhooks/deliveries/missing/redeliver",
      );
      expect(missing.status).toBe(404);
    });
  });
});
