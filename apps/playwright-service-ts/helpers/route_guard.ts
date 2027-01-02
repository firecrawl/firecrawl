type Logger = Pick<Console, 'warn' | 'error'>;
type RequestLike = { url(): string };
type RouteLike = { abort(errorCode?: string): Promise<void>; request?: () => RequestLike };
type RejectionTarget = {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  off(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
};
type ClosablePage = {
  close(options?: { runBeforeUnload?: boolean }): Promise<void>;
};
type ClosableBrowserContext = {
  unrouteAll?: (options?: {
    behavior?: 'wait' | 'ignoreErrors' | 'default';
  }) => Promise<void>;
  close(): Promise<void>;
};
type TransientReason = 'collected' | 'already_handled' | 'fetch_protocol' | 'target_closed';

const DEFAULT_LOG_INTERVAL_MS = 60_000;
const DEFAULT_CONTEXT_CLOSE_TIMEOUT_MS = 5_000;
const MAX_CLASSIFY_LENGTH = 2048;
const MAX_LOG_LENGTH = 200;
const MAX_STACK_LOG_LENGTH = 1000;

const DISALLOWED_PROTOCOL_RE = /invalid http status code|unsafe header/i;
const COLLECTED_RE =
  /the object has been collected to prevent unbounded heap growth|object has been collected/i;
const ALREADY_HANDLED_RE = /route is already handled/i;
const ROUTE_API_PREFIX_RE = /\broute\.(?:abort|continue|fulfill|fallback|fetch):/i;
const ROUTE_CALLBACK_RE = /while running route callback/i;
const FETCH_STALE_RE =
  /no resource with given identifier|invalid interceptionid|request is not paused|interception id not found|cannot continue request/i;
const FETCH_STALE_PROTOCOL_RE =
  /protocol error\s*\(fetch\.(?:continuerequest|failrequest|fulfillrequest|continueresponse)\):\s*(?:no resource with given identifier|invalid interceptionid|request is not paused|interception id not found|cannot continue request|session closed|target closed|inspected target navigated or closed)/i;
const ROUTE_TARGET_CLOSED_RE =
  /target page, context or browser has been closed|target closed|page crashed|frame was detached|request context disposed|execution context was destroyed|cannot find context with specified id|(?:page|context)(?:\s+(?:has\s+been|was))?\s+closed/i;
const URL_TOKEN_RE =
  /(?:(?:blob:|view-source:)+)?(?:[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s"'<>)\]]+|data:[^\s"'<>)\]]+)/g;

const truncate = (s: string, max = MAX_LOG_LENGTH): string =>
  s.length <= max ? s : `${s.slice(0, max - 3)}...`;

const extractMessage = (error: unknown): string => {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message || error.name || 'Error';
  if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
    return (error as { message: string }).message || 'Error';
  }
  try {
    return String(error);
  } catch {
    return 'Unknown error';
  }
};

export const sanitizeUrlForLog = (rawUrl: string): string => {
  let prefix = '';
  let rest = rawUrl;
  for (let m: RegExpExecArray | null; (m = /^(blob:|view-source:)/i.exec(rest)); ) {
    if (prefix.length < MAX_LOG_LENGTH) prefix += m[1].toLowerCase();
    rest = rest.slice(m[1].length);
  }
  let cleaned: string;
  try {
    const parsed = new URL(rest);
    if (parsed.protocol === 'data:') {
      const comma = parsed.pathname.indexOf(',');
      cleaned = `data:${comma === -1 ? parsed.pathname : parsed.pathname.slice(0, comma)}`;
    } else if (parsed.host) {
      cleaned = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
    } else {
      cleaned = `${parsed.protocol}${parsed.pathname.split(/[?#]/, 1)[0]}`;
    }
  } catch {
    cleaned = rest.split(/[?#]/, 1)[0].replace(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/]*@/, '$1') || '<invalid-url>';
  }
  return truncate(`${prefix}${cleaned}`);
};

export const redactUrlsInText = (text: string): string =>
  text.replace(URL_TOKEN_RE, (raw) => sanitizeUrlForLog(raw));

const summarizeError = (error: unknown): string => {
  const firstLine =
    extractMessage(error)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? 'Unknown error';
  return truncate(redactUrlsInText(firstLine));
};

const serializeSafeError = (
  error: unknown,
): { name: string; message: string; stack?: string } => {
  const name = error instanceof Error && error.name ? error.name : 'Error';
  const message = truncate(redactUrlsInText(extractMessage(error)), MAX_LOG_LENGTH);
  const rawStack =
    error instanceof Error && typeof error.stack === 'string'
      ? error.stack
      : undefined;
  return rawStack
    ? {
        name,
        message,
        stack: truncate(redactUrlsInText(rawStack), MAX_STACK_LOG_LENGTH),
      }
    : { name, message };
};

const classifyChain = (error: unknown, includeTargetClosed: boolean): TransientReason | null => {
  const seen = new Set<unknown>();
  let matched: TransientReason | null = null;
  for (let cur: unknown = error; cur !== undefined && cur !== null && !seen.has(cur); ) {
    seen.add(cur);
    const name =
      cur instanceof Error
        ? cur.name
        : typeof cur === 'object' && typeof (cur as { name?: unknown }).name === 'string'
          ? (cur as { name: string }).name
          : '';
    const message = extractMessage(cur).slice(0, MAX_CLASSIFY_LENGTH);
    if (DISALLOWED_PROTOCOL_RE.test(message)) return null;
    if (matched === null) {
      if (COLLECTED_RE.test(message)) {
        matched = 'collected';
      } else if (ALREADY_HANDLED_RE.test(message)) {
        matched = 'already_handled';
      } else if (FETCH_STALE_RE.test(message) || FETCH_STALE_PROTOCOL_RE.test(message)) {
        matched = 'fetch_protocol';
      } else if (
        ROUTE_CALLBACK_RE.test(message) ||
        (ROUTE_API_PREFIX_RE.test(message) && ROUTE_TARGET_CLOSED_RE.test(message)) ||
        (includeTargetClosed && (name === 'TargetClosedError' || ROUTE_TARGET_CLOSED_RE.test(message)))
      ) {
        matched = 'target_closed';
      }
    }
    cur = typeof cur === 'object' ? (cur as { cause?: unknown }).cause : undefined;
  }
  return matched;
};

export const isTransientRouteError = (error: unknown): boolean => classifyChain(error, true) !== null;
export const isRecoverablePlaywrightRejection = (reason: unknown): boolean => classifyChain(reason, false) !== null;

export const createRouteErrorGuard = ({
  logIntervalMs = DEFAULT_LOG_INTERVAL_MS,
  now = () => Date.now(),
  logger = console as Logger,
}: { logIntervalMs?: number; now?: () => number; logger?: Logger } = {}) => {
  const buckets = new Map<string, { count: number; lastLoggedAt: number | null; suppressed: number }>();

  const warnThrottled = (
    source: 'route' | 'unhandled_rejection',
    reason: TransientReason,
    error: unknown,
    url?: string,
  ) => {
    const key = `${source}:${reason}`;
    const bucket = buckets.get(key) ?? { count: 0, lastLoggedAt: null, suppressed: 0 };
    buckets.set(key, bucket);
    bucket.count += 1;
    const t = now();
    if (bucket.lastLoggedAt !== null && t - bucket.lastLoggedAt < logIntervalMs) {
      bucket.suppressed += 1;
      return;
    }
    const suppressed = bucket.suppressed;
    bucket.suppressed = 0;
    bucket.lastLoggedAt = t;
    logger.warn('Suppressed transient Playwright route error', {
      source,
      reason,
      ...(url ? { url } : {}),
      count: bucket.count,
      suppressed,
      error: summarizeError(error),
    });
  };

  return {
    guardRouteHandler:
      <TRoute extends RouteLike, TRequest extends RequestLike>(
        handler: (route: TRoute, request: TRequest) => unknown | Promise<unknown>,
      ) =>
      async (route: TRoute, request: TRequest): Promise<void> => {
        try {
          await handler(route, request);
        } catch (error) {
          let safeUrl = '<unavailable>';
          try {
            const rawUrl = request ? request.url() : route.request?.().url();
            safeUrl = rawUrl ? sanitizeUrlForLog(rawUrl) : '<unknown>';
          } catch {}
          const reason = classifyChain(error, true);
          if (reason) {
            warnThrottled('route', reason, error, safeUrl);
            return;
          }
          logger.error('Unexpected error in Playwright route handler', {
            url: safeUrl,
            error: serializeSafeError(error),
          });
          try {
            await route.abort('failed');
          } catch (abortError) {
            if (!isTransientRouteError(abortError)) {
              logger.error('Failed to abort Playwright route after unexpected error', {
                url: safeUrl,
                error: summarizeError(abortError),
              });
            }
          }
        }
      },

    handleUnhandledRejection: (reason: unknown): boolean => {
      const transientReason = classifyChain(reason, false);
      if (!transientReason) return false;
      warnThrottled('unhandled_rejection', transientReason, reason);
      return true;
    },
  };
};

export type RouteErrorGuard = ReturnType<typeof createRouteErrorGuard>;

const activeGuards = new WeakMap<object, () => void>();

export const installUnhandledRejectionGuard = ({
  target = process as RejectionTarget,
  routeGuard = createRouteErrorGuard(),
  logger = console as Logger,
  onFatal = (reason: unknown) => {
    setImmediate(() => {
      throw reason;
    });
  },
}: { target?: RejectionTarget; onFatal?: (reason: unknown) => void; routeGuard?: RouteErrorGuard; logger?: Logger } = {}): (() => void) => {
  const existingDispose = activeGuards.get(target);
  if (existingDispose) return existingDispose;

  const listener = (reason: unknown) => {
    if (routeGuard.handleUnhandledRejection(reason)) return;
    logger.error('Unhandled fatal promise rejection in Playwright service', {
      error: serializeSafeError(reason),
    });
    onFatal(reason);
  };
  target.on('unhandledRejection', listener);
  const dispose = () => {
    if (activeGuards.get(target) !== dispose) return;
    target.off('unhandledRejection', listener);
    activeGuards.delete(target);
  };
  activeGuards.set(target, dispose);
  return dispose;
};

export const closeBrowserContext = async (
  context: ClosableBrowserContext | null | undefined,
  {
    page,
    timeoutMs = DEFAULT_CONTEXT_CLOSE_TIMEOUT_MS,
    logger = console as Logger,
  }: {
    page?: ClosablePage | null;
    timeoutMs?: number;
    logger?: Logger;
  } = {},
): Promise<void> => {
  if (!context && !page) return;

  // Trigger `unrouteAll({ behavior: 'ignoreErrors' })` without awaiting it:
  // Playwright synchronously clears `context._routes` and marks active
  // `RouteHandler` instances `_ignoreException = true` before its first
  // `await`, whereas awaiting `setNetworkInterceptionPatterns(..., kNoTimeout)`
  // can block indefinitely when an intercepted subresource is stalled in CDP
  // `Fetch` until `context.close()` disposes the browser context.
  if (context?.unrouteAll) {
    void Promise.resolve()
      .then(() => context.unrouteAll?.({ behavior: 'ignoreErrors' }))
      .catch(() => {});
  }

  let timedOut = false;
  const pageClose = page
    ? Promise.resolve()
        .then(() => page.close({ runBeforeUnload: false }))
        .catch((error: unknown) => {
          if (!timedOut && !isTransientRouteError(error)) {
            logger.warn('Failed to close Playwright page', {
              error: summarizeError(error),
            });
          }
        })
    : Promise.resolve();

  const contextClose = context
    ? Promise.resolve()
        .then(() => context.close())
        .catch((error: unknown) => {
          if (!timedOut && !isTransientRouteError(error)) {
            logger.warn('Failed to close Playwright browser context', {
              error: summarizeError(error),
            });
          }
        })
    : pageClose;

  const effectiveTimeoutMs = Math.max(1, timeoutMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve('timeout');
    }, effectiveTimeoutMs);
  });

  try {
    const outcome = await Promise.race([
      contextClose.then(() => 'closed' as const),
      timeoutPromise,
    ]);
    if (outcome === 'timeout') {
      logger.warn('Timed out closing Playwright browser context', {
        timeoutMs: effectiveTimeoutMs,
      });
    }
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
};
