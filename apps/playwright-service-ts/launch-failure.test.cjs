const assert = require('node:assert/strict');
const net = require('node:net');
const { after, before, test } = require('node:test');
const { chromium } = require('playwright');

// Service logs on stdout can corrupt Node 22's test runner messages.
console.log = () => {};

// Runs the real Express app over HTTP; only the Chromium launch is replaced.
let launch;
let origin;
const servers = [];
const listen = net.Server.prototype.listen;

const fakeBrowser = () => {
  let onDisconnect;
  return {
    connected: true,
    isConnected() {
      return this.connected;
    },
    on(_event, handler) {
      onDisconnect = handler;
    },
    disconnect() {
      this.connected = false;
      onDisconnect();
    },
    async newContext() {
      return {
        async route() {},
        async close() {},
        newPage: async () => ({
          goto: async () => ({
            status: () => 200,
            allHeaders: async () => ({ 'content-type': 'text/html' }),
          }),
          content: async () => '<html>test</html>',
          url: () => 'https://example.com/',
          async close() {},
        }),
      };
    },
  };
};

const startupBrowser = fakeBrowser();

const scrape = () =>
  fetch(`${origin}/scrape`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://example.com/' }),
  });

before(async () => {
  process.env.PORT = '0';
  process.env.MAX_CONCURRENT_PAGES = '1';
  process.env.ALLOW_LOCAL_WEBHOOKS = 'true';
  process.env.BLOCK_MEDIA = 'false';
  net.Server.prototype.listen = function (...args) {
    servers.push(this);
    return listen.apply(this, args);
  };
  chromium.launch = () => launch();
  launch = async () => startupBrowser;
  require('./api.ts');
  // The SSRF proxy listens first, then the app.
  while (!servers[1]?.address()) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  origin = `http://127.0.0.1:${servers[1].address().port}`;
});

after(() => {
  net.Server.prototype.listen = listen;
  for (const server of servers) {
    server.close();
    server.closeAllConnections?.();
  }
});

test('scrape answers with JSON when the browser cannot relaunch, then recovers', async () => {
  assert.equal((await scrape()).status, 200);
  startupBrowser.disconnect();

  launch = async () => {
    throw new Error('Chromium failed to start');
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const failed = await scrape();
    assert.equal(failed.status, 500);
    assert.match(failed.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await failed.json(), {
      error: 'An error occurred while fetching the page.',
    });
  }

  launch = async () => fakeBrowser();
  const recovered = await scrape();
  assert.equal(recovered.status, 200);
  const health = await (await fetch(`${origin}/health`)).json();
  assert.equal(health.activePages, 0, 'failed launches must release permits');
});
