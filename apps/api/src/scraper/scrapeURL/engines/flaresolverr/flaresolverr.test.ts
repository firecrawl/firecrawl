import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createLogger } from "winston";
import type { z } from "zod";
import {
  applyScrapeOptionsDefaults,
  scrapeOptions,
} from "../../../../controllers/v2/types";
import { CostTracking } from "../../../../lib/cost-tracking";
import { requestContext } from "../../../../lib/request-context";
import type { Meta } from "../..";
import { AbortManager } from "../../lib/abortManager";
import type { scrapeURLWithFlareSolverr as ScrapeURLWithFlareSolverr } from "./index.js";

const FLARESOLVERR_URL = "http://flaresolverr.test:8191";
const PAGE_URL = "https://protected.example/page";

type SentRequest = {
  url: string;
  method?: string;
  body?: unknown;
  ignoreFailureStatus?: boolean;
};

// The engine's only I/O is robustFetch. Record what it is asked to send and
// answer with the next queued FlareSolverr response, parsed by the engine's
// own schema as the real robustFetch would.
const sent: Array<SentRequest> = [];
type FlareSolverrReply = {
  status: string;
  message?: string;
  solution?: {
    url?: string;
    status: number;
    headers?: Record<string, string>;
    response?: string;
    cookies?: Array<{ name: string; value: string }>;
    userAgent?: string;
  };
};
let nextResponse: FlareSolverrReply;

const buildMeta = (waitFor?: number): Meta => ({
  id: "test",
  url: PAGE_URL,
  ctx: requestContext({ teamId: "test", zeroDataRetention: false }),
  state: {},
  options: applyScrapeOptionsDefaults(
    scrapeOptions.parse({ formats: [], proxy: "auto", waitFor }),
  ),
  internalOptions: { teamId: "test", orgId: null },
  featureFlags: new Set(["stealthProxy"]),
  mock: null,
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

const solution = (status: number, response: string) => ({
  status: "ok",
  message: "Challenge solved!",
  solution: {
    url: PAGE_URL,
    status,
    headers: {},
    response,
  },
});

describe("flaresolverr engine", () => {
  let scrape: typeof ScrapeURLWithFlareSolverr;
  const original = process.env.FLARESOLVERR_URL;

  beforeAll(async () => {
    process.env.FLARESOLVERR_URL = FLARESOLVERR_URL;
    vi.resetModules();
    vi.doMock("../../lib/fetch.js", () => ({
      robustFetch: async (params: SentRequest & { schema: z.ZodType }) => {
        sent.push({
          url: params.url,
          method: params.method,
          body: params.body,
          ignoreFailureStatus: params.ignoreFailureStatus,
        });
        return params.schema.parse(nextResponse);
      },
    }));
    scrape = (await import("./index.js")).scrapeURLWithFlareSolverr;
  });

  beforeEach(() => {
    sent.length = 0;
  });

  afterAll(() => {
    vi.doUnmock("../../lib/fetch.js");
    if (original === undefined) {
      delete process.env.FLARESOLVERR_URL;
    } else {
      process.env.FLARESOLVERR_URL = original;
    }
  });

  it("sends request.get for the page and returns the solved html, status and content type", async () => {
    nextResponse = {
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
    };

    const result = await scrape(buildMeta());

    expect(sent).toEqual([
      {
        url: FLARESOLVERR_URL + "/v1",
        method: "POST",
        body: { cmd: "request.get", url: PAGE_URL, maxTimeout: 60_000 },
        ignoreFailureStatus: true,
      },
    ]);
    expect(result).toEqual({
      url: "https://protected.example/page?landed=1",
      html: "<html><body><h1>Real content</h1></body></html>",
      statusCode: 200,
      contentType: "text/html; charset=utf-8",
      proxyUsed: "basic",
    });
  });

  it("maps waitFor to whole seconds of waitInSeconds", async () => {
    nextResponse = solution(200, "<html><body>ok</body></html>");

    await scrape(buildMeta(2500));

    expect(sent[0]?.body).toEqual({
      cmd: "request.get",
      url: PAGE_URL,
      maxTimeout: 60_000,
      waitInSeconds: 3,
    });
  });

  it("passes a non-challenge error page through so the waterfall can judge it", async () => {
    nextResponse = solution(404, "<html><body>Not found</body></html>");

    const result = await scrape(buildMeta());

    expect(result.statusCode).toBe(404);
    expect(result.html).toContain("Not found");
  });

  it.each([401, 403, 429])(
    "fails the engine when FlareSolverr still lands on a %i challenge",
    async status => {
      nextResponse = solution(
        status,
        "<html><body>Just a moment...</body></html>",
      );

      await expect(scrape(buildMeta())).rejects.toThrow(
        "Engine flaresolverr was unsuccessful",
      );
    },
  );

  it("fails the engine when FlareSolverr cannot solve the challenge", async () => {
    nextResponse = {
      status: "error",
      message:
        "Error: Error solving the challenge. Timeout after 60.0 seconds.",
    };

    await expect(scrape(buildMeta())).rejects.toThrow(
      "Engine flaresolverr was unsuccessful",
    );
  });
});
