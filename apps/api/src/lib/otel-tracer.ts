import { AsyncLocalStorage } from "node:async_hooks";
import {
  context,
  createContextKey,
  diag,
  isSpanContextValid,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";
import type {
  Attributes,
  AttributeValue,
  Context,
  Link,
  Span,
} from "@opentelemetry/api";
import {
  AlwaysOffSampler,
  AlwaysOnSampler,
  BatchSpanProcessor,
  NodeTracerProvider,
  ParentBasedSampler,
  SamplingDecision,
  TraceIdRatioBasedSampler,
} from "@opentelemetry/sdk-trace-node";
import type {
  ReadableSpan,
  Sampler,
  SamplingResult,
  SpanExporter,
  SpanProcessor,
} from "@opentelemetry/sdk-trace-node";
import {
  defaultResource,
  detectResources,
  envDetector,
  resourceFromAttributes,
} from "@opentelemetry/resources";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
import { isExpectedError } from "./expected-error";

export { SpanKind } from "@opentelemetry/api";
export type { Span } from "@opentelemetry/api";

const TRACER_NAME = "firecrawl-api";

// Zero data retention (ZDR) spans must never leave the process. Two layers
// enforce that:
//  1. `withZeroDataRetention` flags the active context; the sampler turns every
//     span started under it (our own and library spans such as the AI SDK's)
//     into a non-recording span, so nothing is even buffered.
//  2. Any span that ends carrying a `zero_data_retention` /
//     `*.zero_data_retention` attribute set to `true` is dropped before export,
//     covering spans that only learn about ZDR after they started.
const ZERO_DATA_RETENTION_CONTEXT_KEY = createContextKey(
  "firecrawl.zero_data_retention",
);

// Tracks ZDR independently of the OTel context manager so isZeroDataRetentionActive
// still works when log export is enabled without a registered TracerProvider.
const zdrAsyncStorage = new AsyncLocalStorage<boolean>();

export function withZeroDataRetention<T>(
  zeroDataRetention: boolean | undefined,
  fn: () => T,
): T {
  if (!zeroDataRetention) {
    return fn();
  }

  return zdrAsyncStorage.run(true, () =>
    context.with(
      context.active().setValue(ZERO_DATA_RETENTION_CONTEXT_KEY, true),
      fn,
    ),
  );
}

function isZeroDataRetentionContext(ctx: Context): boolean {
  return ctx.getValue(ZERO_DATA_RETENTION_CONTEXT_KEY) === true;
}

/**
 * Whether the caller runs under `withZeroDataRetention` (or a ZDR `withSpan`),
 * for code that must also switch off telemetry it controls directly, such as
 * the AI SDK's `experimental_telemetry`.
 */
export function isZeroDataRetentionActive(): boolean {
  return (
    zdrAsyncStorage.getStore() === true ||
    isZeroDataRetentionContext(context.active())
  );
}

// Traces flagged ZDR after their root span started (a `*.zero_data_retention`
// attribute set from inside a *recording* span). Descendants started afterwards
// are not recorded and spans of these traces still in flight are dropped when
// they end. Only recording spans register here: a non-recording span already
// suppresses its descendants through parent-based sampling, so the registry
// only sees the rare late-discovery case and stays far below its cap. The cap
// is a memory guard, not an expected steady state.
const ZERO_DATA_RETENTION_TRACE_LIMIT = 100_000;
const zeroDataRetentionTraces = new Set<string>();

function markTraceZeroDataRetention(traceId: string): void {
  if (zeroDataRetentionTraces.has(traceId)) {
    return;
  }

  zeroDataRetentionTraces.add(traceId);
  if (zeroDataRetentionTraces.size > ZERO_DATA_RETENTION_TRACE_LIMIT) {
    const oldest = zeroDataRetentionTraces.values().next();
    if (!oldest.done) {
      zeroDataRetentionTraces.delete(oldest.value);
    }
  }
}

function hasZeroDataRetentionAttribute(attributes: Attributes): boolean {
  for (const [key, value] of Object.entries(attributes)) {
    if (
      value === true &&
      (key === "zero_data_retention" || key.endsWith(".zero_data_retention"))
    ) {
      return true;
    }
  }

  return false;
}

class ZeroDataRetentionSampler implements Sampler {
  constructor(private readonly delegate: Sampler) {}

  shouldSample(
    ctx: Context,
    traceId: string,
    spanName: string,
    spanKind: SpanKind,
    attributes: Attributes,
    links: Array<Link>,
  ): SamplingResult {
    if (hasZeroDataRetentionAttribute(attributes)) {
      markTraceZeroDataRetention(traceId);
      return { decision: SamplingDecision.NOT_RECORD };
    }

    if (
      isZeroDataRetentionContext(ctx) ||
      zeroDataRetentionTraces.has(traceId)
    ) {
      return { decision: SamplingDecision.NOT_RECORD };
    }

    return this.delegate.shouldSample(
      ctx,
      traceId,
      spanName,
      spanKind,
      attributes,
      links,
    );
  }

  toString(): string {
    return `ZeroDataRetentionSampler(${this.delegate.toString()})`;
  }
}

class ZeroDataRetentionSpanProcessor implements SpanProcessor {
  constructor(private readonly delegate: SpanProcessor) {}

  onStart(
    span: Parameters<SpanProcessor["onStart"]>[0],
    parentContext: Context,
  ): void {
    this.delegate.onStart(span, parentContext);
  }

  onEnd(span: ReadableSpan): void {
    const traceId = span.spanContext().traceId;
    if (hasZeroDataRetentionAttribute(span.attributes)) {
      markTraceZeroDataRetention(traceId);
      return;
    }

    if (zeroDataRetentionTraces.has(traceId)) {
      return;
    }

    this.delegate.onEnd(span);
  }

  forceFlush(): Promise<void> {
    return this.delegate.forceFlush();
  }

  shutdown(): Promise<void> {
    return this.delegate.shutdown();
  }
}

/**
 * The sampler named by the standard `OTEL_TRACES_SAMPLER` and
 * `OTEL_TRACES_SAMPLER_ARG` values. Unset or unknown names fall back to
 * `parentbased_always_on`; a missing or invalid ratio means 1.
 */
export function samplerFromEnv(name?: string, arg?: string): Sampler {
  const hasArg = arg !== undefined && arg.trim() !== "";
  const parsedRatio = hasArg ? Number(arg) : Number.NaN;
  const validRatio =
    Number.isFinite(parsedRatio) && parsedRatio >= 0 && parsedRatio <= 1;
  if (hasArg && !validRatio) {
    diag.warn(`Invalid OTEL_TRACES_SAMPLER_ARG "${arg}", using 1`);
  }
  const ratio = validRatio ? parsedRatio : 1;

  const normalized = name?.trim().toLowerCase();
  switch (normalized) {
    case "always_on":
      return new AlwaysOnSampler();
    case "always_off":
      return new AlwaysOffSampler();
    case "traceidratio":
      return new TraceIdRatioBasedSampler(ratio);
    case "parentbased_always_off":
      return new ParentBasedSampler({ root: new AlwaysOffSampler() });
    case "parentbased_traceidratio":
      return new ParentBasedSampler({
        root: new TraceIdRatioBasedSampler(ratio),
      });
    default:
      if (normalized && normalized !== "parentbased_always_on") {
        diag.warn(
          `Unknown OTEL_TRACES_SAMPLER "${name}", using parentbased_always_on`,
        );
      }
      return new ParentBasedSampler({ root: new AlwaysOnSampler() });
  }
}

interface TracerProviderOptions {
  exporter: SpanExporter;
  serviceName: string;
  serviceInstanceId?: string;
  /** Defaults to `parentbased_always_on`. */
  sampler?: Sampler;
}

/**
 * Builds the tracer provider used by every Firecrawl process: the given
 * sampler, ZDR filtering, and batched export. Callers decide whether to
 * `register()` it globally.
 */
export function createTracerProvider(
  options: TracerProviderOptions,
): NodeTracerProvider {
  const serviceAttributes: Attributes = {
    [ATTR_SERVICE_NAME]: options.serviceName,
  };
  if (options.serviceInstanceId) {
    serviceAttributes["service.instance.id"] = options.serviceInstanceId;
  }
  const resource = defaultResource()
    .merge(detectResources({ detectors: [envDetector] }))
    .merge(resourceFromAttributes(serviceAttributes));

  return new NodeTracerProvider({
    resource,
    sampler: new ZeroDataRetentionSampler(options.sampler ?? samplerFromEnv()),
    spanProcessors: [
      new ZeroDataRetentionSpanProcessor(
        new BatchSpanProcessor(options.exporter),
      ),
    ],
  });
}

/**
 * W3C trace context carrier, stored on queue jobs so a worker can continue the
 * trace the API request started.
 */
export interface SerializedTraceContext {
  traceparent?: string;
  tracestate?: string;
  baggage?: string;
}

export function serializeTraceContext(): SerializedTraceContext {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);

  const serialized: SerializedTraceContext = {};
  if (carrier.traceparent) {
    serialized.traceparent = carrier.traceparent;
  }
  if (carrier.tracestate) {
    serialized.tracestate = carrier.tracestate;
  }
  if (carrier.baggage) {
    serialized.baggage = carrier.baggage;
  }
  return serialized;
}

export async function withTraceContextAsync<T>(
  serializedContext: SerializedTraceContext | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  if (!serializedContext?.traceparent) {
    return fn();
  }

  const carrier: SerializedTraceContext = {
    traceparent: serializedContext.traceparent,
  };
  if (serializedContext.tracestate) {
    carrier.tracestate = serializedContext.tracestate;
  }
  if (serializedContext.baggage) {
    carrier.baggage = serializedContext.baggage;
  }

  return context.with(propagation.extract(context.active(), carrier), fn);
}

type SpanAttributeInput = Record<string, AttributeValue | null | undefined>;

function cleanAttributes(
  attributes: SpanAttributeInput | undefined,
): Attributes | undefined {
  if (!attributes) {
    return undefined;
  }

  const cleaned: Attributes = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value !== undefined && value !== null) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

// Spans marked failed by `recordSpanException`; `withSpan` keeps their error status.
const erroredSpans = new WeakSet<Span>();
// Errors already attached to some span, so a later catch-all (the Express
// error handler) does not record the same failure a second time.
const recordedErrors = new WeakSet<object>();

interface SpanOptions {
  attributes?: SpanAttributeInput;
  kind?: SpanKind;
  /**
   * Marks the span and everything started inside it as zero data retention:
   * nothing is recorded or exported.
   */
  zeroDataRetention?: boolean;
}

export async function withSpan<T>(
  name: string,
  fn: (span: Span) => Promise<T>,
  options?: SpanOptions,
): Promise<T> {
  const tracer = trace.getTracer(TRACER_NAME);

  return withZeroDataRetention(options?.zeroDataRetention, () =>
    tracer.startActiveSpan(
      name,
      { kind: options?.kind, attributes: cleanAttributes(options?.attributes) },
      async span => {
        try {
          const result = await fn(span);
          if (!erroredSpans.has(span)) {
            span.setStatus({ code: SpanStatusCode.OK });
          }
          return result;
        } catch (error) {
          recordSpanException(span, error);
          throw error;
        } finally {
          span.end();
        }
      },
    ),
  );
}

/**
 * Marks a span as failed and attaches the error as an exception event, for
 * failures that are handled (returned) rather than thrown out of `withSpan`.
 * The span also gets `error.expected` (see `EXPECTED_ERROR`) and, for errors
 * that carry a string `code` such as `TransportableError`, `error.code`.
 */
export function recordSpanException(span: Span, error: unknown): void {
  erroredSpans.add(span);
  if (typeof error === "object" && error !== null) {
    recordedErrors.add(error);
  }
  span.recordException(error instanceof Error ? error : String(error));
  span.setStatus({
    code: SpanStatusCode.ERROR,
    message: error instanceof Error ? error.message : String(error),
  });

  const code =
    typeof error === "object" && error !== null && "code" in error
      ? (error as { code?: unknown }).code
      : undefined;
  span.setAttribute("error.expected", isExpectedError(error));
  if (typeof code === "string") {
    span.setAttribute("error.code", code);
  }
}

/**
 * Records an error that escaped every handler, such as an Express 500. An
 * error that a `withSpan` already recorded (a traced controller that threw)
 * is left alone; the Express error handler runs after that span ended, so
 * recording it again would count the failure twice. Otherwise it goes on the
 * active span when there is one, or on a standalone `api.unhandled_error`
 * span, so routes without a root span still produce an exception event.
 */
export function recordUnhandledException(
  error: unknown,
  attributes?: SpanAttributeInput,
): void {
  if (
    typeof error === "object" &&
    error !== null &&
    recordedErrors.has(error)
  ) {
    return;
  }

  const active = trace.getActiveSpan();
  if (active) {
    recordSpanException(active, error);
    if (attributes) {
      setSpanAttributes(active, attributes);
    }
    return;
  }

  const span = trace.getTracer(TRACER_NAME).startSpan("api.unhandled_error", {
    kind: SpanKind.SERVER,
    attributes: cleanAttributes(attributes),
  });
  recordSpanException(span, error);
  span.end();
}

export function setSpanAttributes(
  span: Span,
  attributes: SpanAttributeInput,
): void {
  const cleaned = cleanAttributes(attributes);
  if (!cleaned) {
    return;
  }

  span.setAttributes(cleaned);

  // Flagging a live, recording span as ZDR also covers everything started under
  // it from now on, plus spans of the trace that are still in flight. A
  // non-recording span needs no registry entry: its descendants are already
  // dropped by parent-based sampling.
  const spanContext = span.spanContext();
  if (
    span.isRecording() &&
    hasZeroDataRetentionAttribute(cleaned) &&
    isSpanContextValid(spanContext)
  ) {
    markTraceZeroDataRetention(spanContext.traceId);
  }
}
