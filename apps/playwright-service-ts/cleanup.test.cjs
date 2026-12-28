const assert = require('node:assert/strict');
const { before, test } = require('node:test');

// Service logs on stdout can corrupt Node 22's test runner messages.
console.log = () => {};

// Exercise the real Express handlers without opening sockets or Chromium.
// Only their I/O boundaries are replaced; semaphore and cleanup code are real.
const handlers = new Map();
let scenario = {};
let contexts = [];
const browser = {
  isConnected: () => true,
  on() {},
  async newContext() {
    const behavior = scenario;
    const page = {
      closeCalls: 0,
      async close() {
        this.closeCalls++;
        if (behavior.pageClose === 'reject') throw new Error('Page crashed');
        if (behavior.pageClose === 'hang') await new Promise(() => {});
      },
      async goto() {
        if (behavior.gotoGate) await behavior.gotoGate;
        return {
          status: () => 200,
          allHeaders: async () => ({ 'content-type': 'text/html' }),
        };
      },
      url: () => 'https://example.com/',
      async waitForTimeout() {},
      async waitForSelector() {},
      async content() {
        return '<html>test</html>';
      },
    };
    const context = {
      page,
      closeCalls: 0,
      async route() {},
      async newPage() {
        if (behavior.newPageFails) throw new Error('Page could not open');
        return page;
      },
      async close() {
        this.closeCalls++;
        if (behavior.contextClose === 'reject')
          throw new Error('Context crashed');
        if (behavior.contextClose === 'hang') await new Promise(() => {});
      },
    };
    contexts.push(context);
    return context;
  },
};

// Seed the require cache so api.ts loads these instead of the real packages.
const stub = (name, exports) => {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};

const response = () => ({
  statusCode: 200,
  body: undefined,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

before(async () => {
  process.env.MAX_CONCURRENT_PAGES = '1';
  process.env.CLOSE_TIMEOUT_MS = '1000';
  process.env.HEALTH_STALL_THRESHOLD_MS = '180000';
  process.env.ALLOW_LOCAL_WEBHOOKS = 'true';
  process.env.BLOCK_MEDIA = 'false';
  delete process.env.PROXY_SERVER;
  const express = () => ({
    use() {},
    get(path, handler) {
      handlers.set(`GET ${path}`, handler);
    },
    post(path, handler) {
      handlers.set(`POST ${path}`, handler);
    },
    listen(_port, ready) {
      ready();
    },
  });
  express.json = () => () => {};
  stub('express', express);
  stub('dotenv', { config() {} });
  stub('playwright', { chromium: { launch: async () => browser } });
  stub('proxy-chain', {
    Server: class {
      port = 12345;
      async listen() {}
    },
    RequestError: class extends Error {},
  });
  require('./api.ts');
  await new Promise((resolve) => setImmediate(resolve));
});

for (const behavior of [
  {},
  { pageClose: 'reject' },
  { contextClose: 'reject' },
  { pageClose: 'reject', contextClose: 'reject' },
  { pageClose: 'hang' },
  { contextClose: 'hang' },
  { pageClose: 'hang', contextClose: 'hang' },
  { newPageFails: true },
]) {
  test(
    `cleanup restores capacity after ${JSON.stringify(behavior)}`,
    { timeout: 5000 },
    async () => {
      scenario = behavior;
      contexts = [];
      const result = response();
      const startedAt = performance.now();
      await handlers.get('POST /scrape')(
        { body: { url: 'https://example.com/' } },
        result,
      );
      assert.equal(result.statusCode, behavior.newPageFails ? 500 : 200);
      assert.ok(
        performance.now() - startedAt < 1800,
        'cleanup must take at most one CLOSE_TIMEOUT_MS',
      );
      assert.equal(contexts[0].closeCalls, 1, 'context cleanup must still run');
      assert.equal(contexts[0].page.closeCalls, behavior.newPageFails ? 0 : 1);

      scenario = {};
      const health = response();
      await handlers.get('GET /health')({}, health);
      assert.equal(
        health.body.availablePermits,
        1,
        'release exactly one permit',
      );
      assert.equal(health.body.queuedRequests, 0);

      const next = response();
      await handlers.get('POST /scrape')(
        { body: { url: 'https://example.com/' } },
        next,
      );
      assert.equal(next.statusCode, 200, 'the next request must not hang');
    },
  );
}

// Occupy the only permit with a scrape that stays in navigation, move the clock
// forward, and report what /health says while it is still running.
const healthDuringScrape = async (t, body, elapsedMs) => {
  let finish;
  scenario = { gotoGate: new Promise((resolve) => (finish = resolve)) };
  contexts = [];
  const now = Date.now();
  const result = response();
  const scrape = handlers.get('POST /scrape')(
    { body: { url: 'https://example.com/', ...body } },
    result,
  );
  while (contexts.length === 0) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  scenario = {};
  t.mock.method(Date, 'now', () => now + elapsedMs);
  const health = response();
  await handlers.get('GET /health')({}, health);
  const contextsOpened = contexts.length;
  t.mock.restoreAll();
  finish();
  await scrape;
  assert.equal(result.statusCode, 200);
  return { health, contextsOpened };
};

for (const [name, body, elapsedMs] of [
  ['a long timeout', { timeout: 600_000 }, 700_000],
  ['a long wait_after_load', { wait_after_load: 600_000 }, 700_000],
  [
    'a long selector wait',
    { timeout: 300_000, check_selector: '#ready' },
    700_000,
  ],
  ['no timeout', { timeout: 0 }, 86_400_000],
]) {
  test(`health stays healthy while saturated by a scrape with ${name}`, async (t) => {
    const { health } = await healthDuringScrape(t, body, elapsedMs);
    assert.equal(health.statusCode, 200);
    assert.equal(health.body.status, 'healthy');
    assert.equal(health.body.availablePermits, 0);
  });
}

test('health reports a stall without probing once every scrape is overdue', async (t) => {
  const { health, contextsOpened } = await healthDuringScrape(
    t,
    { timeout: 15_000 },
    200_000,
  );
  assert.equal(health.statusCode, 503);
  assert.equal(health.body.status, 'stalled');
  assert.equal(health.body.activePages, 1);
  assert.equal(contextsOpened, 1, 'the probe must not open a context');
});

for (const behavior of [
  { pageClose: 'hang' },
  { contextClose: 'hang' },
  { newPageFails: true },
]) {
  test(
    `health probe answers 503 and cleans up after ${JSON.stringify(behavior)}`,
    { timeout: 5000 },
    async () => {
      scenario = behavior;
      contexts = [];
      const health = response();
      await handlers.get('GET /health')({}, health);
      assert.equal(health.statusCode, 503);
      assert.equal(health.body.status, 'unhealthy');
      assert.equal(contexts[0].closeCalls, 1);
    },
  );
}
