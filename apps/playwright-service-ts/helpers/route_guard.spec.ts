import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  closeBrowserContext,
  createRouteErrorGuard,
  installUnhandledRejectionGuard,
  isRecoverablePlaywrightRejection,
  isTransientRouteError,
  redactUrlsInText,
  sanitizeUrlForLog,
} from './route_guard';

const createMockLogger = () => {
  const warnings: unknown[][] = [];
  const errors: unknown[][] = [];
  return {
    logger: {
      warn: (...args: unknown[]) => warnings.push(args),
      error: (...args: unknown[]) => errors.push(args),
    },
    warnings,
    errors,
  };
};

test('classifies Playwright GC eviction, stale Fetch interceptions, multi-hop causes, and rejects non-stale Fetch or disallowed causes', () => {
  const gcAbort = new Error(
    'route.abort: The object has been collected to prevent unbounded heap growth.',
  );
  const gcContinue = new Error(
    'route.continue: The object has been collected to prevent unbounded heap growth.',
  );
  for (const err of [
    gcAbort,
    gcContinue,
    new Error('route.continue: Route is already handled!'),
    new Error(
      'Protocol error (Fetch.continueRequest): No resource with given identifier found',
    ),
    new Error('Protocol error (Fetch.failRequest): Invalid InterceptionId.'),
    new Error(
      'Protocol error (Fetch.continueRequest): Session closed. Most likely the page has been closed.',
    ),
    new Error(
      '"Target page, context or browser has been closed" while running route callback.',
    ),
    new Error('route.abort: Target page, context or browser has been closed'),
  ]) {
    assert.equal(isTransientRouteError(err), true, err.message);
    assert.equal(isRecoverablePlaywrightRejection(err), true, err.message);
  }

  // TargetClosedError without route context is transient inside route handlers, not process-wide.
  const bareTargetClosed = new Error(
    'Target page, context or browser has been closed',
  );
  bareTargetClosed.name = 'TargetClosedError';
  assert.equal(isTransientRouteError(bareTargetClosed), true);
  assert.equal(isRecoverablePlaywrightRejection(bareTargetClosed), false);
  assert.equal(isTransientRouteError(new Error('Page crashed')), true);
  assert.equal(
    isRecoverablePlaywrightRejection(new Error('Page crashed')),
    false,
  );

  // Dead browser, generic session closed, non-stale Fetch CDP errors, disallowed Fetch, and programming bugs stay non-transient.
  for (const err of [
    new Error('Browser has been closed'),
    new Error('Database session closed unexpectedly'),
    new Error('Protocol error (Runtime.evaluate): SyntaxError'),
    new Error('Protocol error (Page.navigate): net::ERR_FAILED'),
    new Error('Protocol error (Network.setExtraHTTPHeaders): failed'),
    new Error('Protocol error (Fetch.enable): Internal error'),
    new Error('Protocol error (Fetch.fulfillRequest): Invalid base64 body'),
    new Error('Protocol error (Fetch.continueWithAuth): Unexpected challenge response'),
    new Error(
      'Protocol error (Fetch.fulfillRequest): Invalid http status code or phrase',
    ),
    new Error('route.abort: Unknown error code: bogus'),
    new TypeError('Cannot read properties of undefined'),
    new Error('listen EADDRINUSE :::3003'),
  ]) {
    assert.equal(isTransientRouteError(err), false, err.message);
    assert.equal(isRecoverablePlaywrightRejection(err), false, err.message);
  }

  // Multi-hop cause chain (3 hops) and circular cause graph.
  const hop3 = new Error(
    'The object has been collected to prevent unbounded heap growth.',
  );
  const hop2 = Object.assign(new Error('inner wrapper'), { cause: hop3 });
  const hop1 = Object.assign(new Error('outer wrapper'), { cause: hop2 });
  assert.equal(isTransientRouteError(hop1), true);
  assert.equal(isRecoverablePlaywrightRejection(hop1), true);

  const a: { message: string; cause?: unknown } = { message: 'cycle a' };
  const b: { message: string; cause?: unknown } = { message: 'cycle b', cause: a };
  a.cause = b;
  assert.equal(isTransientRouteError(a), false);
  assert.equal(isRecoverablePlaywrightRejection(a), false);

  // Disallowed protocol error is never suppressed — whether outer OR nested under a transient/callback wrapper.
  const disallowedWithCause = Object.assign(
    new Error('Protocol error (Fetch.fulfillRequest): Unsafe header'),
    { cause: hop3 },
  );
  assert.equal(isTransientRouteError(disallowedWithCause), false);
  assert.equal(isRecoverablePlaywrightRejection(disallowedWithCause), false);

  const nestedDisallowed = Object.assign(
    new Error('"Failed" while running route callback.'),
    {
      cause: new Error('Protocol error (Fetch.fulfillRequest): Unsafe header'),
    },
  );
  assert.equal(isTransientRouteError(nestedDisallowed), false);
  assert.equal(isRecoverablePlaywrightRejection(nestedDisallowed), false);
});

test('sanitizeUrlForLog and redactUrlsInText redact nested credentials, queries, and embedded error URLs', () => {
  assert.equal(
    sanitizeUrlForLog(
      'https://user:secret@example.com:8443/path/to/app.js?token=abc#section',
    ),
    'https://example.com:8443/path/to/app.js',
  );
  assert.equal(
    sanitizeUrlForLog('blob:https://user:pass@example.com/uuid-1?secret=1'),
    'blob:https://example.com/uuid-1',
  );
  assert.equal(
    sanitizeUrlForLog(
      'blob:blob:https://user:secret@example.com/path?token=1',
    ),
    'blob:blob:https://example.com/path',
  );
  assert.equal(
    sanitizeUrlForLog(
      'view-source:https://user:secret@example.com/path?token=1',
    ),
    'view-source:https://example.com/path',
  );
  assert.equal(
    sanitizeUrlForLog(
      'view-source:blob:https://user:secret@example.com/path?token=1',
    ),
    'view-source:blob:https://example.com/path',
  );
  assert.equal(
    sanitizeUrlForLog(' https://user:p@ss@example.com/path?token=1 '),
    'https://example.com/path',
  );
  assert.equal(
    sanitizeUrlForLog(' blob:https://user:secret@example.com/path?token=1'),
    'blob:https://example.com/path',
  );
  // Malformed URLs fail closed so raw or percent-encoded credentials cannot leak.
  assert.equal(
    sanitizeUrlForLog('https://user:p@ss@bad host/path?token=1'),
    '<invalid-url>',
  );
  assert.equal(
    sanitizeUrlForLog('https://user%3Asecret%40example.com:99999/path'),
    '<invalid-url>',
  );
  assert.equal(
    sanitizeUrlForLog('https://user%3Asecret%40example.com/path?token=1'),
    '<invalid-url>',
  );
  assert.equal(
    sanitizeUrlForLog('https://user:secret@host:badport/path'),
    '<invalid-url>',
  );
  assert.equal(
    sanitizeUrlForLog('blob:https://user%3Apass%40bad:99999/id'),
    'blob:<invalid-url>',
  );
  assert.equal(
    sanitizeUrlForLog('view-source:https://user%3Apass%40bad:99999/path'),
    'view-source:<invalid-url>',
  );
  assert.equal(
    sanitizeUrlForLog('not a valid url with secret=123'),
    '<invalid-url>',
  );
  const deepBlob = sanitizeUrlForLog(
    `${'blob:'.repeat(500)}https://user:secret@example.com/x?t=1`,
  );
  assert.equal(deepBlob.length <= 200, true);
  assert.doesNotMatch(deepBlob, /secret/);
  assert.equal(
    sanitizeUrlForLog('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA'),
    'data:image/png;base64',
  );
  assert.equal(sanitizeUrlForLog('about:blank'), 'about:blank');

  const redacted = redactUrlsInText(
    'Failed fetching https://admin:hunter2@example.com/api/v1?api_key=xyz#frag in callback',
  );
  assert.equal(
    redacted,
    'Failed fetching https://example.com/api/v1 in callback',
  );
  assert.equal(
    redactUrlsInText(
      'Failed fetching https://user%3Asecret%40example.com:99999/path?token=1 in callback',
    ),
    'Failed fetching <invalid-url> in callback',
  );
  assert.equal(
    redactUrlsInText(
      'Failed fetching blob:https://user%3Apass%40bad:99999/id in callback',
    ),
    'Failed fetching blob:<invalid-url> in callback',
  );
});

test('guardRouteHandler absorbs Playwright GC eviction with structured redacted logs and throttles warnings', async () => {
  let nowMs = 1_000;
  const { logger, warnings, errors } = createMockLogger();
  const guard = createRouteErrorGuard({
    logIntervalMs: 60_000,
    now: () => nowMs,
    logger,
  });

  let abortCalls = 0;
  const collectedRoute = {
    abort: async () => {
      abortCalls += 1;
      throw new Error(
        'route.abort: The object has been collected to prevent unbounded heap growth for https://user:pw@example.com/img.png?api_key=secret',
      );
    },
  };
  const req = { url: () => 'https://example.com/img.png?api_key=secret' };

  const wrapped = guard.guardRouteHandler((route: typeof collectedRoute) =>
    route.abort(),
  );

  await wrapped(collectedRoute, req);
  await wrapped(collectedRoute, req);
  await wrapped(collectedRoute, req);

  assert.equal(abortCalls, 3);
  assert.equal(errors.length, 0);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][0], 'Suppressed transient Playwright route error');
  assert.deepEqual(warnings[0][1], {
    source: 'route',
    reason: 'collected',
    url: 'https://example.com/img.png',
    count: 1,
    suppressed: 0,
    error:
      'route.abort: The object has been collected to prevent unbounded heap growth for https://example.com/img.png',
  });
  assert.doesNotMatch(JSON.stringify(warnings[0]), /api_key=secret|user:pw/);

  nowMs += 60_000;
  await wrapped(collectedRoute, req);
  assert.equal(warnings.length, 2);
  assert.deepEqual(warnings[1][1], {
    source: 'route',
    reason: 'collected',
    url: 'https://example.com/img.png',
    count: 4,
    suppressed: 2,
    error:
      'route.abort: The object has been collected to prevent unbounded heap growth for https://example.com/img.png',
  });
});

test('guardRouteHandler fails closed on unexpected errors, redacts error stack URLs, and absorbs post-settlement already-handled abort', async () => {
  const { logger, warnings, errors } = createMockLogger();
  const guard = createRouteErrorGuard({ logger });

  const abortCodes: Array<string | undefined> = [];
  const preSettlementRoute = {
    abort: async (code?: string) => {
      abortCodes.push(code);
    },
  };
  const preSettlementHandler = guard.guardRouteHandler(async () => {
    throw new Error(
      'Database session closed unexpectedly on https://user:secret@example.com/page?token=123',
    );
  });
  await preSettlementHandler(preSettlementRoute, {
    url: () => 'https://example.com/page?token=123',
  });
  assert.deepEqual(abortCodes, ['failed']);
  assert.equal(warnings.length, 0);
  assert.equal(errors.length, 1);
  assert.equal(errors[0][0], 'Unexpected error in Playwright route handler');
  assert.doesNotMatch(JSON.stringify(errors[0]), /token=123|user:secret/);

  let continued = 0;
  let postAbortCalls = 0;
  const postSettlementRoute = {
    continue: async () => {
      continued += 1;
    },
    abort: async () => {
      postAbortCalls += 1;
      throw new Error('Route is already handled!');
    },
  };
  const postSettlementHandler = guard.guardRouteHandler(
    async (route: typeof postSettlementRoute) => {
      await route.continue();
      throw new Error('post-settlement bug');
    },
  );
  await postSettlementHandler(postSettlementRoute, {
    url: () => 'https://example.com/ok',
  });
  assert.equal(continued, 1);
  assert.equal(postAbortCalls, 1);
  assert.equal(errors.length, 2);
});

test('installUnhandledRejectionGuard guards against double registration, survives route/GC rejections, and escalates fatal ones', () => {
  let nowMs = 5_000;
  const { logger, warnings, errors } = createMockLogger();
  const guard = createRouteErrorGuard({
    logIntervalMs: 60_000,
    now: () => nowMs,
    logger,
  });
  const emitter = new EventEmitter();
  const fatalReasons: unknown[] = [];

  const dispose1 = installUnhandledRejectionGuard({
    target: emitter,
    routeGuard: guard,
    logger,
    onFatal: (reason) => fatalReasons.push(reason),
  });
  const dispose2 = installUnhandledRejectionGuard({
    target: emitter,
    routeGuard: guard,
    logger,
    onFatal: (reason) => fatalReasons.push(reason),
  });

  assert.equal(dispose1, dispose2);
  assert.equal(emitter.listenerCount('unhandledRejection'), 1);

  try {
    emitter.emit(
      'unhandledRejection',
      new Error(
        'route.abort: The object has been collected to prevent unbounded heap growth.',
      ),
    );
    emitter.emit(
      'unhandledRejection',
      new Error(
        'route.continue: The object has been collected to prevent unbounded heap growth.',
      ),
    );
    assert.equal(fatalReasons.length, 0);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0][0], 'Suppressed transient Playwright route error');
    assert.deepEqual(warnings[0][1], {
      source: 'unhandled_rejection',
      reason: 'collected',
      count: 1,
      suppressed: 0,
      error:
        'route.abort: The object has been collected to prevent unbounded heap growth.',
    });

    nowMs += 60_000;
    emitter.emit(
      'unhandledRejection',
      new Error(
        'route.abort: The object has been collected to prevent unbounded heap growth.',
      ),
    );
    assert.equal(warnings.length, 2);
    assert.deepEqual(warnings[1][1], {
      source: 'unhandled_rejection',
      reason: 'collected',
      count: 3,
      suppressed: 1,
      error:
        'route.abort: The object has been collected to prevent unbounded heap growth.',
    });

    const browserClosed = new Error('Browser has been closed');
    const runtimeEval = new Error('Protocol error (Runtime.evaluate): SyntaxError');
    const genericSession = new Error('Database session closed unexpectedly');
    emitter.emit('unhandledRejection', browserClosed);
    emitter.emit('unhandledRejection', runtimeEval);
    emitter.emit('unhandledRejection', genericSession);

    assert.deepEqual(fatalReasons, [browserClosed, runtimeEval, genericSession]);
    assert.equal(errors.length, 3);
    assert.equal(
      errors[0][0],
      'Unhandled fatal promise rejection in Playwright service',
    );
  } finally {
    dispose1();
    dispose1();
  }

  assert.equal(emitter.listenerCount('unhandledRejection'), 0);
});

test('closeBrowserContext does not deadlock when unrouteAll or page.close hangs on stalled CDP Fetch requests', async () => {
  const { logger, warnings, errors } = createMockLogger();
  let unrouteCalled = 0;
  let unrouteOptions:
    | { behavior?: 'wait' | 'ignoreErrors' | 'default' }
    | undefined;
  let pageCloseOpts: { runBeforeUnload?: boolean } | undefined;
  let contextClosed = 0;
  const calls: string[] = [];

  const neverSettles = new Promise<void>(() => {});
  await closeBrowserContext(
    {
      unrouteAll: (options) => {
        unrouteCalled += 1;
        unrouteOptions = options;
        calls.push('unrouteAll');
        return neverSettles;
      },
      close: async () => {
        contextClosed += 1;
        calls.push('context.close');
      },
    },
    {
      page: {
        close: (opts) => {
          pageCloseOpts = opts;
          calls.push('page.close');
          return neverSettles;
        },
      },
      timeoutMs: 250,
      logger,
    },
  );

  assert.equal(unrouteCalled, 1);
  assert.deepEqual(unrouteOptions, { behavior: 'ignoreErrors' });
  assert.deepEqual(pageCloseOpts, { runBeforeUnload: false });
  assert.equal(contextClosed, 1);
  assert.deepEqual(calls, ['unrouteAll', 'page.close', 'context.close']);
  assert.equal(warnings.length, 0);
  assert.equal(errors.length, 0);
});

test('closeBrowserContext bounds wedged context.close with timeout and redacts non-transient close errors without throwing', async () => {
  const { logger, warnings } = createMockLogger();

  await closeBrowserContext(
    {
      close: () => new Promise<void>(() => {}),
    },
    { timeoutMs: 25, logger },
  );
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][0], 'Timed out closing Playwright browser context');
  assert.deepEqual(warnings[0][1], { timeoutMs: 25 });

  await closeBrowserContext(
    {
      close: async () => {
        const closed = new Error(
          'Target page, context or browser has been closed',
        );
        closed.name = 'TargetClosedError';
        throw closed;
      },
    },
    { timeoutMs: 250, logger },
  );
  assert.equal(warnings.length, 1);

  await closeBrowserContext(
    {
      close: async () => {
        throw new Error(
          'IPC disconnect while closing https://user:secret@example.com/private?token=xyz',
        );
      },
    },
    { timeoutMs: 250, logger },
  );
  assert.equal(warnings.length, 2);
  assert.equal(warnings[1][0], 'Failed to close Playwright browser context');
  assert.doesNotMatch(JSON.stringify(warnings[1]), /secret|token=xyz/);
});
