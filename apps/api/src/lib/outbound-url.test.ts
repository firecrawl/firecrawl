import { describe, expect, it, vi } from "vitest";
import {
  assertNoPrivateResolution,
  assertNoPrivateResolutionAll,
  assertSafeOutboundDestination,
  assertSafeOutboundUrl,
  createSafeLookup,
  InsecureConnectionError,
  stripMetadataRequestHeaders,
} from "./outbound-url";
import type { LookupAll } from "./outbound-url";
import type dns from "node:dns";

const resolver = () =>
  vi.fn<(hostname: string) => Promise<Array<dns.LookupAddress>>>();

describe("outbound destination policy", () => {
  it.each([
    ["::ffff:8.8.8.8", true],
    ["::ffff:127.0.0.1", false],
    ["::ffff:169.254.169.254", false],
  ])(
    "classifies the mapped DNS answer %s by its IPv4 range",
    (address, allowed) => {
      const addresses = [{ address, family: 6 }];
      const resolve = vi.fn<LookupAll>((_host, _options, callback) =>
        callback(null, addresses),
      );
      const lookup = createSafeLookup(() => false, resolve);
      const callback = vi.fn();
      lookup("mapped.example", { all: true }, callback);
      expect(callback).toHaveBeenCalledOnce();
      expect(callback).toHaveBeenCalledWith(
        ...(allowed ? [null, addresses] : [expect.any(Error), ""]),
      );
    },
  );
  it("preserves the security error across worker serialization", () => {
    const error = new InsecureConnectionError();
    const restored = InsecureConnectionError.deserialize(
      error.code,
      error.serialize(),
    );
    expect(restored.code).toBe("SCRAPE_UNSAFE_DESTINATION");
    expect(restored.message).toBe(error.message);
    expect(restored.stack).toBe(error.stack);
  });
  it.each([
    "http://127.0.0.1",
    "http://2130706433",
    "http://0177.0.0.1",
    "http://10.0.0.1",
    "http://172.16.0.1",
    "http://192.168.1.1",
    "http://169.254.169.254",
    "http://0",
    "http://[::1]",
    "http://[::ffff:127.0.0.1]",
    "http://[::ffff:169.254.169.254]",
    "http://[::ffff:192.168.1.1]",
    "http://[fe80::1]",
    "http://[fd00::1]",
    "http://0x7f000001",
    "http://0x7f.1",
    "http://127.1",
    "http://0251.0376.0251.0376",
    "http://0xa9fea9fe",
    "http://2852039166",
    "http://0.0.0.0",
    "http://100.64.0.1",
    "http://[::]",
    "http://[::ffff:a9fe:a9fe]",
    "http://[64:ff9b::a9fe:a9fe]",
    "http://[2002:a9fe:a9fe::]",
    "http://[fd00:ec2::254]",
    "http://[64:ff9b:1::a9fe:a9fe]",
    "http://[fec0::1]",
    "http://[3fff::1]",
    "http://localhost.",
    "http://api.localhost",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://METADATA.GOOGLE.INTERNAL./",
    "http://instance-data.ec2.internal",
    "http://kubernetes.default.svc",
    "http://redis.default.svc.cluster.local:6379",
    "http://printer.local",
    "http://router.home.arpa",
    "file:///etc/passwd",
    "ftp://example.com",
    "not a URL",
  ])("rejects %s", url => {
    expect(() => assertSafeOutboundUrl(url)).toThrow(InsecureConnectionError);
  });

  it.each([
    "https://example.com/path",
    "http://8.8.8.8",
    "http://[::ffff:8.8.8.8]",
    "https://[2606:4700:4700::1111]",
  ])("accepts %s", url =>
    expect(() => assertSafeOutboundUrl(url)).not.toThrow(),
  );

  it("allows private HTTP destinations only with an explicit operator override", () => {
    expect(() => assertSafeOutboundUrl("http://127.0.0.1", true)).not.toThrow();
    expect(() => assertSafeOutboundUrl("file:///etc/passwd", true)).toThrow();
  });

  it("rejects a mixed public/private DNS answer before returning any address", () => {
    const resolve = vi.fn<LookupAll>((_host, _options, callback) =>
      callback(null, [
        { address: "8.8.8.8", family: 4 },
        { address: "169.254.169.254", family: 4 },
      ]),
    );
    const lookup = createSafeLookup(() => false, resolve);
    const callback = vi.fn();
    lookup("mixed.example", { all: true }, callback);
    expect(callback).toHaveBeenCalledOnce();
    expect(callback).toHaveBeenCalledWith(expect.any(Error), "");
    expect(resolve).toHaveBeenCalledOnce();
  });

  it("passes the validated DNS result to the socket without resolving again", () => {
    const addresses = [{ address: "8.8.8.8", family: 4 }];
    const resolve = vi.fn<LookupAll>((_host, _options, callback) =>
      callback(null, addresses),
    );
    const lookup = createSafeLookup(() => false, resolve);
    const callback = vi.fn();
    lookup("public.example", { all: true }, callback);
    expect(callback).toHaveBeenCalledWith(null, addresses);
    expect(resolve).toHaveBeenCalledOnce();
  });

  it("fails closed on DNS errors and empty answers", () => {
    for (const error of [new Error("DNS failed"), null]) {
      const resolve = vi.fn<LookupAll>((_host, _options, callback) =>
        callback(error, []),
      );
      const lookup = createSafeLookup(() => false, resolve);
      const callback = vi.fn();
      lookup("missing.example", { all: true }, callback);
      expect(callback).toHaveBeenCalledOnce();
      expect(callback).toHaveBeenCalledWith(expect.any(Error), "");
    }
  });

  it("checks DNS before a remote handoff", async () => {
    const resolve = resolver().mockResolvedValue([
      { address: "127.0.0.1", family: 4 },
    ]);
    await expect(
      assertSafeOutboundDestination("https://internal.example", false, resolve),
    ).rejects.toThrow();
    expect(resolve).toHaveBeenCalledWith("internal.example");
    resolve.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    await expect(
      assertSafeOutboundDestination("https://public.example", false, resolve),
    ).resolves.toBeUndefined();
  });

  it("does not resolve private literals or explicit local overrides", async () => {
    const resolve = resolver();
    await expect(
      assertSafeOutboundDestination("http://[::1]", false, resolve),
    ).rejects.toThrow();
    await expect(
      assertSafeOutboundDestination("http://internal.example", true, resolve),
    ).resolves.toBeUndefined();
    expect(resolve).not.toHaveBeenCalled();
  });

  it.each([
    ["169.254.169.254.nip.io", "169.254.169.254"],
    ["127.0.0.1.sslip.io", "127.0.0.1"],
    ["10-0-0-1.nip.io", "10.0.0.1"],
    ["mapped.example", "::ffff:169.254.169.254"],
  ])("rejects %s when DNS answers %s", async (host, address) => {
    const resolve = resolver().mockResolvedValue([
      { address, family: address.includes(":") ? 6 : 4 },
    ]);
    await expect(
      assertNoPrivateResolution(`http://${host}/`, false, resolve),
    ).rejects.toBeInstanceOf(InsecureConnectionError);
    await expect(
      assertSafeOutboundDestination(`http://${host}/`, false, resolve),
    ).rejects.toBeInstanceOf(InsecureConnectionError);
  });

  it("lets the engine report names that do not resolve locally", async () => {
    const resolve = resolver().mockRejectedValue(new Error("ENOTFOUND"));
    await expect(
      assertNoPrivateResolution("https://missing.example", false, resolve),
    ).resolves.toBeUndefined();
    await expect(
      assertNoPrivateResolution("http://169.254.169.254", false, resolve),
    ).rejects.toBeInstanceOf(InsecureConnectionError);
    expect(resolve).toHaveBeenCalledOnce();
  });

  it("re-checks every lookup, so a rebound answer is rejected", () => {
    const answers = [
      [{ address: "8.8.8.8", family: 4 }],
      [{ address: "169.254.169.254", family: 4 }],
    ];
    const resolve = vi.fn<LookupAll>((_host, _options, callback) =>
      callback(null, answers.shift() ?? []),
    );
    const lookup = createSafeLookup(() => false, resolve);
    const first = vi.fn();
    lookup("rebind.example", { all: true }, first);
    expect(first).toHaveBeenCalledWith(null, [
      { address: "8.8.8.8", family: 4 },
    ]);
    const second = vi.fn();
    lookup("rebind.example", { all: true }, second);
    expect(second).toHaveBeenCalledWith(
      expect.any(InsecureConnectionError),
      "",
    );
  });

  it("strips cloud metadata request headers case-insensitively", () => {
    expect(
      stripMetadataRequestHeaders({
        "Metadata-Flavor": "Google",
        "x-aws-ec2-metadata-token": "t",
        "X-AWS-EC2-METADATA-TOKEN-TTL-SECONDS": "60",
        "X-Google-Metadata-Request": "True",
        Metadata: "true",
        Accept: "text/html",
        "X-Custom": "kept",
      }),
    ).toEqual({ Accept: "text/html", "X-Custom": "kept" });
  });

  it("resolves each host once across several URLs", async () => {
    const resolve = resolver().mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
    ]);
    await assertNoPrivateResolutionAll(
      ["https://example.com/a", "https://example.com/b"],
      false,
      resolve,
    );
    expect(resolve).toHaveBeenCalledOnce();
  });
});
