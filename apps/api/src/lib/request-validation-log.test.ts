import { expect, it, vi } from "vitest";
import { transports } from "winston";
import type { config as apiConfig } from "../config";
import { crawlRequestSchema } from "../controllers/v2/types";
import { logger } from "./logger";
import { warnOnUnsupportedProtocol } from "./request-validation-log";

vi.mock("../config", async importOriginal => {
  const { config } = await importOriginal<{ config: typeof apiConfig }>();
  return {
    config: {
      ...config,
      ENV: "production",
      FIRECRAWL_LOG_TO_FILE: false,
      LOGGING_LEVEL: "debug",
    },
  };
});

const goal = "distinctive-private-Drex-goal-for-log-test";
const linkFilter = { goal, threshold: 0.1 };

function captureOutput(log: () => void): string {
  const consoleTransport = logger.transports.find(
    transport => transport instanceof transports.Console,
  );
  if (!consoleTransport) {
    throw new Error("Expected a Winston console transport");
  }
  const write = vi.spyOn(consoleTransport, "log");
  const message = Symbol.for("message");
  try {
    log();
    return write.mock.calls
      .map(([entry]) => {
        const info: unknown = entry;
        if (
          typeof info === "object" &&
          info !== null &&
          message in info &&
          typeof info[message] === "string"
        ) {
          return info[message];
        }
        throw new Error("Expected formatted Winston output");
      })
      .join("\n");
  } finally {
    write.mockRestore();
  }
}

it("logs unsupported protocol diagnostics without the submitted crawl body", () => {
  const req = {
    method: "POST",
    requestId: "crawl-invalid-protocol",
    body: { url: "ftp://example.com/private-path", linkFilter },
  };
  const parsed = crawlRequestSchema.safeParse(req.body);
  if (parsed.success) {
    throw new Error("Expected the unsupported URL protocol to fail validation");
  }

  const output = captureOutput(() =>
    warnOnUnsupportedProtocol(parsed.error.issues, req, "/crawl"),
  );
  expect(output).not.toContain(goal);
  expect(output).not.toContain(req.body.url);
  expect(JSON.parse(output)).toMatchObject({
    level: "warn",
    message: "Unsupported protocol error",
    method: "POST",
    route: "/crawl",
    requestId: "crawl-invalid-protocol",
    paths: [["url"]],
  });
});

it("redacts goals in emitted crawl request and Redis debug logs", () => {
  const url = "https://example.com";
  const request = { url, linkFilter };
  const output = captureOutput(() => {
    logger.child({ crawlId: "crawl-1" }).debug("Crawl crawl-1 starting", {
      request,
      originalRequest: request,
    });
    logger.debug("Saving crawl crawl-1 to Redis...", {
      crawl: { originUrl: url, ctx: { teamId: "team-1", linkFilter } },
      method: "saveCrawl",
    });
  });

  expect(output).not.toContain(goal);
  expect(output).not.toContain("linkFilter");
  expect(
    output
      .trim()
      .split("\n")
      .map(line => JSON.parse(line) as unknown),
  ).toMatchObject([
    {
      level: "debug",
      message: "Crawl crawl-1 starting",
      crawlId: "crawl-1",
      request: { url },
      originalRequest: { url },
    },
    {
      level: "debug",
      message: "Saving crawl crawl-1 to Redis...",
      method: "saveCrawl",
      crawl: { originUrl: url, ctx: { teamId: "team-1" } },
    },
  ]);
});
