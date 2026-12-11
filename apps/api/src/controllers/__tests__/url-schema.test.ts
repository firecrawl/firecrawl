import { afterEach, describe, it, expect } from "vitest";
import { z } from "zod";
import { URL as urlSchemaV2 } from "../v2/types";
import { config } from "../../config";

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
});

describe("v2 url schema internal destinations", () => {
  const block = config.BLOCK_INTERNAL_TARGETS;

  afterEach(() => {
    config.BLOCK_INTERNAL_TARGETS = block;
  });

  it("rejects internal destinations when BLOCK_INTERNAL_TARGETS is on", () => {
    config.BLOCK_INTERNAL_TARGETS = true;
    for (const url of [
      "http://169.254.169.254/latest/meta-data/",
      "http://metadata.google.internal/",
      "http://100.64.0.1/",
    ]) {
      const result = urlSchemaV2.safeParse(url);
      expect(result.success).toBe(false);
      expect(result.error!.issues[0].message).toBe(
        "URL must not point to a private, local or internal network address",
      );
    }
    expect(urlSchemaV2.safeParse("https://example.com/").success).toBe(true);
  });

  it("accepts internal literals when BLOCK_INTERNAL_TARGETS is off", () => {
    config.BLOCK_INTERNAL_TARGETS = false;
    expect(
      urlSchemaV2.safeParse("http://169.254.169.254/latest/meta-data/").success,
    ).toBe(true);
  });
});
