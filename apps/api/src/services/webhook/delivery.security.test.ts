import type dns from "node:dns";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  lookup: vi.fn<(hostname: string) => Promise<Array<dns.LookupAddress>>>(),
}));

vi.mock("node:dns", async importOriginal => {
  const actual = await importOriginal<{ default: typeof dns }>();
  return {
    ...actual,
    default: {
      ...actual.default,
      promises: { ...actual.default.promises, lookup: mocks.lookup },
    },
  };
});

vi.mock("../../lib/logger", () => {
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => logger,
  };
  return { logger };
});

import { config } from "../../config";
import { defaultModules } from "../../service";
import type { CoreParts } from "../../service";
import { testService, withService } from "../../service/testing";
import { createWebhookSender } from "./index";
import { WebhookEvent } from "./types";

const parts: CoreParts = { core: { name: "core" }, logger: { error: vi.fn() } };
const originalAllowLocal = config.ALLOW_LOCAL_WEBHOOKS;

beforeEach(() => {
  config.ALLOW_LOCAL_WEBHOOKS = undefined;
  mocks.lookup.mockReset();
});

afterEach(() => {
  config.ALLOW_LOCAL_WEBHOOKS = originalAllowLocal;
});

async function send(url: string) {
  const deliver = vi.fn(async () => ({ delivered: true }));
  const result = await withService(
    testService(defaultModules(), parts, {
      webhooks: { signingSecret: async () => undefined, deliver },
    }),
    async () => {
      const sender = await createWebhookSender({
        teamId: "team-1",
        jobId: "job-1",
        webhook: { url, headers: {}, metadata: {}, events: ["completed"] },
        v0: false,
      });
      return sender?.send(WebhookEvent.CRAWL_COMPLETED, {
        success: true,
        data: [],
        awaitWebhook: true,
      });
    },
  );
  return { result, deliver };
}

it.each([
  "http://[::1]/hook",
  "http://169.254.169.254/hook",
  "http://0xa9fea9fe/hook",
  "http://[::ffff:a9fe:a9fe]/hook",
  "http://metadata.google.internal/hook",
  "http://localhost./hook",
])("skips a stored webhook to %s without resolving it", async url => {
  const { result, deliver } = await send(url);
  expect(result).toMatchObject({ delivered: false, skipped: true });
  expect(deliver).not.toHaveBeenCalled();
  expect(mocks.lookup).not.toHaveBeenCalled();
});

it.each(["10.0.0.1", "169.254.169.254", "::ffff:127.0.0.1"])(
  "skips a webhook whose DNS answer is %s",
  async address => {
    mocks.lookup.mockResolvedValue([
      { address, family: address.includes(":") ? 6 : 4 },
    ]);
    const { result, deliver } = await send(
      "https://169.254.169.254.nip.io/hook",
    );
    expect(result).toMatchObject({ delivered: false, skipped: true });
    expect(deliver).not.toHaveBeenCalled();
  },
);

it("skips a webhook when any DNS answer is private", async () => {
  mocks.lookup.mockResolvedValue([
    { address: "8.8.8.8", family: 4 },
    { address: "10.0.0.1", family: 4 },
  ]);
  const { result, deliver } = await send("https://mixed.example/hook");
  expect(result).toMatchObject({ delivered: false, skipped: true });
  expect(deliver).not.toHaveBeenCalled();
});

it("leaves an unresolvable name to the delivery connection", async () => {
  mocks.lookup.mockRejectedValue(new Error("ENOTFOUND"));
  const { result, deliver } = await send("https://missing.example/hook");
  expect(result).toMatchObject({ delivered: true });
  expect(deliver).toHaveBeenCalledOnce();
});

it("delivers a webhook whose DNS answer is public", async () => {
  mocks.lookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
  const { result, deliver } = await send("https://public.example/hook");
  expect(result).toMatchObject({ delivered: true });
  expect(deliver).toHaveBeenCalledOnce();
});

it("honors the deployment override for local webhooks", async () => {
  config.ALLOW_LOCAL_WEBHOOKS = true;
  const { result, deliver } = await send("http://[::1]/hook");
  expect(result).toMatchObject({ delivered: true });
  expect(deliver).toHaveBeenCalledOnce();
  expect(mocks.lookup).not.toHaveBeenCalled();
});
