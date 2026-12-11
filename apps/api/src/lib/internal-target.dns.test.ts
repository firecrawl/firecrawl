import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type dnsModule from "node:dns";
import fs from "node:fs";

const dns = vi.hoisted(() => ({
  resolve4: vi.fn<(host: string) => Promise<Array<string>>>(),
  resolve6: vi.fn<(host: string) => Promise<Array<string>>>(),
}));

vi.mock("node:dns", async importOriginal => {
  const actual = await importOriginal<typeof dnsModule>();
  class Resolver {
    resolve4 = dns.resolve4;
    resolve6 = dns.resolve6;
  }
  return {
    ...actual,
    promises: { ...actual.promises, Resolver },
  };
});

import { isInternalDestination } from "./internal-target";

const notFound = () =>
  Promise.reject(Object.assign(new Error("not found"), { code: "ENOTFOUND" }));

describe("isInternalDestination", () => {
  beforeAll(() => {
    vi.spyOn(fs, "readFileSync").mockReturnValue(
      "search ns.svc.cluster.local svc.cluster.local\noptions ndots:5\n",
    );
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    dns.resolve4.mockReset();
    dns.resolve6.mockReset();
  });

  it("flags a name whose A answer is private", async () => {
    dns.resolve4.mockResolvedValue(["10.0.0.5"]);
    dns.resolve6.mockImplementation(notFound);
    await expect(
      isInternalDestination("http://app.example.com/"),
    ).resolves.toBe(true);
  });

  it("flags a name when any answer is internal", async () => {
    dns.resolve4.mockResolvedValue(["93.184.216.34"]);
    dns.resolve6.mockResolvedValue(["fd00::1"]);
    await expect(
      isInternalDestination("https://mixed.example.com/"),
    ).resolves.toBe(true);
  });

  it("allows a name with only public answers", async () => {
    dns.resolve4.mockResolvedValue(["93.184.216.34"]);
    dns.resolve6.mockResolvedValue(["2606:2800:220:1:248:1893:25c8:1946"]);
    await expect(isInternalDestination("https://example.com/")).resolves.toBe(
      false,
    );
  });

  it("does not block when the lookup fails", async () => {
    dns.resolve4.mockImplementation(notFound);
    dns.resolve6.mockImplementation(notFound);
    await expect(
      isInternalDestination("https://gone.example.com/"),
    ).resolves.toBe(false);
  });

  it("expands the resolv.conf search list for names the direct query cannot find", async () => {
    dns.resolve4.mockImplementation(host =>
      host === "api-service.example-ns.svc.cluster.local"
        ? Promise.resolve(["10.96.0.10"])
        : notFound(),
    );
    dns.resolve6.mockImplementation(notFound);
    await expect(
      isInternalDestination("http://api-service.example-ns/"),
    ).resolves.toBe(true);
  });

  it("does not expand the search list when the direct query errors otherwise", async () => {
    dns.resolve4.mockRejectedValue(
      Object.assign(new Error("timeout"), { code: "ETIMEOUT" }),
    );
    dns.resolve6.mockImplementation(notFound);
    await expect(
      isInternalDestination("https://slow.example.org/"),
    ).resolves.toBe(false);
    expect(dns.resolve4).toHaveBeenCalledTimes(1);
  });

  it("flags literals and internal names without a lookup", async () => {
    await expect(isInternalDestination("http://127.0.0.1/")).resolves.toBe(
      true,
    );
    await expect(
      isInternalDestination("http://metadata.google.internal/"),
    ).resolves.toBe(true);
    expect(dns.resolve4).not.toHaveBeenCalled();
  });
});
