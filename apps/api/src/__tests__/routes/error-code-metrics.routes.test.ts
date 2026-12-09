import express from "express";
import request from "supertest";

vi.mock("geoip-country", () => ({ lookup: vi.fn(() => null) }));

import {
  httpRequestErrorsTotal,
  markErrorForMetrics,
} from "../../lib/http-metrics";
import { authMiddleware, requestTimingMiddleware } from "../../routes/shared";
import {
  NoEnginesLeftError,
  SiteError,
  SSLError,
} from "../../scraper/scrapeURL/error";
import { coreParts, createService } from "../../service";
import type { HttpRequestCompleted } from "../../service";
import { replaceService } from "../../service/service";
import { RateLimiterMode } from "../../types";

function appUnderTest() {
  const app = express();
  const v2 = express.Router();
  v2.use(requestTimingMiddleware("v2"));
  v2.post("/ok", (_req, res) => res.status(200).json({ success: true }));
  v2.post("/known", (_req, res) =>
    res.status(500).json({ success: false, code: "SCRAPE_SSL_ERROR" }),
  );
  v2.post("/unregistered", (_req, res) =>
    res.status(500).json({ success: false, code: "some free text 123" }),
  );
  v2.post("/no-code", (_req, res) =>
    res.status(400).json({ success: false, error: "bad" }),
  );
  v2.post("/proxy", (_req, res) => {
    const error = new SiteError("ERR_TUNNEL_CONNECTION_FAILED");
    markErrorForMetrics(res, error);
    return res.status(500).json({ success: false, code: error.code });
  });
  v2.post("/site", (_req, res) => {
    const error = new SiteError("ERR_CONNECTION_CLOSED");
    markErrorForMetrics(res, error);
    return res.status(500).json({ success: false, code: error.code });
  });
  v2.post("/safe-mode", (_req, res) =>
    res.status(403).json({ success: false, code: "SAFE_MODE_BLOCKED" }),
  );
  app.use("/v2", v2);
  return app;
}

async function recorded() {
  const metric = await httpRequestErrorsTotal.get();
  return metric.values
    .map(value => ({ labels: value.labels, count: value.value }))
    .sort((a, b) =>
      String(a.labels.route).localeCompare(String(b.labels.route)),
    );
}

function series(route: string, status: string, code: string) {
  return {
    labels: { version: "v2", method: "POST", route, status, code },
    count: 1,
  };
}

describe("http_request_errors_total code label", () => {
  beforeEach(() => {
    httpRequestErrorsTotal.reset();
    const parts = coreParts();
    replaceService(
      createService(
        {},
        {
          ...parts,
          core: { ...parts.core, errors: () => [SSLError, SiteError] },
        },
      ),
    );
  });

  afterEach(() => {
    replaceService(undefined);
  });

  it("records a bounded code for error responses only", async () => {
    const app = appUnderTest();

    for (const path of [
      "ok",
      "known",
      "unregistered",
      "no-code",
      "proxy",
      "safe-mode",
      "site",
    ]) {
      await request(app).post(`/v2/${path}`);
    }

    expect(await recorded()).toEqual([
      series("/known", "500", "SCRAPE_SSL_ERROR"),
      series("/no-code", "400", "none"),
      series("/proxy", "500", "SCRAPE_SITE_ERROR_PROXY"),
      series("/safe-mode", "403", "SAFE_MODE_BLOCKED"),
      series("/site", "500", "SCRAPE_SITE_ERROR"),
      series("/unregistered", "500", "other"),
    ]);
  });

  it("emits request.completed with non-sensitive metadata across 2xx, 429 auth refusals, and 5xx", async () => {
    const events: Array<HttpRequestCompleted> = [];
    const parts = coreParts();
    replaceService(
      createService(
        {
          modules: {
            auth: {
              authenticate: async req => {
                if (req.headers["x-rate-limited"] === "1") {
                  return {
                    ok: false,
                    teamId: "team-429",
                    refusal: {
                      status: 429,
                      body: { success: false, error: "Rate limit exceeded" },
                    },
                  };
                }
                return {
                  ok: true,
                  caller: { teamId: "team-ok" },
                };
              },
            },
          },
          extensions: [
            {
              name: "http-observer",
              hooks: {
                "request.completed": event => {
                  events.push(event);
                },
              },
            },
          ],
        },
        {
          ...parts,
          core: { ...parts.core, errors: () => [NoEnginesLeftError] },
        },
      ),
    );

    const app = express();
    const v2 = express.Router();
    v2.use(requestTimingMiddleware("v2"));
    v2.post("/scrape", authMiddleware(RateLimiterMode.Scrape), (_req, res) =>
      res.status(200).json({ success: true }),
    );
    v2.post("/fail", authMiddleware(RateLimiterMode.Scrape), (_req, res) =>
      res.status(500).json({
        success: false,
        code: "SCRAPE_ALL_ENGINES_FAILED",
      }),
    );
    v2.post("/safe-mode", authMiddleware(RateLimiterMode.Scrape), (_req, res) =>
      res.status(403).json({
        success: false,
        code: "SAFE_MODE_BLOCKED",
      }),
    );
    app.use("/v2", v2);

    await request(app).post("/v2/scrape").expect(200);
    await request(app)
      .post("/v2/scrape")
      .set("x-rate-limited", "1")
      .expect(429);
    await request(app).post("/v2/fail").expect(500);
    await request(app).post("/v2/safe-mode").expect(403);

    expect(events).toEqual([
      {
        teamId: "team-ok",
        route: "/scrape",
        method: "POST",
        statusCode: 200,
        durationSeconds: expect.any(Number),
      },
      {
        teamId: "team-429",
        route: "/scrape",
        method: "POST",
        statusCode: 429,
        durationSeconds: expect.any(Number),
        errorCode: "none",
      },
      {
        teamId: "team-ok",
        route: "/fail",
        method: "POST",
        statusCode: 500,
        durationSeconds: expect.any(Number),
        errorCode: "SCRAPE_ALL_ENGINES_FAILED",
      },
      {
        teamId: "team-ok",
        route: "/safe-mode",
        method: "POST",
        statusCode: 403,
        durationSeconds: expect.any(Number),
        errorCode: "SAFE_MODE_BLOCKED",
      },
    ]);
  });
});
