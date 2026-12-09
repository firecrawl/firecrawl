import { diag, DiagLogLevel } from "@opentelemetry/api";
import type { DiagLogger } from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-proto";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import type { LoggerProvider } from "@opentelemetry/sdk-logs";
import type { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { config } from "./config";
import { logger } from "./lib/logger";
import {
  createLoggerProvider,
  installProcessErrorHandlers,
} from "./lib/otel-errors";
import { createTracerProvider, samplerFromEnv } from "./lib/otel-tracer";

// Imported for its side effects by every entry point, before anything that
// starts spans or records errors. Tracing and log export stay off unless an
// OTLP endpoint is configured, in which case telemetry goes over http/protobuf.
// The exporters read the standard `OTEL_EXPORTER_OTLP_*` variables themselves.
const tracesEndpoint =
  config.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ||
  config.OTEL_EXPORTER_OTLP_ENDPOINT;
const logsEndpoint =
  config.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT || config.OTEL_EXPORTER_OTLP_ENDPOINT;

let tracerProvider: NodeTracerProvider | undefined;
let loggerProvider: LoggerProvider | undefined;

if (tracesEndpoint || logsEndpoint) {
  const otelLogger = logger.child({ module: "otel" });
  const diagLogger: DiagLogger = {
    error: (message, ...args) => otelLogger.error(message, { args }),
    warn: (message, ...args) => otelLogger.warn(message, { args }),
    info: (message, ...args) => otelLogger.info(message, { args }),
    debug: (message, ...args) => otelLogger.debug(message, { args }),
    verbose: (message, ...args) => otelLogger.debug(message, { args }),
  };
  diag.setLogger(diagLogger, DiagLogLevel.WARN);

  const serviceName = config.OTEL_SERVICE_NAME ?? "firecrawl-api";

  if (tracesEndpoint) {
    tracerProvider = createTracerProvider({
      exporter: new OTLPTraceExporter(),
      serviceName,
      serviceInstanceId: config.NUQ_POD_NAME,
      sampler: samplerFromEnv(
        config.OTEL_TRACES_SAMPLER,
        config.OTEL_TRACES_SAMPLER_ARG,
      ),
    });
    tracerProvider.register();

    otelLogger.info("OpenTelemetry tracing enabled", {
      endpoint: tracesEndpoint,
      serviceName,
      sampler: config.OTEL_TRACES_SAMPLER ?? "parentbased_always_on",
      samplerArg: config.OTEL_TRACES_SAMPLER_ARG,
    });
  }

  if (logsEndpoint) {
    loggerProvider = createLoggerProvider({
      exporter: new OTLPLogExporter(),
      serviceName,
      serviceInstanceId: config.NUQ_POD_NAME,
    });
    logs.setGlobalLoggerProvider(loggerProvider);

    if (!process.env.VITEST) {
      installProcessErrorHandlers({
        onUncaughtException: async () => {
          await Promise.all([shutdownLogs(2000), shutdownTracing(2000)]);
        },
      });
    }

    otelLogger.info("OpenTelemetry log export enabled", {
      endpoint: logsEndpoint,
      serviceName,
    });
  }
}

/**
 * Flushes buffered spans and stops the trace exporter. Bounded so a stuck
 * collector cannot hold up process shutdown.
 */
export async function shutdownTracing(timeoutMs = 5000): Promise<void> {
  if (!tracerProvider) {
    return;
  }

  const active = tracerProvider;
  tracerProvider = undefined;
  await Promise.race([
    active.shutdown().catch(() => {}),
    new Promise<void>(resolve => {
      setTimeout(resolve, timeoutMs).unref();
    }),
  ]);
}

/**
 * Flushes buffered log records and stops the log exporter. Bounded so a stuck
 * collector cannot hold up process shutdown.
 */
export async function shutdownLogs(timeoutMs = 5000): Promise<void> {
  if (!loggerProvider) {
    return;
  }

  const active = loggerProvider;
  loggerProvider = undefined;
  await Promise.race([
    active.shutdown().catch(() => {}),
    new Promise<void>(resolve => {
      setTimeout(resolve, timeoutMs).unref();
    }),
  ]);
}
