import express from "express";
import request from "supertest";
import { z } from "zod";
import { logger } from "../../lib/logger";
import { QueueFullError } from "../../lib/queue-full-error";
import { validationErrorHandler } from "../../lib/validation-error-handler";

const urlSchema = z
  .object({
    url: z.string().regex(/^https?:\/\//i, "URL uses unsupported protocol"),
    zeroDataRetention: z.boolean().optional(),
    headers: z.record(z.string(), z.string()).optional(),
  })
  .strict();

const customRefinedSchema = z
  .object({
    url: z
      .string()
      .refine(val => val.startsWith("https://"), "Custom URL error"),
  })
  .strict();

type TeamIdentitySource =
  | { kind: "ctx"; teamId: string }
  | { kind: "caller"; teamId: string }
  | { kind: "acuc"; teamId: string };

function createTestApp(identity?: TeamIdentitySource) {
  const app = express();
  app.use(express.json());

  app.post("/v2/scrape", (req, _res, next) => {
    if (identity?.kind === "ctx") {
      Object.assign(req, {
        ctx: { teamId: identity.teamId, zeroDataRetention: true },
      });
    } else if (identity?.kind === "caller") {
      Object.assign(req, {
        caller: { teamId: identity.teamId },
      });
    } else if (identity?.kind === "acuc") {
      Object.assign(req, {
        acuc: { team_id: identity.teamId },
      });
    }
    try {
      urlSchema.parse(req.body);
      next();
    } catch (error) {
      next(error);
    }
  });

  app.post("/v2/custom", (req, _res, next) => {
    try {
      customRefinedSchema.parse(req.body);
      next();
    } catch (error) {
      next(error);
    }
  });

  app.post("/v2/queue-full", (_req, _res, next) => {
    next(new QueueFullError(10, 10));
  });

  app.post("/v2/unknown", (_req, _res, next) => {
    next(new Error("boom"));
  });

  app.use(validationErrorHandler);

  app.use(
    (
      _err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      res.status(500).json({ success: false, error: "handled-downstream" });
    },
  );

  return app;
}

describe("validationErrorHandler", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs metadata without request body on unsupported protocol errors", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => logger);
    const app = createTestApp({ kind: "ctx", teamId: "team-zdr-123" });

    const res = await request(app)
      .post("/v2/scrape")
      .send({
        url: "ftp://secret-internal.example.com/private-doc",
        zeroDataRetention: true,
        headers: { Authorization: "Bearer super-secret-token" },
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("BAD_REQUEST");
    expect(res.body.error).toBe("Bad Request");
    expect(res.body.details).toEqual([
      expect.objectContaining({
        path: ["url"],
        message: "URL uses unsupported protocol",
      }),
    ]);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith("Unsupported protocol error", {
      method: "POST",
      route: "/v2/scrape",
      teamId: "team-zdr-123",
      team_id: "team-zdr-123",
    });

    const serializedCall = JSON.stringify(warnSpy.mock.calls[0]);
    expect(serializedCall).not.toContain("secret-internal.example.com");
    expect(serializedCall).not.toContain("super-secret-token");
    expect(serializedCall).not.toContain("ftp://");
  });

  it("resolves teamId from req.caller and req.acuc when req.ctx is absent", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => logger);

    const callerApp = createTestApp({
      kind: "caller",
      teamId: "team-caller-1",
    });
    const callerRes = await request(callerApp)
      .post("/v2/scrape")
      .send({ url: "ftp://private.example.com/caller" });
    expect(callerRes.status).toBe(400);
    expect(warnSpy).toHaveBeenLastCalledWith("Unsupported protocol error", {
      method: "POST",
      route: "/v2/scrape",
      teamId: "team-caller-1",
      team_id: "team-caller-1",
    });

    const acucApp = createTestApp({ kind: "acuc", teamId: "team-acuc-2" });
    const acucRes = await request(acucApp)
      .post("/v2/scrape")
      .send({ url: "ftp://private.example.com/acuc" });
    expect(acucRes.status).toBe(400);
    expect(warnSpy).toHaveBeenLastCalledWith("Unsupported protocol error", {
      method: "POST",
      route: "/v2/scrape",
      teamId: "team-acuc-2",
      team_id: "team-acuc-2",
    });

    const serialized = JSON.stringify(warnSpy.mock.calls);
    expect(serialized).not.toContain("private.example.com");
  });

  it("omits team fields when caller context is absent", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => logger);
    const app = createTestApp();

    const res = await request(app)
      .post("/v2/scrape")
      .send({ url: "javascript:alert(1)" });

    expect(res.status).toBe(400);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith("Unsupported protocol error", {
      method: "POST",
      route: "/v2/scrape",
    });
  });

  it("returns strict message for unrecognized keys without unsupported-protocol warning", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => logger);
    const app = createTestApp();

    const res = await request(app)
      .post("/v2/scrape")
      .send({ url: "https://example.com", unknownField: true });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Unrecognized key in body");
    expect(res.body.details).toEqual([
      expect.objectContaining({ code: "unrecognized_keys" }),
    ]);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("returns custom issue message when first issue code is custom", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => logger);
    const app = createTestApp();

    const res = await request(app)
      .post("/v2/custom")
      .send({ url: "http://example.com" });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("BAD_REQUEST");
    expect(res.body.error).toBe("Custom URL error");
    expect(res.body.details).toEqual([
      expect.objectContaining({ code: "custom", message: "Custom URL error" }),
    ]);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("returns 429 for QueueFullError and forwards unknown errors", async () => {
    const app = createTestApp();

    const queueRes = await request(app).post("/v2/queue-full");
    expect(queueRes.status).toBe(429);
    expect(queueRes.body.success).toBe(false);
    expect(queueRes.body.error).toContain("Queue limit reached");

    const unknownRes = await request(app).post("/v2/unknown");
    expect(unknownRes.status).toBe(500);
    expect(unknownRes.body).toEqual({
      success: false,
      error: "handled-downstream",
    });
  });
});
