export { shutdownLogs, shutdownTracing } from "../otel";
export {
  recordError,
  ZDR_REDACTED,
  type ErrorContext,
  type ErrorSeverity,
  type ErrorSource,
} from "../lib/otel-errors";
export {
  SpanKind,
  isZeroDataRetentionActive,
  recordSpanException,
  serializeTraceContext,
  setSpanAttributes,
  withTraceContextAsync,
  withSpan,
  withZeroDataRetention,
  type Span,
} from "../lib/otel-tracer";
export {
  getRoutePattern,
  httpRequestDurationSeconds,
  markErrorForMetrics,
} from "../lib/http-metrics";
export { jobDurationSeconds } from "../lib/job-metrics";
export { startNodeRuntimeMetrics } from "../lib/node-runtime-metrics";
