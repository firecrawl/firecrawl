import { afterEach, describe, expect, it, vi } from "vitest";

import type { HttpClient } from "../../../v2/utils/httpClient";
import { Watcher } from "../../../v2/watcher";

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];

  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  binaryType = "";
  closed = false;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.();
  }

  sendMessage(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }
}

const http = {
  getApiUrl: () => "https://api.firecrawl.dev",
  getApiKey: () => "fc-key",
} as unknown as HttpClient;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  FakeWebSocket.instances = [];
});

describe("v2 Watcher timeout", () => {
  it("emits an error when the websocket stays quiet past the timeout", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWebSocket);

    const watcher = new Watcher(http, "job-1", { timeout: 5 });
    const errors: unknown[] = [];
    watcher.on("error", (payload) => errors.push(payload));

    const done = watcher.start();
    await vi.advanceTimersByTimeAsync(4999);
    expect(errors).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    await done;

    expect(errors).toEqual([
      { status: "failed", data: [], error: "Watcher timeout", id: "job-1" },
    ]);
    expect(FakeWebSocket.instances[0]?.closed).toBe(true);
  });

  it("clears the timeout once a done message completes the watcher", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWebSocket);

    const watcher = new Watcher(http, "job-1", { timeout: 5 });
    const errors: unknown[] = [];
    const doneEvents: unknown[] = [];
    watcher.on("error", (payload) => errors.push(payload));
    watcher.on("done", (payload) => doneEvents.push(payload));

    const done = watcher.start();
    FakeWebSocket.instances[0]?.sendMessage({
      type: "done",
      data: { status: "completed", data: [{ markdown: "ok" }] },
    });
    await done;

    await vi.advanceTimersByTimeAsync(6000);
    expect(errors).toEqual([]);
    expect(doneEvents).toHaveLength(1);
  });
});
