const NUMERIC_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const EPOCH_SECONDS_THRESHOLD = 1_000_000_000;
const EPOCH_MS_THRESHOLD = 1_000_000_000_000;

function readHeader(headers: unknown, targetName: string): string | undefined {
  if (!headers || typeof headers !== "object") return undefined;

  const maybeGetter = headers as { get?: unknown };
  if (typeof maybeGetter.get === "function") {
    const val = (maybeGetter as { get(name: string): unknown }).get(targetName);
    if (typeof val === "string") {
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    if (typeof val === "number" && Number.isFinite(val)) {
      return String(val);
    }
  }

  const lowerTarget = targetName.toLowerCase();
  for (const [key, raw] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() !== lowerTarget) continue;
    const first = Array.isArray(raw) ? raw[0] : raw;
    if (typeof first === "string") {
      const trimmed = first.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    if (typeof first === "number" && Number.isFinite(first)) {
      return String(first);
    }
  }
  return undefined;
}

function parseNonNegativeNumber(raw: string): number | undefined {
  if (!NUMERIC_RE.test(raw)) return undefined;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

function parseRetryAfterHeader(raw: string | undefined, nowMs: number): number | undefined {
  if (!raw) return undefined;
  if (NUMERIC_RE.test(raw)) {
    return parseNonNegativeNumber(raw);
  }
  const timestampMs = Date.parse(raw);
  if (!Number.isFinite(timestampMs)) return undefined;
  return Math.max(0, (timestampMs - nowMs) / 1000);
}

function parseRateLimitResetHeader(raw: string | undefined, nowMs: number): number | undefined {
  if (!raw) return undefined;
  if (NUMERIC_RE.test(raw)) {
    const num = parseNonNegativeNumber(raw);
    if (num === undefined) return undefined;
    if (num >= EPOCH_MS_THRESHOLD) return num / 1000;
    if (num >= EPOCH_SECONDS_THRESHOLD) return num;
    return nowMs / 1000 + num;
  }
  const timestampMs = Date.parse(raw);
  if (!Number.isFinite(timestampMs) || timestampMs < 0) return undefined;
  return timestampMs / 1000;
}

export interface RateLimitErrorMetadata {
  retryAfter?: number;
  rateLimitReset?: number;
}

/**
 * Extracts typed rate-limit backoff metadata (`retryAfter` in seconds,
 * `rateLimitReset` normalized to Unix epoch seconds) from HTTP response
 * headers and optional `retry_after_seconds` body fallback.
 */
export function rateLimitMetadata(
  headers: unknown,
  body: unknown,
  nowMs = Date.now(),
): RateLimitErrorMetadata {
  const retryAfterHeader = readHeader(headers, "retry-after");
  let retryAfter = parseRetryAfterHeader(retryAfterHeader, nowMs);

  if (retryAfter === undefined && body && typeof body === "object") {
    const bodySeconds = (body as { retry_after_seconds?: unknown }).retry_after_seconds;
    if (typeof bodySeconds === "number" && Number.isFinite(bodySeconds) && bodySeconds >= 0) {
      retryAfter = bodySeconds;
    }
  }

  const rateLimitReset =
    parseRateLimitResetHeader(readHeader(headers, "ratelimit-reset"), nowMs) ??
    parseRateLimitResetHeader(readHeader(headers, "x-ratelimit-reset"), nowMs);

  const metadata: RateLimitErrorMetadata = {};
  if (retryAfter !== undefined) metadata.retryAfter = retryAfter;
  if (rateLimitReset !== undefined) metadata.rateLimitReset = rateLimitReset;
  return metadata;
}
