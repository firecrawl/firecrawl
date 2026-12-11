import { beforeEach, describe, expect, it, vi } from "vitest";
import type dnsModule from "node:dns";

const dns = vi.hoisted(() => ({
  resolve4: vi.fn<(host: string) => Promise<Array<string>>>(),
  resolve6: vi.fn<(host: string) => Promise<Array<string>>>(),
  lookup:
    vi.fn<
      (
        host: string,
        options: { all: true },
      ) => Promise<Array<{ address: string; family: number }>>
    >(),
}));

vi.mock("node:dns", async importOriginal => {
  const actual = await importOriginal<typeof dnsModule>();
  class Resolver {
    resolve4 = dns.resolve4;
    resolve6 = dns.resolve6;
  }
  return {
    ...actual,
    promises: { ...actual.promises, Resolver, lookup: dns.lookup },
  };
});

import { isInternalDestination } from "./internal-target";

const notFound = () =>
  Promise.reject(Object.assign(new Error("not found"), { code: "ENOTFOUND" }));

describe("isInternalDestination", () => {
  beforeEach(() => {
    dns.resolve4.mockReset();
    dns.resolve6.mockReset();
    dns.lookup.mockReset();
    dns.lookup.mockImplementation(notFound);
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

  it("falls back to the system resolver for names the direct query cannot find", async () => {
    dns.resolve4.mockImplementation(notFound);
    dns.resolve6.mockImplementation(notFound);
    dns.lookup.mockResolvedValue([{ address: "10.96.0.10", family: 4 }]);
    await expect(
      isInternalDestination("http://api-service.example-ns/"),
    ).resolves.toBe(true);
  });

  it("does not consult the system resolver when the direct query errors otherwise", async () => {
    dns.resolve4.mockRejectedValue(
      Object.assign(new Error("timeout"), { code: "ETIMEOUT" }),
    );
    dns.resolve6.mockImplementation(notFound);
    await expect(
      isInternalDestination("https://slow.example.org/"),
    ).resolves.toBe(false);
    expect(dns.lookup).not.toHaveBeenCalled();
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
