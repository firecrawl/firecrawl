import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLogger } from "winston";
import {
  applyScrapeOptionsDefaults,
  scrapeOptions,
} from "../../../../controllers/v2/types";
import { CostTracking } from "../../../../lib/cost-tracking";
import { requestContext } from "../../../../lib/request-context";
import type { Meta } from "../..";
import type { MockState } from "../../lib/mock";
import { AbortManager } from "../../lib/abortManager";
import type { scrapeURLWithFlareSolverr as ScrapeURLWithFlareSolverr } from "./index.js";

const FLARESOLVERR_URL = "http://flaresolverr.test:8191";
const ENDPOINT = FLARESOLVERR_URL + "/v1";

const mockState = (status: number, body: unknown): MockState => ({
  requests: [
    {
      time: 0,
      options: { url: ENDPOINT, method: "POST" },
      result: {
        status,
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
      },
    },
  ],
  tracker: {},
});

const buildMeta = (mock: MockState): Meta => ({
  id: "test",
  url: "https://protected.example/page",
  ctx: requestContext({ teamId: "test", zeroDataRetention: false }),
  state: {},
  options: applyScrapeOptionsDefaults(
    scrapeOptions.parse({ formats: [], proxy: "auto" }),
  ),
  internalOptions: { teamId: "test", orgId: null },
  featureFlags: new Set(["stealthProxy"]),
  mock,
  logger: createLogger({ silent: true }),
  abort: new AbortManager(),
  imageOcrEnabled: async () => false,
  pdfPrefetch: undefined,
  documentPrefetch: undefined,
  imagePrefetch: undefined,
  fetchPrefetch: undefined,
  costTracking: new CostTracking(),
  threatDecisions: [],
});

describe("flaresolverr engine", () => {
  let scrape: typeof ScrapeURLWithFlareSolverr;
  const original = process.env.FLARESOLVERR_URL;

  beforeAll(async () => {
    process.env.FLARESOLVERR_URL = FLARESOLVERR_URL;
    vi.resetModules();
    scrape = (await import("./index.js")).scrapeURLWithFlareSolverr;
  });

  afterAll(() => {
    if (original === undefined) {
      delete process.env.FLARESOLVERR_URL;
    } else {
      process.env.FLARESOLVERR_URL = original;
    }
  });

  it("returns the solved page html, status and content type", async () => {
    const result = await scrape(
      buildMeta(
        mockState(200, {
          status: "ok",
          message: "Challenge solved!",
          solution: {
            url: "https://protected.example/page?landed=1",
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
            response: "<html><body><h1>Real content</h1></body></html>",
            cookies: [{ name: "cf_clearance", value: "x" }],
            userAgent: "Mozilla/5.0",
          },
        }),
      ),
    );

    expect(result).toEqual({
      url: "https://protected.example/page?landed=1",
      html: "<html><body><h1>Real content</h1></body></html>",
      statusCode: 200,
      contentType: "text/html; charset=utf-8",
      proxyUsed: "basic",
    });
  });

  it("passes a non-2xx page through so the waterfall can judge it", async () => {
    const result = await scrape(
      buildMeta(
        mockState(200, {
          status: "ok",
          message: "Challenge not detected!",
          solution: {
            url: "https://protected.example/page",
            status: 403,
            headers: {},
            response: "<html><body>Forbidden</body></html>",
          },
        }),
      ),
    );

    expect(result.statusCode).toBe(403);
    expect(result.html).toContain("Forbidden");
  });

  it("fails the engine when FlareSolverr cannot solve the challenge", async () => {
    await expect(
      scrape(
        buildMeta(
          mockState(500, {
            status: "error",
            message:
              "Error: Error solving the challenge. Timeout after 60.0 seconds.",
          }),
        ),
      ),
    ).rejects.toThrow("Engine flaresolverr was unsuccessful");
  });
});
