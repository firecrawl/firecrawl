import { fetch } from "undici";
import { expect, it, vi } from "vitest";

const { config, lookup } = vi.hoisted(() => ({
  config: {
    ALLOW_LOCAL_WEBHOOKS: false,
    PROXY_SERVER: "socks5://127.0.0.1:1",
  },
  lookup: async () => [{ address: "10.0.0.1", family: 4 }],
}));
vi.mock("../../../../config", () => ({ config }));
vi.mock("node:dns", () => ({
  default: { promises: { lookup } },
  promises: { lookup },
}));

import {
  getSecureDispatcherNoCookies,
  InsecureConnectionError,
} from "./safeFetch";

it("checks DNS answers before handing a request to a SOCKS proxy", async () => {
  const error = await fetch("http://private.example/", {
    dispatcher: getSecureDispatcherNoCookies(),
  }).catch((error_: unknown) => error_);
  expect(error).toBeInstanceOf(TypeError);
  expect(error).toMatchObject({
    cause: expect.any(InsecureConnectionError),
  });
});
