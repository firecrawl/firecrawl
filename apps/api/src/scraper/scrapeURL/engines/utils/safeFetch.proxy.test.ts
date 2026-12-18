import { once } from "node:events";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { connect } from "node:net";
import type { Socket } from "node:net";
import { Agent, fetch, interceptors, MockAgent, request } from "undici";
import type { Dispatcher } from "undici";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const config = vi.hoisted(() => ({
  ALLOW_LOCAL_WEBHOOKS: false as boolean | undefined,
  PROXY_SERVER: undefined as string | undefined,
  PROXY_USERNAME: undefined as string | undefined,
  PROXY_PASSWORD: undefined as string | undefined,
}));

vi.mock("../../../../config", () => ({ config }));

import {
  getSecureDispatcher as getSecureDispatcherWithoutProxy,
  InsecureConnectionError,
  PlainHttpThroughProxyError,
  rejectPlainHttpTargets,
  rejectPrivateIPLiteralTargets,
} from "./safeFetch";
import type {
  getSecureDispatcher,
  getSecureDispatcherNoCookies,
} from "./safeFetch";

interface SafeFetchModule {
  getSecureDispatcher: typeof getSecureDispatcher;
  getSecureDispatcherNoCookies: typeof getSecureDispatcherNoCookies;
  InsecureConnectionError: typeof InsecureConnectionError;
  PlainHttpThroughProxyError: typeof PlainHttpThroughProxyError;
}

const previousAllowLocalWebhooks = config.ALLOW_LOCAL_WEBHOOKS;

afterEach(() => {
  config.ALLOW_LOCAL_WEBHOOKS = previousAllowLocalWebhooks;
});

function invoke(
  origin: string,
  interceptor: Dispatcher.DispatcherComposeInterceptor = rejectPrivateIPLiteralTargets,
) {
  const inner = vi.fn<Dispatcher.Dispatch>(() => true);
  const onError = vi.fn();
  const dispatch = interceptor(inner);

  const accepted = dispatch(
    {
      origin,
      path: "/",
      method: "GET",
    },
    { onError },
  );

  return { accepted, inner, onError };
}

async function listen(server: Server, host?: string) {
  server.listen(0, host);
  await once(server, "listening");

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected a TCP test server");
  }

  return address.port;
}

async function close(server: Server) {
  server.closeAllConnections();
  server.close();
  await once(server, "close");
}

function createTarget() {
  const target = { hits: 0, server: createServer() };
  target.server.on("request", (_req, res) => {
    target.hits += 1;
    res.end("private target reached");
  });
  return target;
}

function createConnectProxy() {
  const proxy = { connections: 0, server: createServer() };
  const tunnels = new Set<Socket>();
  proxy.server.on("connection", () => {
    proxy.connections += 1;
  });
  proxy.server.on("connect", (req, clientSocket: Socket, head) => {
    const [host, port] = (req.url ?? "").split(":");
    const upstream = connect(Number(port), host, () => {
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    tunnels.add(clientSocket).add(upstream);
    upstream.on("error", () => clientSocket.destroy());
    clientSocket.on("error", () => upstream.destroy());
  });
  const closeProxy = async () => {
    tunnels.forEach(socket => socket.destroy());
    await close(proxy.server);
  };
  return Object.assign(proxy, { close: closeProxy });
}

describe("proxy destination IP-literal guard", () => {
  it("rejects an IPv4 loopback target before dispatch", () => {
    config.ALLOW_LOCAL_WEBHOOKS = false;

    const { accepted, inner, onError } = invoke("http://127.0.0.1:9911");

    expect(accepted).toBe(true);
    expect(inner).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0][0]).toBeInstanceOf(InsecureConnectionError);
  });

  it("rejects a bracketed IPv6 loopback target before dispatch", () => {
    config.ALLOW_LOCAL_WEBHOOKS = false;

    const { inner, onError } = invoke("http://[::1]:9911");

    expect(inner).not.toHaveBeenCalled();
    expect(onError.mock.calls[0][0]).toBeInstanceOf(InsecureConnectionError);
  });

  it("passes a public IP literal to the underlying dispatcher", () => {
    config.ALLOW_LOCAL_WEBHOOKS = false;

    const { inner, onError } = invoke("https://93.184.216.34/");

    expect(inner).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
  });

  it("preserves the explicit local-network opt-in", () => {
    config.ALLOW_LOCAL_WEBHOOKS = true;

    const { inner, onError } = invoke("http://127.0.0.1:9911");

    expect(inner).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
  });

  it.each([
    "http://2130706433",
    "http://0x7f.0.0.1",
    "http://0177.0.0.1",
    "http://127.1",
    "http://127.0.0.1.",
    "http://0",
    "http://10.0.0.1",
    "http://169.254.169.254",
    "http://[::ffff:127.0.0.1]",
    "http://[fc00::1]",
    "http://localhost",
    "http://LOCALHOST.",
    "http://api.localhost",
    "http://metadata.google.internal",
    "http://metadata.goog",
    "http://[64:ff9b::127.0.0.1]",
    "http://[64:ff9b:1::1]",
    "http://[::127.0.0.1]",
    "http://[2002:7f00:1::1]",
  ])("rejects the private target %s before dispatch", origin => {
    config.ALLOW_LOCAL_WEBHOOKS = false;

    const { inner, onError } = invoke(origin);

    expect(inner).not.toHaveBeenCalled();
    expect(onError.mock.calls[0][0]).toBeInstanceOf(InsecureConnectionError);
  });

  it.each([
    "https://example.com",
    "http://localhost.example.com",
    "https://[2606:4700:4700::1111]",
  ])("passes the public target %s to the underlying dispatcher", origin => {
    config.ALLOW_LOCAL_WEBHOOKS = false;

    const { inner, onError } = invoke(origin);

    expect(inner).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
  });

  it("re-applies the guard when the redirect interceptor follows a Location", async () => {
    config.ALLOW_LOCAL_WEBHOOKS = false;
    let redirectorHits = 0;

    const privateTarget = createTarget();
    const privateTargetPort = await listen(privateTarget.server, "127.0.0.1");

    const redirector = createServer((_req, res) => {
      redirectorHits += 1;
      res.writeHead(302, {
        location: `http://127.0.0.1:${privateTargetPort}/secret`,
      });
      res.end();
    });
    const redirectorPort = await listen(redirector, "127.0.0.1");

    const dispatcher = new Agent({
      connect: {
        lookup: (_hostname, options, callback) =>
          options.all
            ? callback(null, [{ address: "127.0.0.1", family: 4 }])
            : callback(null, "127.0.0.1", 4),
      },
    }).compose(
      rejectPrivateIPLiteralTargets,
      interceptors.redirect({ maxRedirections: 5 }),
    );

    try {
      await expect(
        request(`http://redirector.test:${redirectorPort}/start`, {
          dispatcher,
        }),
      ).rejects.toBeInstanceOf(InsecureConnectionError);
      expect(redirectorHits).toBe(1);
      expect(privateTarget.hits).toBe(0);
    } finally {
      await dispatcher.close();
      await close(redirector);
      await close(privateTarget.server);
    }
  });
});

describe("zero data retention plain-http guard", () => {
  it.each([
    "http://example.com",
    "http://93.184.216.34:8080",
    "HTTP://EXAMPLE.COM",
  ])("rejects the plain-http target %s before dispatch", origin => {
    const { accepted, inner, onError } = invoke(origin, rejectPlainHttpTargets);

    expect(accepted).toBe(true);
    expect(inner).not.toHaveBeenCalled();
    expect(onError.mock.calls[0][0]).toBeInstanceOf(PlainHttpThroughProxyError);
  });

  it("passes an https target to the underlying dispatcher", () => {
    const { inner, onError } = invoke(
      "https://example.com",
      rejectPlainHttpTargets,
    );

    expect(inner).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
  });

  it("fails closed on a malformed origin", () => {
    const { inner, onError } = invoke("not a url", rejectPlainHttpTargets);

    expect(inner).not.toHaveBeenCalled();
    expect(onError.mock.calls[0][0]).toBeInstanceOf(PlainHttpThroughProxyError);
  });

  it("re-applies the guard when a redirect downgrades to http", async () => {
    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    mockAgent
      .get("https://secure.test")
      .intercept({ path: "/start", method: "GET" })
      .reply(302, "", { headers: { location: "http://plain.test/secret" } });
    mockAgent
      .get("http://plain.test")
      .intercept({ path: "/secret", method: "GET" })
      .reply(200, "plain target reached");

    const dispatcher = mockAgent.compose(
      rejectPlainHttpTargets,
      interceptors.redirect({ maxRedirections: 5 }),
    );

    try {
      await expect(
        request("https://secure.test/start", { dispatcher }),
      ).rejects.toBeInstanceOf(PlainHttpThroughProxyError);
      expect(mockAgent.pendingInterceptors()).toHaveLength(1);
      expect(mockAgent.pendingInterceptors()[0].origin).toBe(
        "http://plain.test",
      );
    } finally {
      await mockAgent.close();
    }
  });

  it("leaves zero data retention http requests alone without a proxy", async () => {
    config.ALLOW_LOCAL_WEBHOOKS = true;
    const target = createTarget();
    const port = await listen(target.server, "127.0.0.1");

    try {
      const response = await fetch(`http://127.0.0.1:${port}/secret`, {
        dispatcher: getSecureDispatcherWithoutProxy(false, {
          zeroDataRetention: true,
        }),
      });

      expect(response.status).toBe(200);
      expect(target.hits).toBe(1);
    } finally {
      await close(target.server);
    }
  });
});

describe("getSecureDispatcher with PROXY_SERVER configured", () => {
  const target = createTarget();
  const proxy = createConnectProxy();
  let targetUrl: string;
  let safeFetch: SafeFetchModule;

  beforeAll(async () => {
    targetUrl = `http://127.0.0.1:${await listen(target.server, "127.0.0.1")}/secret`;
    config.PROXY_SERVER = `http://127.0.0.1:${await listen(proxy.server, "127.0.0.1")}`;
    vi.resetModules();
    safeFetch = await import("./safeFetch.js");
  });

  afterAll(async () => {
    config.PROXY_SERVER = undefined;
    await proxy.close();
    await close(target.server);
  });

  it("never opens a proxy tunnel to a private IP literal", async () => {
    config.ALLOW_LOCAL_WEBHOOKS = false;
    const proxyConnections = proxy.connections;
    const targetHits = target.hits;

    const error = await fetch(targetUrl, {
      dispatcher: safeFetch.getSecureDispatcher(),
    }).catch((error_: unknown) => error_);

    expect(error).toBeInstanceOf(TypeError);
    if (!(error instanceof TypeError)) {
      throw new Error("Expected TypeError");
    }
    expect(error.cause).toBeInstanceOf(safeFetch.InsecureConnectionError);
    expect(proxy.connections).toBe(proxyConnections);
    expect(target.hits).toBe(targetHits);
  });

  it("reaches a local target through the proxy when ALLOW_LOCAL_WEBHOOKS is set", async () => {
    config.ALLOW_LOCAL_WEBHOOKS = true;
    const proxyConnections = proxy.connections;

    const response = await fetch(targetUrl, {
      dispatcher: safeFetch.getSecureDispatcher(),
    });

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("private target reached");
    expect(proxy.connections).toBeGreaterThan(proxyConnections);
  });

  it("never sends a zero data retention http request to the proxy", async () => {
    config.ALLOW_LOCAL_WEBHOOKS = true;
    const proxyConnections = proxy.connections;
    const targetHits = target.hits;

    const error = await fetch(targetUrl, {
      dispatcher: safeFetch.getSecureDispatcher(false, {
        zeroDataRetention: true,
      }),
    }).catch((error_: unknown) => error_);

    expect(error).toBeInstanceOf(TypeError);
    if (!(error instanceof TypeError)) {
      throw new Error("Expected TypeError");
    }
    expect(error.cause).toBeInstanceOf(safeFetch.PlainHttpThroughProxyError);
    expect(error.cause).toBeInstanceOf(safeFetch.InsecureConnectionError);
    expect(proxy.connections).toBe(proxyConnections);
    expect(target.hits).toBe(targetHits);
  });

  it("never sends a zero data retention http webhook to the proxy", async () => {
    config.ALLOW_LOCAL_WEBHOOKS = true;
    const proxyConnections = proxy.connections;

    const error = await fetch(targetUrl, {
      method: "POST",
      body: "{}",
      dispatcher: safeFetch.getSecureDispatcherNoCookies(false, {
        zeroDataRetention: true,
      }),
    }).catch((error_: unknown) => error_);

    expect(error).toBeInstanceOf(TypeError);
    if (!(error instanceof TypeError)) {
      throw new Error("Expected TypeError");
    }
    expect(error.cause).toBeInstanceOf(safeFetch.PlainHttpThroughProxyError);
    expect(proxy.connections).toBe(proxyConnections);
  });
});
