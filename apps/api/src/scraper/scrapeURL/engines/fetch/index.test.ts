import { decodeHtmlBuffer, META_CHARSET_PRESCAN_BYTES } from "./index";

describe("decodeHtmlBuffer", () => {
  it("decodes using the Content-Type header charset", () => {
    const buf = Buffer.from("<p>Caf\u00e9</p>", "latin1");
    const result = decodeHtmlBuffer(buf, "text/html; charset=iso-8859-1");

    expect(result.charset).toBe("iso-8859-1");
    expect(result.charsetSource).toBe("header");
    expect(result.decodeError).toBeUndefined();
    expect(result.text).toBe("<p>Café</p>");
  });

  it("decodes using a meta charset tag within the prescan window", () => {
    const buf = Buffer.from(
      '<!doctype html><html><head><meta charset="iso-8859-1"></head><body>Caf\u00e9</body></html>',
      "latin1",
    );
    const result = decodeHtmlBuffer(buf, "text/html");

    expect(result.charset).toBe("iso-8859-1");
    expect(result.charsetSource).toBe("meta");
    expect(result.decodeError).toBeUndefined();
    expect(result.text).toContain("Café");
  });

  it("decodes using a meta http-equiv Content-Type tag", () => {
    const buf = Buffer.from(
      '<html><head><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1; foo=bar"></head><body>Caf\u00e9</body></html>',
      "latin1",
    );
    const result = decodeHtmlBuffer(buf);

    expect(result.charset).toBe("iso-8859-1");
    expect(result.charsetSource).toBe("meta");
    expect(result.decodeError).toBeUndefined();
    expect(result.text).toContain("Café");
  });

  it("falls back to meta charset when the header charset is unsupported", () => {
    const buf = Buffer.from(
      '<html><head><meta charset="iso-8859-1"></head><body>Caf\u00e9</body></html>',
      "latin1",
    );
    const result = decodeHtmlBuffer(buf, "text/html; charset=not-a-charset");

    expect(result.charset).toBe("iso-8859-1");
    expect(result.charsetSource).toBe("meta");
    expect(result.decodeError).toBeUndefined();
    expect(result.text).toContain("Café");
  });

  it("returns utf8 fallback with decodeError when meta charset is unsupported", () => {
    const buf = Buffer.from(
      '<html><head><meta charset="not-a-charset"></head><body>hello</body></html>',
      "utf8",
    );
    const result = decodeHtmlBuffer(buf);

    expect(result.charset).toBe("not-a-charset");
    expect(result.charsetSource).toBe("meta");
    expect(result.decodeError).toBeDefined();
    expect(result.text).toContain("hello");
  });

  it("ignores meta charset declarations past the 1024-byte prescan limit", () => {
    const padding = " ".repeat(META_CHARSET_PRESCAN_BYTES);
    const buf = Buffer.from(
      `${padding}<meta charset="iso-8859-1">Caf\u00e9`,
      "latin1",
    );
    const result = decodeHtmlBuffer(buf, "text/html");

    expect(result.charset).toBeUndefined();
    expect(result.charsetSource).toBeUndefined();
    expect(result.decodeError).toBeUndefined();
    expect(result.text).toBe(buf.toString("utf8"));
  });

  it("does not cross tag boundaries from an unclosed meta start", () => {
    const buf = Buffer.from(
      '<meta name="x" <p>charset=iso-8859-1</p>Caf\u00e9',
      "latin1",
    );
    const result = decodeHtmlBuffer(buf, "text/html");

    expect(result.charset).toBeUndefined();
    expect(result.charsetSource).toBeUndefined();
  });

  it("still detects a valid meta tag after an unclosed meta start", () => {
    const buf = Buffer.from(
      '<meta broken <meta charset="iso-8859-1">Caf\u00e9',
      "latin1",
    );
    const result = decodeHtmlBuffer(buf, "text/html");

    expect(result.charset).toBe("iso-8859-1");
    expect(result.charsetSource).toBe("meta");
    expect(result.text).toContain("Café");
  });

  it("handles large bodies with repeated unclosed meta sequences quickly", () => {
    const buf = Buffer.from("<meta ".repeat(100_000), "utf8");
    const startedAt = performance.now();
    const result = decodeHtmlBuffer(buf, "text/plain");
    const elapsedMs = performance.now() - startedAt;

    expect(result.charset).toBeUndefined();
    expect(result.text.length).toBe(buf.length);
    expect(elapsedMs).toBeLessThan(500);
  });
});
