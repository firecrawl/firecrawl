import { afterEach, describe, it, expect } from "vitest";
import { z } from "zod";
import { config } from "../../config";
import { URL as urlSchemaV2 } from "../v2/types";

/**
 * Pins the ordering these schemas depend on: the string check must run before
 * the scheme is prepended.
 *
 * Were it the other way round, a missing url would be interpolated into
 * "http://undefined" — structurally a valid URL, so the only check left to fail
 * would be the top-level-domain refinement, and the caller would be told their
 * url had a bad TLD when they never sent one. Reordering reintroduces that, so
 * these tests hold the order in place.
 */
describe.each([["v2", urlSchemaV2]])("%s url schema", (_version, schema) => {
  const parse = (value: unknown) => z.object({ url: schema }).safeParse(value);

  it("reports a missing url as a type error, not a TLD complaint", () => {
    const result = parse({});

    expect(result.success).toBe(false);
    const issue = result.error!.issues[0];
    expect(issue.code).toBe("invalid_type");
    expect(issue.path).toEqual(["url"]);
    expect(issue.message).not.toContain("top-level domain");
  });

  it.each([[null], [123], [{}], [[]]])(
    "does not turn %s into a plausible URL",
    value => {
      const result = parse({ url: value });

      expect(result.success).toBe(false);
      expect(result.error!.issues[0].message).not.toContain("top-level domain");
    },
  );

  it("still prepends a scheme to a bare hostname", () => {
    const result = parse({ url: "example.com/path" });

    expect(result.success).toBe(true);
    expect(result.data!.url).toBe("http://example.com/path");
  });

  it("leaves an explicit scheme alone", () => {
    const result = parse({ url: "https://example.com/path" });

    expect(result.success).toBe(true);
    expect(result.data!.url).toBe("https://example.com/path");
  });

  it("accepts a fully qualified host with a trailing root dot", () => {
    const result = parse({ url: "https://www.example.com./Terms-of-Use" });

    expect(result.success).toBe(true);
    expect(result.data!.url).toBe("https://www.example.com./Terms-of-Use");
  });

  it("does not take a root dot outside the host as the TLD", () => {
    const result = parse({ url: "https://nodots/?next=example.com." });

    expect(result.success).toBe(false);
  });

  it("still rejects a host with no usable TLD", () => {
    const result = parse({ url: "http://nodots" });

    expect(result.success).toBe(false);
    expect(result.error!.issues[0].message).toContain("top-level domain");
  });

  it.each([
    "http://[2607:f8b0:4004:c07::71]/",
    "https://[2607:f8b0:4004:c07::71]:8443/path?q=test",
    "https://example.com/docs/http://example.org",
  ])("preserves valid URLs containing additional colons: %s", url => {
    expect(parse({ url })).toMatchObject({ success: true, data: { url } });
  });

  it.each([
    "http://http://example.com",
    "https://https://example.com",
    "https://[::::]/",
  ])("rejects a repeated scheme or malformed IPv6 literal: %s", url => {
    expect(parse({ url }).success).toBe(false);
  });

  describe("private and loopback target rejection", () => {
    const previousAllowLocalWebhooks = config.ALLOW_LOCAL_WEBHOOKS;

    afterEach(() => {
      config.ALLOW_LOCAL_WEBHOOKS = previousAllowLocalWebhooks;
    });

    it.each([
      "http://localhost",
      "http://localhost:3000/admin",
      "http://LOCALHOST.",
      "http://sub.localhost/path",
      "http://127.0.0.1",
      "http://127.0.0.1:8080/health",
      "http://127.1/",
      "http://2130706433/",
      "http://0x7f000001/",
      "http://0177.0.0.1/",
      "http://0/",
      "http://0.0.0.0/",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.1/",
      "http://172.16.0.1/",
      "http://192.168.1.1/",
      "http://100.64.0.1/",
      "http://[::1]/",
      "http://[::1]:3000/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:169.254.169.254]/",
      "http://[::ffff:0:127.0.0.1]/",
      "http://[::127.0.0.1]/",
      "http://[64:ff9b::127.0.0.1]/",
      "http://[64:ff9b:1::1]/",
      "http://[100::1]/",
      "http://[2002:7f00:1::1]/",
      "http://[fe80::1]/",
      "http://[fec0::1]/",
      "http://[fc00::1]/",
      "http://[fd00:ec2::254]/",
      "http://metadata.google.internal/computeMetadata/v1/",
      "http://metadata.goog/",
    ])("rejects %s by default", target => {
      config.ALLOW_LOCAL_WEBHOOKS = false;

      const result = parse({ url: target });

      expect(result.success).toBe(false);
      expect(result.error!.issues[0].message).toBe(
        "URL targets a private, loopback, or reserved address",
      );
    });

    it.each([
      "https://example.com/path",
      "http://localhost.example.com/",
      "https://93.184.216.34/",
      "https://[2606:4700:4700::1111]/",
    ])("accepts public target %s", target => {
      config.ALLOW_LOCAL_WEBHOOKS = false;

      const result = parse({ url: target });

      expect(result.success).toBe(true);
    });

    it.each([
      "http://localhost:3000/test",
      "http://127.0.0.1:8080/test",
      "http://[::1]:8080/test",
      "http://10.0.0.1/internal",
      "http://192.168.1.10/internal",
    ])("allows %s when ALLOW_LOCAL_WEBHOOKS is enabled", target => {
      config.ALLOW_LOCAL_WEBHOOKS = true;

      const result = parse({ url: target });

      expect(result.success).toBe(true);
    });
  });
});
