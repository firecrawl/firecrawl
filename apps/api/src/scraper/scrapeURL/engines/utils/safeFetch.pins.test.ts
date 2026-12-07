import { describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({
  ALLOW_LOCAL_WEBHOOKS: false,
  PROXY_SERVER: undefined as string | undefined,
}));
vi.mock("../../../../config", () => ({ config }));

import { pinsEveryConnection } from "./safeFetch";

describe("pinsEveryConnection", () => {
  it.each([
    [undefined, true],
    ["proxy.example:8080", true],
    ["http://proxy.example:8080", true],
    ["HTTPS://proxy.example:8443", true],
    ["socks5://proxy.example:1080", false],
    ["socks://proxy.example:1080", false],
  ])("PROXY_SERVER=%s pins sockets: %s", (proxy, expected) => {
    config.PROXY_SERVER = proxy;
    expect(pinsEveryConnection()).toBe(expected);
  });
});
