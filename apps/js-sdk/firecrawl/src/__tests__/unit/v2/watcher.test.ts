import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { HttpClient } from "../../../v2/utils/httpClient";
import { Watcher } from "../../../v2/watcher";

type DoneEvent = {
  status: string;
  data: unknown[];
  id: string;
  total?: number;
  completed?: number;
  creditsUsed?: number;
};

class FakeWebSocket {
  static latest: FakeWebSocket | undefined;

  binaryType = "blob";
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(_url: string, _protocols?: string | string[]) {
    FakeWebSocket.latest = this;
  }

  close(): void {}
}

const originalWebSocket = globalThis.WebSocket;

function deliver(body: unknown) {
  const socket = FakeWebSocket.latest;
  if (!socket?.onmessage) throw new Error("watcher socket is not open");
  socket.onmessage({ data: JSON.stringify(body) });
}

async function openWatcher(jobId = "job-1") {
  const http = new HttpClient({ apiKey: "fc-test", apiUrl: "https://api.firecrawl.dev" });
  const watcher = new Watcher(http, jobId);
  const done: DoneEvent[] = [];
  const snapshots: string[] = [];
  watcher.on("done", (event: DoneEvent) => {
    done.push(event);
  });
  watcher.on("snapshot", (event: { status: string }) => {
    snapshots.push(event.status);
  });
  const started = watcher.start();
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { watcher, done, snapshots, started };
}

describe("v2 watcher done frame status", () => {
  beforeEach(() => {
    FakeWebSocket.latest = undefined;
    (globalThis as { WebSocket?: unknown }).WebSocket = FakeWebSocket;
  });

  afterEach(() => {
    (globalThis as { WebSocket?: unknown }).WebSocket = originalWebSocket;
  });

  test("emits cancelled when the done payload carries that status", async () => {
    const { done, started } = await openWatcher();
    deliver({
      type: "done",
      data: { status: "cancelled", data: [], total: 4, completed: 1, creditsUsed: 2 },
    });
    await started;
    expect(done).toEqual([
      { status: "cancelled", data: [], id: "job-1", total: 4, completed: 1, creditsUsed: 2 },
    ]);
  });

  test("emits failed when the done frame itself carries that status", async () => {
    const { done, started } = await openWatcher();
    deliver({ type: "done", status: "failed", total: 3, completed: 3, creditsUsed: 1 });
    await started;
    expect(done).toEqual([
      { status: "failed", data: [], id: "job-1", total: 3, completed: 3, creditsUsed: 1 },
    ]);
  });

  test("preserves a cancelled snapshot when a bare done frame follows", async () => {
    const { done, snapshots, started } = await openWatcher();
    deliver({ status: "cancelled", total: 2, completed: 1, creditsUsed: 1 });
    deliver({ type: "done" });
    await started;
    expect(snapshots).toEqual(["cancelled"]);
    expect(done.map((event) => event.status)).toEqual(["cancelled", "cancelled"]);
  });

  test("preserves a failed snapshot when a bare done frame follows", async () => {
    const { done, snapshots, started } = await openWatcher();
    deliver({ status: "failed", total: 5, completed: 2, creditsUsed: 2 });
    deliver({ type: "done" });
    await started;
    expect(snapshots).toEqual(["failed"]);
    expect(done.map((event) => event.status)).toEqual(["failed", "failed"]);
  });

  test("preserves a failed catchup when a bare done frame follows", async () => {
    const { done, snapshots, started } = await openWatcher();
    deliver({ type: "catchup", data: { status: "failed", data: [], total: 5, completed: 2 } });
    deliver({ type: "done" });
    await started;
    expect(snapshots).toEqual(["failed"]);
    expect(done.map((event) => event.status)).toEqual(["failed", "failed"]);
  });

  test("keeps a prior failed snapshot when the done frame status is not a job status", async () => {
    const { done, started } = await openWatcher();
    deliver({ status: "failed", total: 1, completed: 0 });
    deliver({ type: "done", status: "nope" });
    await started;
    expect(done.map((event) => event.status)).toEqual(["failed", "failed"]);
  });

  test("emits completed for a bare done frame after a scraping snapshot", async () => {
    const { done, snapshots, started } = await openWatcher();
    deliver({ status: "scraping", total: 2, completed: 1 });
    deliver({ type: "done", total: 2, completed: 2, creditsUsed: 2 });
    await started;
    expect(snapshots).toEqual(["scraping"]);
    expect(done).toEqual([
      { status: "completed", data: [], id: "job-1", total: 2, completed: 2, creditsUsed: 2 },
    ]);
  });

  test("emits completed for a bare done frame with no prior snapshot", async () => {
    const { done, started } = await openWatcher();
    deliver({ type: "done" });
    await started;
    expect(done).toEqual([
      {
        status: "completed",
        data: [],
        id: "job-1",
        total: undefined,
        completed: undefined,
        creditsUsed: undefined,
      },
    ]);
  });
});
