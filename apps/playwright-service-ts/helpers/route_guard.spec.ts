import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  createRouteErrorGuard,
  installUnhandledRejectionGuard,
  isRecoverablePlaywrightRejection,
  isTransientRouteError,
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

test('classifies Playwright GC eviction, route errors, multi-hop causes, and rejects broad non-route errors', () => {
  // Playwright GC eviction errors match both route and process scopes.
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

  // Dead browser, generic session closed, non-Fetch CDP, disallowed Fetch, and programming bugs stay non-transient.
  for (const err of [
    new Error('Browser has been closed'),
    new Error('Database session closed unexpectedly'),
    new Error('Protocol error (Runtime.evaluate): SyntaxError'),
    new Error('Protocol error (Page.navigate): net::ERR_FAILED'),
    new Error('Protocol error (Network.setExtraHTTPHeaders): failed'),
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

  // Disallowed protocol error is never suppressed even with a transient cause.
  const disallowedWithCause = Object.assign(
    new Error('Protocol error (Fetch.fulfillRequest): Unsafe header'),
    { cause: hop3 },
  );
  assert.equal(isTransientRouteError(disallowedWithCause), false);
  assert.equal(isRecoverablePlaywrightRejection(disallowedWithCause), false);
});

test('sanitizeUrlForLog redacts nested blob/view-source credentials, p@ss userinfo, queries, and data bodies', () => {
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
    sanitizeUrlForLog('https://user:p@ss@bad host/path?token=1'),
    'https://bad host/path',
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
});

test('guardRouteHandler absorbs Playwright GC eviction without a second abort and throttles warnings', async () => {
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
        'route.abort: The object has been collected to prevent unbounded heap growth.',
      );
    },
  };
  const req = { url: () => 'https://example.com/img.png?api_key=secret' };

  // Unawaited return promise must still be caught cleanly.
  const wrapped = guard.guardRouteHandler((route: typeof collectedRoute) =>
    route.abort(),
  );

  await wrapped(collectedRoute, req);
  await wrapped(collectedRoute, req);
  await wrapped(collectedRoute, req);

  // Only the handler's own abort() ran — never retried with a 2nd abort('failed').
  assert.equal(abortCalls, 3);
  assert.equal(errors.length, 0);
  assert.equal(warnings.length, 1);
  assert.match(String(warnings[0][0]), /reason=collected count=1\b/);
  assert.doesNotMatch(String(warnings[0][0]), /api_key=secret/);

  nowMs += 60_000;
  await wrapped(collectedRoute, req);
  assert.equal(warnings.length, 2);
  assert.match(
    String(warnings[1][0]),
    /reason=collected count=4 suppressed=2\b/,
  );
});

test('guardRouteHandler fails closed on pre-settlement errors and absorbs post-settlement already-handled abort', async () => {
  const { logger, warnings, errors } = createMockLogger();
  const guard = createRouteErrorGuard({ logger });

  // Pre-settlement unexpected error (even containing "session closed") triggers fail-closed abort('failed').
  const abortCodes: Array<string | undefined> = [];
  const preSettlementRoute = {
    abort: async (code?: string) => {
      abortCodes.push(code);
    },
  };
  const preSettlementHandler = guard.guardRouteHandler(async () => {
    throw new Error('Database session closed unexpectedly');
  });
  await preSettlementHandler(preSettlementRoute, {
    url: () => 'https://example.com/page',
  });
  assert.deepEqual(abortCodes, ['failed']);
  assert.equal(warnings.length, 0);
  assert.equal(errors.length, 1);

  // Post-settlement unexpected throw after route.continue() absorbs Route is already handled! with no 2nd error.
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
    assert.match(String(warnings[0][0]), /reason=collected count=1\b/);

    nowMs += 60_000;
    emitter.emit(
      'unhandledRejection',
      new Error(
        'route.abort: The object has been collected to prevent unbounded heap growth.',
      ),
    );
    assert.equal(warnings.length, 2);
    assert.match(
      String(warnings[1][0]),
      /reason=collected count=3 suppressed=1\b/,
    );

    // Dead browser and non-route protocol/generic errors MUST escalate to onFatal exactly once.
    const browserClosed = new Error('Browser has been closed');
    const runtimeEval = new Error('Protocol error (Runtime.evaluate): SyntaxError');
    const genericSession = new Error('Database session closed unexpectedly');
    emitter.emit('unhandledRejection', browserClosed);
    emitter.emit('unhandledRejection', runtimeEval);
    emitter.emit('unhandledRejection', genericSession);

    assert.deepEqual(fatalReasons, [browserClosed, runtimeEval, genericSession]);
    assert.equal(errors.length, 3);
  } finally {
    dispose1();
    dispose1(); // Idempotent dispose.
  }

  assert.equal(emitter.listenerCount('unhandledRejection'), 0);
});
