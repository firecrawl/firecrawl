import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import express from "express";
import type { Request, Response } from "express";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { withStep } from "./request-steps";
import { startRequestWatchdog, trackRequest } from "./request-watchdog";

const JOB_ID = "0198c0de-0000-7000-8000-000000000001";

const reportSchema = z.object({
  reason: z.string(),
  inFlight: z.number(),
  requests: z.array(
    z.object({
      id: z.string().optional(),
      endpoint: z.string(),
      step: z.string(),
      responded: z.literal(true).optional(),
    }),
  ),
});

function blockMainThread(ms: number): void {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    // Busy on purpose.
  }
}

const serve = async (handler: (req: Request, res: Response) => void) => {
  const app = express();
  app.use(trackRequest);
  app.get("/crawl/:jobId", handler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => {
    server.once("listening", resolve);
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  return {
    get: () => fetch(`http://127.0.0.1:${port}/crawl/${JOB_ID}?q=private`),
    close: () => server.close(),
  };
};

describe("request watchdog", () => {
  let dir: string;
  let logPath: string;
  let logFd: number;
  let stop: (() => Promise<unknown>) | undefined;

  const start = (memoryBytes: number) => {
    stop = startRequestWatchdog({
      tickMs: 50,
      stallMs: 300,
      memoryBytes,
      logFd,
    });
  };
  const reports = () =>
    readFileSync(logPath, "utf8")
      .split("\n")
      .filter(line => line !== "")
      .map(line => reportSchema.parse(JSON.parse(line)));

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "request-watchdog-"));
    logPath = path.join(dir, "log");
    logFd = openSync(logPath, "a");
  });

  afterEach(async () => {
    await stop?.();
    stop = undefined;
    closeSync(logFd);
    rmSync(dir, { recursive: true, force: true });
  });

  it("logs the request that blocks the main thread while it is blocked", async () => {
    start(Number.MAX_SAFE_INTEGER);
    await sleep(500);
    let whileBlocked: ReturnType<typeof reports> = [];
    const server = await serve((_req, res) => {
      void withStep("slow.step", () => {
        blockMainThread(1500);
        whileBlocked = reports();
      }).then(() => res.json({ success: true }));
    });

    await (await server.get()).json();
    server.close();

    expect(whileBlocked).toEqual([
      {
        reason: "main thread stalled",
        inFlight: 1,
        requests: [
          { id: JOB_ID, endpoint: "GET /crawl/:jobId", step: "slow.step" },
        ],
      },
    ]);
    expect(readFileSync(logPath, "utf8")).not.toContain("private");
  });

  it("logs high memory once while it stays level", async () => {
    start(1);
    const server = await serve((_req, res) => {
      res.json({ success: true });
    });
    await (await server.get()).json();
    await sleep(1000);
    server.close();

    const logged = reports();
    expect(logged).toHaveLength(1);
    expect(logged[0].reason).toBe("high memory");
  });

  it("stays quiet while the main thread is responsive", async () => {
    start(Number.MAX_SAFE_INTEGER);
    await sleep(800);
    expect(readFileSync(logPath, "utf8")).toBe("");
  });
});
