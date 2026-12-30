import type { Attributes } from "@opentelemetry/api";
import { logs, SeverityNumber } from "@opentelemetry/api-logs";
import type { LogAttributes } from "@opentelemetry/api-logs";
import {
  defaultResource,
  detectResources,
  envDetector,
  resourceFromAttributes,
} from "@opentelemetry/resources";
import {
  BatchLogRecordProcessor,
  LoggerProvider,
} from "@opentelemetry/sdk-logs";
import type { LogRecordExporter } from "@opentelemetry/sdk-logs";
import {
  ATTR_EXCEPTION_MESSAGE,
  ATTR_EXCEPTION_STACKTRACE,
  ATTR_EXCEPTION_TYPE,
  ATTR_SERVICE_NAME,
} from "@opentelemetry/semantic-conventions";
import { isZeroDataRetentionActive } from "./otel-tracer";

const LOGGER_NAME = "firecrawl-api";

export const ZDR_REDACTED = "[redacted: zero data retention]";

export type ErrorSource =
  | "http"
  | "worker"
  | "uncaughtException"
  | "unhandledRejection"
  | "panic"
  | "cron"
  | "webhook";

export type ErrorSeverity = "error" | "fatal";

export interface ErrorContext {
  source: ErrorSource;
  /** Set when the error may carry zero-data-retention data. Defaults to active OTel ZDR context. */
  zdr?: boolean;
  severity?: ErrorSeverity;
  route?: string;
  worker?: string;
  errorId?: string;
  jobId?: string;
  scrapeId?: string;
  crawlId?: string;
  teamId?: string;
  statusCode?: number;
}

export interface LoggerProviderOptions {
  exporter: LogRecordExporter;
  serviceName: string;
  serviceInstanceId?: string;
}

/**
 * Builds the OTel LoggerProvider used for exception log export. Callers decide
 * whether to register it globally with `logs.setGlobalLoggerProvider`.
 */
export function createLoggerProvider(
  options: LoggerProviderOptions,
): LoggerProvider {
  const serviceAttributes: Attributes = {
    [ATTR_SERVICE_NAME]: options.serviceName,
  };
  if (options.serviceInstanceId) {
    serviceAttributes["service.instance.id"] = options.serviceInstanceId;
  }
  const resource = defaultResource()
    .merge(detectResources({ detectors: [envDetector] }))
    .merge(resourceFromAttributes(serviceAttributes));

  return new LoggerProvider({
    resource,
    processors: [new BatchLogRecordProcessor({ exporter: options.exporter })],
  });
}

const URL_PATTERN =
  /\b(?:https?|wss?|rediss?|postgres(?:ql)?|amqps?|mongodb(?:\+srv)?|ftps?):\/\/[^\s"'<>\])]+/gi;
const AUTH_SCHEME_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT_PATTERN =
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const KNOWN_KEY_PATTERN =
  /\b(?:fc-[A-Za-z0-9_-]{8,}|sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}|sk_(?:live|test)_[A-Za-z0-9]{12,}|pk_(?:live|test)_[A-Za-z0-9]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})\b/g;
const KV_SECRET_PATTERN =
  /(\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|auth[_-]?token|x-api-key|secret|password|passwd|token)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s"',;)\]&}]+)/gi;

/** Strips URLs, connection strings, bearer tokens, JWTs, and API keys from error text. */
export function sanitizeErrorText(input: string): string {
  return input
    .replaceAll(URL_PATTERN, "[redacted:url]")
    .replaceAll(AUTH_SCHEME_PATTERN, "$1 [redacted]")
    .replaceAll(JWT_PATTERN, "[redacted:jwt]")
    .replaceAll(KNOWN_KEY_PATTERN, "[redacted:key]")
    .replaceAll(KV_SECRET_PATTERN, "$1[redacted]");
}

/**
 * Emits an exception as one OTel log record. When ZDR is active (via context
 * or active OTel ZDR scope), redacts body and exception.message and keeps only
 * local stack frames and exception types.
 */
export function recordError(error: unknown, context: ErrorContext): void {
  const isZdr = context.zdr === true || isZeroDataRetentionActive();
  const type = typeOf(error);
  const rawMessage =
    error instanceof Error ? error.message : safeToString(error);
  const body = isZdr ? ZDR_REDACTED : sanitizeErrorText(rawMessage);
  const stacktrace = isZdr ? redactedStack(error) : sanitizedStack(error);

  const severity: ErrorSeverity =
    context.severity ??
    (context.source === "uncaughtException" ? "fatal" : "error");
  const severityNumber =
    severity === "fatal" ? SeverityNumber.FATAL : SeverityNumber.ERROR;

  const attributes: LogAttributes = {
    [ATTR_EXCEPTION_TYPE]: type,
    [ATTR_EXCEPTION_MESSAGE]: body,
    "error.source": context.source,
  };
  if (stacktrace) {
    attributes[ATTR_EXCEPTION_STACKTRACE] = stacktrace;
  }
  if (isZdr) {
    attributes.zdr = true;
  }
  if (context.route !== undefined) {
    attributes.route = context.route;
  }
  if (context.worker !== undefined) {
    attributes.worker = context.worker;
  }
  if (context.errorId !== undefined) {
    attributes.error_id = context.errorId;
  }
  if (context.jobId !== undefined) {
    attributes.job_id = context.jobId;
  }
  if (context.scrapeId !== undefined) {
    attributes.scrape_id = context.scrapeId;
  }
  if (context.crawlId !== undefined) {
    attributes.crawl_id = context.crawlId;
  }
  if (context.teamId !== undefined) {
    attributes.team_id = context.teamId;
  }
  if (context.statusCode !== undefined) {
    attributes.status_code = context.statusCode;
  }

  logs.getLogger(LOGGER_NAME).emit({
    severityNumber,
    severityText: severity,
    body,
    attributes,
  });
}

function sanitizedStack(error: unknown): string {
  const parts: Array<string> = [];
  const chain = [error, ...causesOf(error)];
  for (let i = 0; i < chain.length; i++) {
    const err = chain[i];
    const entry =
      i === 0
        ? err instanceof Error
          ? (err.stack ?? "")
          : ""
        : `Caused by: ${err instanceof Error ? (err.stack ?? safeToString(err)) : safeToString(err)}`;
    if (entry) {
      parts.push(entry);
    }
  }
  const raw = parts.join("\n");
  return raw ? sanitizeErrorText(raw) : "";
}

function redactedStack(error: unknown): string {
  const parts: Array<string> = [];
  const chain = [error, ...causesOf(error)];
  for (let i = 0; i < chain.length; i++) {
    const err = chain[i];
    const frames = localFrames(err);
    const entry =
      i === 0
        ? frames
        : [`Caused by: ${typeOf(err)}`, frames].filter(Boolean).join("\n");
    if (entry) {
      parts.push(entry);
    }
  }
  return parts.join("\n");
}

const LOG_IDENTIFIER = /^[A-Za-z0-9_$.:-]{1,64}$/;

export interface RedactedErrorLogMeta {
  errorName?: string;
  errorCode?: string | number;
  stack?: string;
}

/** Error class, code and up to ten local stack frames, without the message or causes. */
export function redactedErrorLogMeta(error: unknown): RedactedErrorLogMeta {
  const meta: RedactedErrorLogMeta = {};
  const name = typeOf(error);
  if (LOG_IDENTIFIER.test(name)) {
    meta.errorName = name;
  }
  const code: unknown =
    error instanceof Error && "code" in error ? error.code : undefined;
  if (
    (typeof code === "number" && Number.isFinite(code)) ||
    (typeof code === "string" && LOG_IDENTIFIER.test(code))
  ) {
    meta.errorCode = code;
  }
  const frames = appFrames(error).slice(0, 10);
  if (frames.length > 0) {
    meta.stack = frames.join("\n");
  }
  return meta;
}

const STRICT_FRAME =
  /^\s+at (?:((?:async )?(?:new )?[A-Za-z_$<][\w$.<>]*(?: \[as [\w$]+\])?) \(([^()\s]+:\d+:\d+)\)|([^()\s]+:\d+:\d+))$/;

/** Frames in node internals or under the working directory, with identifier-only function names. Empty when the stack header no longer matches the error. */
function appFrames(error: unknown): Array<string> {
  if (!(error instanceof Error) || typeof error.stack !== "string") {
    return [];
  }
  const header = safeToString(error);
  const rest = error.stack.startsWith(header)
    ? error.stack.slice(header.length)
    : "";
  if (!rest.startsWith("\n    at ")) {
    return [];
  }
  const root = process.cwd() + "/";
  const frames: Array<string> = [];
  for (const line of rest.split("\n")) {
    const match = STRICT_FRAME.exec(line);
    const location = match?.[2] ?? match?.[3];
    if (
      location === undefined ||
      !(
        location.startsWith("node:") ||
        location.startsWith(root) ||
        location.startsWith("file://" + root)
      )
    ) {
      continue;
    }
    frames.push(match?.[1] ? `at ${match[1]} (${location})` : `at ${location}`);
  }
  return frames;
}

function safeToString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return "[unstringifiable]";
  }
}

function typeOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

/** Up to five nested causes, outermost first. */
function causesOf(error: unknown): Array<unknown> {
  const causes: Array<unknown> = [];
  let cause = error instanceof Error ? error.cause : undefined;
  while (cause !== undefined && causes.length < 5) {
    causes.push(cause);
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  return causes;
}

/** Local or node: stack frames only, with the error message header stripped. */
function localFrames(error: unknown): string {
  if (!(error instanceof Error)) {
    return "";
  }
  const stack = error.stack ?? "";
  const header = String(error);
  return (stack.startsWith(header) ? stack.slice(header.length) : stack)
    .split("\n")
    .filter(line =>
      /^\s+at (?:[^()]*\()?(?:\/|node:|file:\/\/)[^()]*\)?$/.test(line),
    )
    .join("\n");
}

let processHandlersInstalled = false;

export interface ProcessErrorHandlerOptions {
  /** Called before exiting on uncaughtException or unhandledRejection. */
  onFatal?: (error: unknown) => Promise<void> | void;
  /** Defaults to true. Set false only in tests. */
  exitOnFatal?: boolean;
}

/**
 * Registers uncaughtException and unhandledRejection handlers that report
 * ZDR-redacted records to OTel logs, flush telemetry, and exit. Idempotent;
 * returns an uninstall function.
 */
export function installProcessErrorHandlers(
  options?: ProcessErrorHandlerOptions,
): () => void {
  if (processHandlersInstalled) {
    return () => {};
  }
  processHandlersInstalled = true;

  let handlingFatal = false;

  const finish = () => {
    if (options?.exitOnFatal !== false) {
      process.exit(1);
    }
  };

  const handleFatal = (
    error: unknown,
    source: "uncaughtException" | "unhandledRejection",
    severity: ErrorSeverity,
  ) => {
    if (handlingFatal) {
      return;
    }
    handlingFatal = true;
    recordError(error, {
      source,
      zdr: true,
      severity,
    });
    Promise.resolve()
      .then(() => options?.onFatal?.(error))
      .catch(() => {})
      .finally(finish);
  };

  const onUncaught = (error: Error) => {
    handleFatal(error, "uncaughtException", "fatal");
  };

  const onUnhandled = (reason: unknown) => {
    handleFatal(reason, "unhandledRejection", "error");
  };

  process.on("uncaughtException", onUncaught);
  process.on("unhandledRejection", onUnhandled);

  return () => {
    process.off("uncaughtException", onUncaught);
    process.off("unhandledRejection", onUnhandled);
    processHandlersInstalled = false;
  };
}
