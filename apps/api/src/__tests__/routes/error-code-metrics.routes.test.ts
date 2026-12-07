import express from "express";
import request from "supertest";

vi.mock("geoip-country", () => ({ lookup: vi.fn(() => null) }));

import {
  httpRequestErrorsTotal,
  markErrorForMetrics,
} from "../../lib/http-metrics";
import { requestTimingMiddleware } from "../../routes/shared";
import { SiteError, SSLError } from "../../scraper/scrapeURL/error";
import { coreParts, createService } from "../../service";
import { replaceService } from "../../service/service";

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
  app.use("/v2", v2);
  return app;
}

async function recordedCodes(): Promise<Record<string, string>> {
  const metric = await httpRequestErrorsTotal.get();
  return Object.fromEntries(
    metric.values.map(value => [
      String(value.labels.route),
      String(value.labels.code),
    ]),
  );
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
      "site",
    ]) {
      await request(app).post(`/v2/${path}`);
    }

    expect(await recordedCodes()).toEqual({
      "/known": "SCRAPE_SSL_ERROR",
      "/unregistered": "other",
      "/no-code": "none",
      "/proxy": "SCRAPE_SITE_ERROR_PROXY",
      "/site": "SCRAPE_SITE_ERROR",
    });
  });
});
