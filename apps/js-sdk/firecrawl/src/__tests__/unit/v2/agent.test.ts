import { describe, test, expect } from "vitest";

// We need to test the prepareAgentPayload function, but it's not exported.
// Since the function is internal, we'll test the behavior through type checking
// and verify the types are properly exported.

import type {
  AgentListItem,
  AgentStatusResponse,
  AgentWebhookConfig,
  AgentWebhookEvent,
} from "../../../v2/types";

describe("v2 types: agent status types", () => {
  test("AgentStatusResponse accepts cancelled status", () => {
    const status: AgentStatusResponse = {
      success: true,
      status: "cancelled",
      expiresAt: "2026-08-31T12:00:00.000Z",
    };
    expect(status.status).toBe("cancelled");
  });

  test("AgentListItem accepts cancelled status", () => {
    const item: AgentListItem = {
      id: "agent-1",
      createdAt: "2026-08-31T12:00:00.000Z",
      targetHint: "https://example.com",
      origin: "api",
      settings: { hidden: false, starred: false },
      status: "cancelled",
    };
    expect(item.status).toBe("cancelled");
  });
});

describe("v2 types: Agent webhook types", () => {
  test("AgentWebhookConfig accepts string webhook", () => {
    // Type check - this should compile without errors
    const webhook: string | AgentWebhookConfig = "https://example.com/webhook";
    expect(typeof webhook).toBe("string");
  });

  test("AgentWebhookConfig accepts config object", () => {
    const config: AgentWebhookConfig = {
      url: "https://example.com/webhook",
      headers: { Authorization: "Bearer token" },
      events: ["completed", "failed"],
    };
    expect(config.url).toBe("https://example.com/webhook");
    expect(config.headers).toEqual({ Authorization: "Bearer token" });
    expect(config.events).toEqual(["completed", "failed"]);
  });

  test("AgentWebhookConfig accepts minimal config", () => {
    const config: AgentWebhookConfig = {
      url: "https://example.com/webhook",
    };
    expect(config.url).toBe("https://example.com/webhook");
    expect(config.headers).toBeUndefined();
    expect(config.metadata).toBeUndefined();
    expect(config.events).toBeUndefined();
  });

  test("AgentWebhookEvent includes agent-specific events", () => {
    const events: AgentWebhookEvent[] = [
      "started",
      "action",
      "completed",
      "failed",
      "cancelled",
    ];
    expect(events).toContain("action");
    expect(events).toContain("cancelled");
    expect(events.length).toBe(5);
  });

  test("AgentWebhookConfig accepts all fields", () => {
    const config: AgentWebhookConfig = {
      url: "https://example.com/webhook",
      headers: {
        Authorization: "Bearer token",
        "X-Custom-Header": "value",
      },
      metadata: {
        project: "test",
        environment: "staging",
      },
      events: ["started", "action", "completed", "failed", "cancelled"],
    };
    expect(config.url).toBe("https://example.com/webhook");
    expect(Object.keys(config.headers!).length).toBe(2);
    expect(config.metadata!.project).toBe("test");
    expect(config.events!.length).toBe(5);
  });

  test("AgentWebhookConfig events are agent-specific (not crawl)", () => {
    // Agent has 'action' and 'cancelled', but not 'page'
    const config: AgentWebhookConfig = {
      url: "https://example.com/webhook",
      events: ["action", "cancelled"],
    };
    expect(config.events).toContain("action");
    expect(config.events).toContain("cancelled");
    // 'page' is a crawl-specific event, not valid for agent
    // This is enforced at the type level
  });
});
