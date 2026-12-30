import express from "express";
import type { NextFunction, Request, Response } from "express";
import request from "supertest";
import { afterAll, beforeAll } from "vitest";
import { z } from "zod";
import type { authMiddleware } from "../../routes/shared";
import { createService, replaceService } from "../../service/service";

type MockAuthRequest = Request & {
  auth?: { team_id: string };
  acuc?: { flags: null };
  caller?: {
    teamId: string;
    kind: string;
    auth: { team_id: string };
    acuc?: { flags: null };
  };
};

type MockOutcome =
  | { kind: "ok" }
  | { kind: "credit-402" }
  | { kind: "error-400" }
  | { kind: "non-object" }
  | { kind: "existing-notice" };

const urlBodySchema = z.object({ url: z.string() });
const mocks = vi.hoisted(() => ({
  authed: true,
  outcome: { kind: "ok" } as MockOutcome,
}));

// Mount the real v2 router with auth either answering 401 or letting the
// request through, credit check passing (or returning 402), and the controller
// returning controlled payloads without an LLM call.
vi.mock("../../routes/shared", async importOriginal => {
  const actual = await importOriginal<{
    authMiddleware: typeof authMiddleware;
  }>();
  return {
    ...actual,
    authMiddleware:
      () => (req: MockAuthRequest, res: Response, next: NextFunction) => {
        if (!mocks.authed) {
          res.status(401).json({ success: false, error: "Unauthorized" });
          return;
        }
        req.auth = { team_id: "team-1" };
        req.acuc = { flags: null };
        req.caller = {
          teamId: "team-1",
          kind: "api-key",
          auth: { team_id: "team-1" },
          acuc: { flags: null },
        };
        next();
      },
    checkCreditsMiddleware:
      () => (_req: Request, res: Response, next: NextFunction) => {
        if (mocks.outcome.kind === "credit-402") {
          res
            .status(402)
            .json({ success: false, error: "Insufficient credits" });
          return;
        }
        next();
      },
  };
});

vi.mock("../../controllers/v2/crawl-params-preview", () => ({
  crawlParamsPreviewController: async (req: Request, res: Response) => {
    if (mocks.outcome.kind === "error-400") {
      res.status(400).json({ success: false, error: "Invalid prompt" });
      return;
    }
    if (mocks.outcome.kind === "non-object") {
      res.status(200).json("ok");
      return;
    }
    const parsed = urlBodySchema.parse(req.body);
    if (mocks.outcome.kind === "existing-notice") {
      res.status(200).json({
        success: true,
        data: { url: parsed.url },
        warnings: ["Existing warning"],
        replacement: "/custom-replacement",
      });
      return;
    }
    res.status(200).json({ success: true, data: { url: parsed.url } });
  },
}));

import { v2Router } from "../../routes/v2";

const app = express();
app.use(express.json());
app.use("/v2", v2Router);

const BODY = { url: "https://example.com", prompt: "only the blog" };

beforeAll(() => {
  replaceService(
    createService({}, { core: { name: "core" }, logger: { error: vi.fn() } }),
  );
});

afterAll(() => {
  replaceService(undefined);
});

beforeEach(() => {
  mocks.authed = true;
  mocks.outcome = { kind: "ok" };
});

describe("POST /v2/crawl/params-preview deprecation", () => {
  it("marks the response deprecated and points to POST /v2/crawl", async () => {
    const res = await request(app).post("/v2/crawl/params-preview").send(BODY);

    expect(res.status).toBe(200);
    expect(res.headers["deprecation"]).toBe("@1796947200");
    expect(res.headers["sunset"]).toBeUndefined();
    expect(res.headers["link"]).toBe('</v2/crawl>; rel="successor-version"');
    expect(res.headers["warning"]).toMatch(
      /^299 - "POST \/v2\/crawl\/params-preview is deprecated\./,
    );
    expect(res.body).toEqual({
      success: true,
      data: { url: BODY.url },
      warnings: [expect.stringContaining("POST /v2/crawl instead")],
      replacement: "/v2/crawl",
    });
  });

  it("runs after auth, so a rejected key gets a plain 401", async () => {
    mocks.authed = false;
    const res = await request(app).post("/v2/crawl/params-preview").send(BODY);

    expect(res.status).toBe(401);
    expect(res.headers["deprecation"]).toBeUndefined();
    expect(res.headers["warning"]).toBeUndefined();
    expect(res.body.warnings).toBeUndefined();
  });

  it("does not mutate non-2xx error bodies from downstream middleware or controller", async () => {
    mocks.outcome = { kind: "credit-402" };
    const creditRes = await request(app)
      .post("/v2/crawl/params-preview")
      .send(BODY);
    expect(creditRes.status).toBe(402);
    expect(creditRes.body).toEqual({
      success: false,
      error: "Insufficient credits",
    });

    mocks.outcome = { kind: "error-400" };
    const badReqRes = await request(app)
      .post("/v2/crawl/params-preview")
      .send(BODY);
    expect(badReqRes.status).toBe(400);
    expect(badReqRes.body).toEqual({
      success: false,
      error: "Invalid prompt",
    });
  });

  it("passes non-object JSON bodies through untouched", async () => {
    mocks.outcome = { kind: "non-object" };
    const res = await request(app).post("/v2/crawl/params-preview").send(BODY);

    expect(res.status).toBe(200);
    expect(res.body).toBe("ok");
  });

  it("preserves pre-existing warnings and replacement fields on 2xx responses", async () => {
    mocks.outcome = { kind: "existing-notice" };
    const res = await request(app).post("/v2/crawl/params-preview").send(BODY);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { url: BODY.url },
      warnings: [
        "Existing warning",
        expect.stringContaining("POST /v2/crawl instead"),
      ],
      replacement: "/custom-replacement",
    });
  });
});
