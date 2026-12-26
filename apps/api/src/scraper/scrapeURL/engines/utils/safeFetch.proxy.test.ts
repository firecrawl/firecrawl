import { once } from "node:events";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { createSecureServer } from "node:http2";
import type { Http2SecureServer, ServerHttp2Session } from "node:http2";
import { connect } from "node:net";
import type { Socket } from "node:net";
import { Agent, fetch, interceptors, request } from "undici";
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
  InsecureConnectionError,
  rejectPrivateIPLiteralTargets,
} from "./safeFetch";
import type { getSecureDispatcher } from "./safeFetch";

interface SafeFetchModule {
  getSecureDispatcher: typeof getSecureDispatcher;
  InsecureConnectionError: typeof InsecureConnectionError;
}

const previousAllowLocalWebhooks = config.ALLOW_LOCAL_WEBHOOKS;

afterEach(() => {
  config.ALLOW_LOCAL_WEBHOOKS = previousAllowLocalWebhooks;
});

function invoke(origin: string) {
  const inner = vi.fn<Dispatcher.Dispatch>(() => true);
  const onError = vi.fn();
  const dispatch = rejectPrivateIPLiteralTargets(inner);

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
});

const SELF_SIGNED_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQDCBJPpxbzPPuW8
DxlXh4JXR56Qq7hT74yiD+PzZ2OznSnfpZOA2kmQ30ztuGNstr/oE5Ixwarcp+9P
0tFz321TeN/6PNmSb0MPay8Q9xjvylMSao2ydATTyKumoF0nqZfHlgQNu6uYGan7
/8qmZcVIJ09oJP29vFTxP7S6Nk40klHlQyBAwtT+IoRqWvBztnu+5Xuy8cIQP4er
WoKySMuuVsnU8kwwM+QbFKGipD1jnK1xUGaaUtNpStNqnUKwNtW4jsMRjR/FapPF
p8hHxOGrgHtZJ7lqZHi60TdrnaPQjvwe+drswJIM9cIPkyzyd0FBlg+CPGkmlUAC
4w0MjknjAgMBAAECggEAUyiXJWnlpYa1/UcTe5rPWQ2Pfz67AO75/jSFZbx41XGV
kxBrCp2FTp0HYhTYOK6TzqskzELQM0efoT0hHWM0fsSea6lNMCCUQ7WTNNhUTeMQ
fCJDnatwrj2ipQazJt7f+WHpVuGLiOPnIeXfPDb+uhBvTpocUAi697RwiCfimVEl
wOcETyKjG+AdkHn1WqXdiduIQsmm3f8H4rJcGZo2OpyU33s0ZK2ReZhIkOEoyzp+
BX9cN8wnmiQc4M0DpcSOZYwn2OtLdsGirFasmhfDFMBgE+BS9W3knsMxd/zEtKTs
UxTK6bfdCNJkE8fR0H0ozViFvl61fcPuBvyDeTorwQKBgQD3oSbHo6MfZ53vNbBu
rfzoV35jnWUN34fkMo8YkGGIH1nPb7xlShg/zR6OL86wk6ADFO43UFEmbVDGxlCn
OscA04pfKP/Zvb9EDVr/j5Ix1LiFlATbjkPPqZj3IRdIih0ycjKFHR/OtbpPoINT
8CNs1/VYsgYh47t9fdApqdc4MQKBgQDIk4BGQfYc4Fzxpfhf7/IwA5AfTJip/H9f
XAxVFJhANymaUdDxar9D7VdoSQYOL2BD7KzT0JeeFwvwavnVc0jATAgmi81D+EaF
RX5DG5GoYSFD8aSnhu0dGF3QrPemaamlJdCYOd3of+b0wZhkCvVPcOy/bTdkOD9q
F3gZacWyUwKBgQCcbbjJtJ1/YT1rt0bVJCP3wg2db/g+Y0684RN0OQDjtKpPWA5z
DfNzmmgK+jhfY2JZkAdL+fjJhZTZfL3GZmMAKqHmq0e0jSEeJDGv70ozIGXQPEk1
SRGdRU3UD5tdv6HiFDHF1TgapMIlOwi7JZ+7SlE6znsBPZNbGvc82oWSgQKBgQDA
rVEQLNUrsCwYxoLuRiW1Efck2gPdZ31EMbx3Dq2jIlqIsAezogPSUPEicOOsRL6J
AZaUc1DywNjrPxh4f6Jnd6JsxOeOX7X+2F8OQDGQOp4mEr9FX0vwIzQb/cx4xA//
YXAci5osepF2lXK6x/wXMDd9PIF1eMMSOzFX2E/dmQKBgCAfdmgO9yU1K2esVb8B
vLPuFWNiQ1UvmDaV4DDc10JQH64R/yv7HsmRf5C+oPjUbgfXyn+SLdtaVKWtyDtk
8ajWWfZ2tqtXT31VdeJLjkABT+BU9H3u5YyrSPNIcGMgNSLjmb/DuWaclrIT6+hL
9g/pFxnn4mOVBYdX1GyDHhBD
-----END PRIVATE KEY-----`;

const SELF_SIGNED_CERT = `-----BEGIN CERTIFICATE-----
MIICyTCCAbGgAwIBAgIJAMikv3+5vuPnMA0GCSqGSIb3DQEBCwUAMBQxEjAQBgNV
BAMMCWxvY2FsaG9zdDAeFw0yNjA2MjIxNzQ0NThaFw0zNjA2MTkxNzQ0NThaMBQx
EjAQBgNVBAMMCWxvY2FsaG9zdDCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoC
ggEBAMIEk+nFvM8+5bwPGVeHgldHnpCruFPvjKIP4/NnY7OdKd+lk4DaSZDfTO24
Y2y2v+gTkjHBqtyn70/S0XPfbVN43/o82ZJvQw9rLxD3GO/KUxJqjbJ0BNPIq6ag
XSepl8eWBA27q5gZqfv/yqZlxUgnT2gk/b28VPE/tLo2TjSSUeVDIEDC1P4ihGpa
8HO2e77le7LxwhA/h6tagrJIy65WydTyTDAz5BsUoaKkPWOcrXFQZppS02lK02qd
QrA21biOwxGNH8Vqk8WnyEfE4auAe1knuWpkeLrRN2udo9CO/B752uzAkgz1wg+T
LPJ3QUGWD4I8aSaVQALjDQyOSeMCAwEAAaMeMBwwGgYDVR0RBBMwEYIJbG9jYWxo
b3N0hwR/AAABMA0GCSqGSIb3DQEBCwUAA4IBAQCqlZaFVPZ69S25OVzEPiRClsEe
NcpBmGwwEl3Yn+hmMXspBaubv2cHWKL+KRm3C9FicD/FqwTxjVqBmizZRFUETS/r
vTBEKE2lwXUVUbMZtCJ+NPszXh00PFjHO/Z/1poG+ZiMEXWB+nYJRDxUIt5BmK9W
GRxVxKHLId8rqcGyQk/hdjhg8xd9jINKN6T378ZHv1t+Z1WAWLwA4oZeiWwD7kEF
3IDQNbcl65aq2Qw6IDw+6bnCLc54A3BiU7miHDlNiP9rgjqf3cYzutTiem8L7DbY
SDXcSDjxdKJmewIopBnycE2rAU4/O7AivhFA0iqQ/KAD27s6l/7rtO+LH6za
-----END CERTIFICATE-----`;

function createH2Target() {
  const sessions = new Set<ServerHttp2Session>();
  const sockets = new Set<Socket>();
  const server: Http2SecureServer = createSecureServer(
    {
      key: SELF_SIGNED_KEY,
      cert: SELF_SIGNED_CERT,
      allowHTTP1: true,
    },
    (req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(req.httpVersion);
    },
  );
  server.on("session", session => {
    sessions.add(session);
    session.on("close", () => sessions.delete(session));
  });
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  const listenH2 = async () => {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected a TCP test server");
    }
    return address.port;
  };

  const closeH2 = async () => {
    sessions.forEach(session => session.destroy());
    sockets.forEach(socket => socket.destroy());
    server.close();
    await once(server, "close");
  };

  return { server, listen: listenH2, close: closeH2 };
}

describe("getSecureDispatcher HTTP/2 support", () => {
  const h2Target = createH2Target();
  let h2Url: string;
  let safeFetch: SafeFetchModule;

  beforeAll(async () => {
    h2Url = `https://127.0.0.1:${await h2Target.listen()}/`;
    config.PROXY_SERVER = undefined;
    vi.resetModules();
    safeFetch = await import("./safeFetch.js");
  });

  afterAll(async () => {
    await h2Target.close();
  });

  it("defaults to HTTP/1.1 and negotiates HTTP/2 when allowH2 is enabled", async () => {
    config.ALLOW_LOCAL_WEBHOOKS = true;

    const h1Response = await fetch(h2Url, {
      dispatcher: safeFetch.getSecureDispatcher(true),
    });
    expect(h1Response.status).toBe(200);
    expect(await h1Response.text()).toBe("1.1");

    const h2Response = await fetch(h2Url, {
      dispatcher: safeFetch.getSecureDispatcher(true, { allowH2: true }),
    });
    expect(h2Response.status).toBe(200);
    expect(await h2Response.text()).toBe("2.0");
  });

  it("still blocks private targets when allowH2 is enabled", async () => {
    config.ALLOW_LOCAL_WEBHOOKS = false;

    const error = await fetch(h2Url, {
      dispatcher: safeFetch.getSecureDispatcher(true, { allowH2: true }),
    }).catch((error_: unknown) => error_);

    expect(error).toBeInstanceOf(TypeError);
    if (!(error instanceof TypeError)) {
      throw new Error("Expected TypeError");
    }
    expect(error.cause).toBeInstanceOf(safeFetch.InsecureConnectionError);
  });

  it("negotiates HTTP/2 through PROXY_SERVER when allowH2 is enabled", async () => {
    const proxy = createConnectProxy();
    try {
      config.PROXY_SERVER = `http://127.0.0.1:${await listen(proxy.server, "127.0.0.1")}`;
      config.ALLOW_LOCAL_WEBHOOKS = true;
      vi.resetModules();
      const proxiedSafeFetch: SafeFetchModule = await import("./safeFetch.js");

      const response = await fetch(h2Url, {
        dispatcher: proxiedSafeFetch.getSecureDispatcher(true, {
          allowH2: true,
        }),
      });

      expect(response.status).toBe(200);
      expect(await response.text()).toBe("2.0");
      expect(proxy.connections).toBeGreaterThan(0);
    } finally {
      config.PROXY_SERVER = undefined;
      await proxy.close();
    }
  });
});
