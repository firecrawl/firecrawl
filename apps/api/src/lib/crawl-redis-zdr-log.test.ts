import { Writable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLogger, format, transports } from "winston";
import { z } from "zod";
import { baseScrapeOptions } from "../controllers/v2/types";
import type { StoredCrawl } from "./crawl-redis";
import { lockURL, lockURLs } from "./crawl-redis";

const failure = vi.hoisted(() => ({ mode: "reject" }));

vi.mock("./crawl-state-store", () => {
  const failingRedis = {
    pipeline: () => ({
      sadd() {},
      expire() {},
      length: 0,
      exec: async (): Promise<Array<[Error | null, unknown]>> => {
        if (failure.mode === "reject") {
          throw new Error("redis down");
        }
        return [[new Error("command failed"), null]];
      },
    }),
  };
  return {
    crawlStateStore: async () => failingRedis,
    crawlStateStores: () => [failingRedis],
  };
});

const logLineSchema = z.object({
  level: z.string(),
  zeroDataRetention: z.boolean().optional(),
});

function capturingLogger() {
  const lines: Array<z.infer<typeof logLineSchema>> = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(logLineSchema.parse(JSON.parse(chunk.toString())));
      callback();
    },
  });
  const logger = createLogger({
    format: format.json(),
    transports: [new transports.Stream({ stream })],
  });
  return { logger, lines };
}

const crawl = (zeroDataRetention: boolean): StoredCrawl => ({
  team_id: "team",
  createdAt: 0,
  crawlerOptions: {},
  scrapeOptions: baseScrapeOptions.parse({}),
  internalOptions: { teamId: "team", orgId: null, zeroDataRetention },
  zeroDataRetention,
});

describe.each([
  { mode: "reject", zeroDataRetention: true },
  { mode: "reject", zeroDataRetention: false },
  { mode: "command-error", zeroDataRetention: true },
  { mode: "command-error", zeroDataRetention: false },
])(
  "URL lock failure logs ($mode) carry zeroDataRetention=$zeroDataRetention",
  ({ mode, zeroDataRetention }) => {
    beforeEach(() => {
      failure.mode = mode;
    });

    it("lockURL", async () => {
      const { logger, lines } = capturingLogger();
      await expect(
        lockURL(
          "crawl-1",
          crawl(zeroDataRetention),
          "https://example.com/a",
          logger,
        ),
      ).rejects.toThrow();
      const failures = lines.filter(x => x.level === "error");
      expect(failures.length).toBeGreaterThan(0);
      for (const line of failures) {
        expect(line.zeroDataRetention).toBe(zeroDataRetention);
      }
    });

    it("lockURLs", async () => {
      const { logger, lines } = capturingLogger();
      await expect(
        lockURLs(
          "crawl-1",
          crawl(zeroDataRetention),
          ["https://example.com/a"],
          logger,
        ),
      ).rejects.toThrow();
      const failures = lines.filter(x => x.level === "error");
      expect(failures.length).toBeGreaterThan(0);
      for (const line of failures) {
        expect(line.zeroDataRetention).toBe(zeroDataRetention);
      }
    });
  },
);
