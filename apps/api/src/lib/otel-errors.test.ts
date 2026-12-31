import { context } from "@opentelemetry/api";
import { logs, SeverityNumber } from "@opentelemetry/api-logs";
import { InMemoryLogRecordExporter } from "@opentelemetry/sdk-logs";
import type { LoggerProvider } from "@opentelemetry/sdk-logs";
import {
  ATTR_EXCEPTION_MESSAGE,
  ATTR_EXCEPTION_STACKTRACE,
  ATTR_EXCEPTION_TYPE,
} from "@opentelemetry/semantic-conventions";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  createLoggerProvider,
  installProcessErrorHandlers,
  recordError,
  sanitizeErrorText,
  ZDR_REDACTED,
} from "./otel-errors";
import { withZeroDataRetention } from "./otel-tracer";

describe("otel-errors", () => {
  const exporter = new InMemoryLogRecordExporter();
  let provider: LoggerProvider;
  const savedEnv = {
    OTEL_SERVICE_NAME: process.env.OTEL_SERVICE_NAME,
    OTEL_RESOURCE_ATTRIBUTES: process.env.OTEL_RESOURCE_ATTRIBUTES,
  };

  beforeAll(() => {
    delete process.env.OTEL_SERVICE_NAME;
    delete process.env.OTEL_RESOURCE_ATTRIBUTES;
    provider = createLoggerProvider({
      exporter,
      serviceName: "test-service",
      serviceInstanceId: "pod-1",
    });
    logs.setGlobalLoggerProvider(provider);
  });

  afterAll(async () => {
    await provider.shutdown();
    logs.disable();
    context.disable();
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  beforeEach(() => {
    exporter.reset();
  });

  async function exportedRecords() {
    await provider.forceFlush();
    return exporter.getFinishedLogRecords();
  }

  it("records canonical schema fields for non-ZDR errors", async () => {
    const err = new TypeError("Cannot read property foo of undefined");
    recordError(err, {
      source: "http",
      route: "/v2/scrape",
      errorId: "err-123",
      teamId: "team-1",
      statusCode: 500,
    });

    const records = await exportedRecords();
    expect(records).toHaveLength(1);
    const rec = records[0];
    expect(rec.severityText).toBe("error");
    expect(rec.severityNumber).toBe(SeverityNumber.ERROR);
    expect(rec.body).toBe("Cannot read property foo of undefined");
    expect(rec.attributes[ATTR_EXCEPTION_TYPE]).toBe("TypeError");
    expect(rec.attributes[ATTR_EXCEPTION_MESSAGE]).toBe(
      "Cannot read property foo of undefined",
    );
    expect(rec.attributes[ATTR_EXCEPTION_STACKTRACE]).toContain("TypeError:");
    expect(rec.attributes["error.source"]).toBe("http");
    expect(rec.attributes.route).toBe("/v2/scrape");
    expect(rec.attributes.error_id).toBe("err-123");
    expect(rec.attributes.team_id).toBe("team-1");
    expect(rec.attributes.status_code).toBe(500);
    expect(rec.attributes.zdr).toBeUndefined();
  });

  it("sanitizes URLs, tokens, JWTs, and secrets in non-ZDR messages and stacks", async () => {
    const secretMsg =
      "Failed fetching https://customer.example.com/private?token=abc123 " +
      "with Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456 " +
      "key fc-secretkey123456 and sk-proj-1234567890abcdef and password=supersecret";
    const err = new Error(secretMsg);

    recordError(err, { source: "worker", worker: "nuq-worker" });

    const records = await exportedRecords();
    expect(records).toHaveLength(1);
    const rec = records[0];
    const body = String(rec.body);
    const stack = String(rec.attributes[ATTR_EXCEPTION_STACKTRACE]);

    for (const text of [body, stack]) {
      expect(text).not.toContain("customer.example.com");
      expect(text).not.toContain("abc123");
      expect(text).not.toContain("eyJhbGciOiJIUzI1NiJ9");
      expect(text).not.toContain("fc-secretkey123456");
      expect(text).not.toContain("sk-proj-1234567890abcdef");
      expect(text).not.toContain("supersecret");
    }
    expect(body).toContain("[redacted:url]");
    expect(body).toContain("Bearer [redacted]");
    expect(body).toContain("[redacted:key]");
    expect(body).toContain("password=[redacted]");
    expect(stack).toContain("otel-errors.test.ts");
  });

  it("redacts body, message, and stack message line when zdr is true", async () => {
    const inner = new RangeError("secret inner customer payload");
    const outer = new Error("secret outer customer payload", { cause: inner });

    recordError(outer, { source: "http", zdr: true });

    const records = await exportedRecords();
    expect(records).toHaveLength(1);
    const rec = records[0];
    expect(rec.body).toBe(ZDR_REDACTED);
    expect(rec.attributes[ATTR_EXCEPTION_TYPE]).toBe("Error");
    expect(rec.attributes[ATTR_EXCEPTION_MESSAGE]).toBe(ZDR_REDACTED);
    expect(rec.attributes.zdr).toBe(true);

    const stack = String(rec.attributes[ATTR_EXCEPTION_STACKTRACE]);
    expect(stack).not.toContain("secret outer customer payload");
    expect(stack).not.toContain("secret inner customer payload");
    expect(stack).toContain("otel-errors.test.ts");
    expect(stack).toContain("Caused by: RangeError");
  });

  it("automatically applies ZDR redaction inside withZeroDataRetention context", async () => {
    withZeroDataRetention(true, () => {
      recordError(new Error("sensitive ZDR customer data"), {
        source: "worker",
        worker: "nuq-worker",
      });
    });

    const records = await exportedRecords();
    expect(records).toHaveLength(1);
    const rec = records[0];
    expect(rec.body).toBe(ZDR_REDACTED);
    expect(rec.attributes[ATTR_EXCEPTION_MESSAGE]).toBe(ZDR_REDACTED);
    expect(rec.attributes.zdr).toBe(true);
    expect(String(rec.attributes[ATTR_EXCEPTION_STACKTRACE])).not.toContain(
      "sensitive ZDR customer data",
    );
  });

  it("uses fatal severity by default for uncaughtException", async () => {
    recordError(new Error("boom"), { source: "uncaughtException", zdr: true });

    const records = await exportedRecords();
    expect(records).toHaveLength(1);
    expect(records[0].severityText).toBe("fatal");
    expect(records[0].severityNumber).toBe(SeverityNumber.FATAL);
    expect(records[0].attributes["error.source"]).toBe("uncaughtException");
    expect(records[0].attributes.zdr).toBe(true);
  });

  it("sanitizeErrorText strips connection strings, quoted secrets, Stripe keys, and short Bearer tokens", () => {
    expect(
      sanitizeErrorText(
        'connect failed postgres://user:pass@db.internal:5432/prod password="super secret phrase" sk_live_1234567890abcdef Bearer abc at (/app/dist/db.js:12:4)',
      ),
    ).toBe(
      "connect failed [redacted:url] password=[redacted] [redacted:key] Bearer [redacted] at (/app/dist/db.js:12:4)",
    );
  });

  it("handles non-Error unstringifiable values without throwing", async () => {
    const nullProto = Object.create(null) as unknown;
    expect(() =>
      recordError(nullProto, { source: "worker", worker: "nuq-worker" }),
    ).not.toThrow();
    const records = await exportedRecords();
    expect(records).toHaveLength(1);
    expect(records[0].body).toBe("[unstringifiable]");
  });

  it("installProcessErrorHandlers records unhandledRejection with zdr: true and invokes onFatal", async () => {
    const onFatal = vi.fn(async () => {});
    const uninstall = installProcessErrorHandlers({
      onFatal,
      exitOnFatal: false,
    });
    try {
      process.emit(
        "unhandledRejection",
        new Error("customer secret rejection"),
        Promise.resolve(),
      );
      const records = await exportedRecords();
      expect(records).toHaveLength(1);
      expect(records[0].body).toBe(ZDR_REDACTED);
      expect(records[0].attributes["error.source"]).toBe("unhandledRejection");
      expect(records[0].attributes.zdr).toBe(true);
      expect(onFatal).toHaveBeenCalledTimes(1);
    } finally {
      uninstall();
    }
  });

  it("installProcessErrorHandlers records uncaughtException as fatal even if onFatal throws synchronously", async () => {
    const onFatal = vi.fn(() => {
      throw new Error("flush failed");
    });
    const uninstall = installProcessErrorHandlers({
      onFatal,
      exitOnFatal: false,
    });
    try {
      process.emit("uncaughtException", new Error("customer secret crash"));
      const records = await exportedRecords();
      expect(records).toHaveLength(1);
      expect(records[0].severityText).toBe("fatal");
      expect(records[0].severityNumber).toBe(SeverityNumber.FATAL);
      expect(records[0].body).toBe(ZDR_REDACTED);
      expect(records[0].attributes["error.source"]).toBe("uncaughtException");
      expect(records[0].attributes.zdr).toBe(true);
      expect(onFatal).toHaveBeenCalledTimes(1);
    } finally {
      uninstall();
    }
  });
});
