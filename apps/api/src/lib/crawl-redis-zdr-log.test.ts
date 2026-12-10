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
  { mode: "reject", parent: false, stored: true, expected: true },
  { mode: "reject", parent: false, stored: false, expected: false },
  { mode: "reject", parent: true, stored: false, expected: true },
  { mode: "command-error", parent: false, stored: true, expected: true },
  { mode: "command-error", parent: false, stored: false, expected: false },
  { mode: "command-error", parent: true, stored: false, expected: true },
])(
  "URL lock failure logs ($mode, ZDR caller=$parent, ZDR crawl=$stored)",
  ({ mode, parent, stored, expected }) => {
    beforeEach(() => {
      failure.mode = mode;
    });

    async function failureLines(
      lock: (
        logger: ReturnType<typeof capturingLogger>["logger"],
      ) => Promise<boolean>,
    ) {
      const { logger, lines } = capturingLogger();
      await expect(
        lock(parent ? logger.child({ zeroDataRetention: true }) : logger),
      ).rejects.toThrow();
      const failures = lines.filter(x => x.level === "error");
      expect(failures.length).toBeGreaterThan(0);
      return failures;
    }

    it("lockURL", async () => {
      const failures = await failureLines(logger =>
        lockURL("crawl-1", crawl(stored), "https://example.com/a", logger),
      );
      for (const line of failures) {
        expect(line.zeroDataRetention === true).toBe(expected);
      }
    });

    it("lockURLs", async () => {
      const failures = await failureLines(logger =>
        lockURLs("crawl-1", crawl(stored), ["https://example.com/a"], logger),
      );
      for (const line of failures) {
        expect(line.zeroDataRetention === true).toBe(expected);
      }
    });
  },
);

it("lockURL honors the caller's ZDR flag on a non-ZDR crawl", async () => {
  failure.mode = "reject";
  const { logger, lines } = capturingLogger();
  await expect(
    lockURL("crawl-1", crawl(false), "https://example.com/a", logger, true),
  ).rejects.toThrow();
  const failures = lines.filter(x => x.level === "error");
  expect(failures.length).toBeGreaterThan(0);
  for (const line of failures) {
    expect(line.zeroDataRetention).toBe(true);
  }
});
