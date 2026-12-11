import { afterEach, describe, expect, it } from "vitest";
import { config } from "../config";
import {
  isInternalAddress,
  isInternalHostname,
  isInternalTargetBlockingEnabled,
  isInternalUrl,
} from "./internal-target";
import { webhookSchema } from "../services/webhook/schema";

describe("isInternalAddress", () => {
  it.each([
    "127.0.0.1",
    "0.0.0.0",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "100.100.100.200",
    "198.18.0.1",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "fc00::1",
    "::ffff:127.0.0.1",
    "::ffff:a9fe:a9fe",
    "[::ffff:10.0.0.1]",
    "64:ff9b::a9fe:a9fe",
    "fec0::1",
  ])("flags %s", address => {
    expect(isInternalAddress(address)).toBe(true);
  });

  it.each(["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "example.com"])(
    "allows %s",
    address => {
      expect(isInternalAddress(address)).toBe(false);
    },
  );
});

describe("isInternalHostname", () => {
  it.each([
    "localhost",
    "app.localhost",
    "metadata",
    "metadata.google.internal",
    "metadata.google.internal.",
    "service.internal",
    "printer.local",
    "kubernetes.default.svc",
    "kubernetes.default.svc.cluster.local",
    "router.home.arpa",
    "host.localdomain",
    "intranet",
    "",
  ])("flags %s", host => {
    expect(isInternalHostname(host)).toBe(true);
  });

  it.each([
    "example.com",
    "www.firecrawl.dev",
    "8.8.8.8",
    "localhost.example.com",
  ])("allows %s", host => {
    expect(isInternalHostname(host)).toBe(false);
  });
});

describe("isInternalUrl", () => {
  it.each([
    "http://169.254.169.254/latest/meta-data/",
    "http://2130706433/",
    "http://0x7f.1/",
    "http://[::ffff:7f00:1]:8080/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "https://kubernetes.default.svc.cluster.local/api",
  ])("flags %s", url => {
    expect(isInternalUrl(url)).toBe(true);
  });

  it.each(["https://example.com/", "http://8.8.8.8/", "not a url"])(
    "allows %s",
    url => {
      expect(isInternalUrl(url)).toBe(false);
    },
  );
});

describe("isInternalTargetBlockingEnabled", () => {
  const block = config.BLOCK_INTERNAL_TARGETS;
  const allowLocal = config.ALLOW_LOCAL_WEBHOOKS;

  afterEach(() => {
    config.BLOCK_INTERNAL_TARGETS = block;
    config.ALLOW_LOCAL_WEBHOOKS = allowLocal;
  });

  it("is off unless BLOCK_INTERNAL_TARGETS is set", () => {
    config.BLOCK_INTERNAL_TARGETS = undefined;
    config.ALLOW_LOCAL_WEBHOOKS = undefined;
    expect(isInternalTargetBlockingEnabled()).toBe(false);
  });

  it("is on when BLOCK_INTERNAL_TARGETS is true", () => {
    config.BLOCK_INTERNAL_TARGETS = true;
    config.ALLOW_LOCAL_WEBHOOKS = undefined;
    expect(isInternalTargetBlockingEnabled()).toBe(true);
  });

  it("stays on when ALLOW_LOCAL_WEBHOOKS is also set", () => {
    config.BLOCK_INTERNAL_TARGETS = true;
    config.ALLOW_LOCAL_WEBHOOKS = true;
    expect(isInternalTargetBlockingEnabled()).toBe(true);
  });
});

describe("webhookSchema", () => {
  const block = config.BLOCK_INTERNAL_TARGETS;

  afterEach(() => {
    config.BLOCK_INTERNAL_TARGETS = block;
  });

  it("rejects internal webhook URLs when blocking is on", () => {
    config.BLOCK_INTERNAL_TARGETS = true;
    expect(webhookSchema.safeParse("http://169.254.169.254/hook").success).toBe(
      false,
    );
    expect(webhookSchema.safeParse("https://hooks.example.com/").success).toBe(
      true,
    );
  });

  it("accepts internal webhook URLs when blocking is off", () => {
    config.BLOCK_INTERNAL_TARGETS = false;
    expect(webhookSchema.safeParse("http://169.254.169.254/hook").success).toBe(
      true,
    );
  });
});
