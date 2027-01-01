import { createLogger } from "winston";
import { beforeEach, vi } from "vitest";
import type { fetch as undiciFetchFn } from "undici";

vi.mock("undici", async importOriginal => {
  const actual = await importOriginal<{
    fetch: typeof undiciFetchFn;
    Response: typeof Response;
  }>();
  return {
    ...actual,
    fetch: vi.fn(actual.fetch),
  };
});

import { fetch as undiciFetch, Response as UndiciResponse } from "undici";
import {
  decodeHtmlBuffer,
  META_CHARSET_PRESCAN_BYTES,
  scrapeURLWithFetch,
} from "./index";
import {
  applyScrapeOptionsDefaults,
  scrapeOptions,
} from "../../../../controllers/v2/types";
import type { Meta } from "../..";
import { AbortManager } from "../../lib/abortManager";
import { CostTracking } from "../../../../lib/cost-tracking";
import { UnsupportedFileError } from "../../error";
import { PDF_DOWNLOAD_MAX_FILE_SIZE } from "../pdf/types";

describe("decodeHtmlBuffer", () => {
  it("prefers the Content-Type header charset over a conflicting meta tag", () => {
    const buf = Buffer.from('<meta charset="utf-8"><p>Caf\u00e9</p>', "latin1");
    const result = decodeHtmlBuffer(buf, "text/html; charset=iso-8859-1");

    expect(result.charset).toBe("iso-8859-1");
    expect(result.charsetSource).toBe("header");
    expect(result.decodeError).toBeUndefined();
    expect(result.text).toBe('<meta charset="utf-8"><p>Café</p>');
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

  it("decodes using a self-closing unquoted meta charset tag", () => {
    const buf = Buffer.from("<meta charset=iso-8859-1/>Caf\u00e9", "latin1");
    const result = decodeHtmlBuffer(buf, "text/html");

    expect(result.charset).toBe("iso-8859-1");
    expect(result.charsetSource).toBe("meta");
    expect(result.decodeError).toBeUndefined();
    expect(result.text).toContain("Café");
  });

  it("decodes using a meta http-equiv Content-Type tag", () => {
    const buf = Buffer.from(
      '<html><head><meta content="text/html; charset=iso-8859-1; foo=bar" http-equiv="Content-Type"></head><body>Caf\u00e9</body></html>',
      "latin1",
    );
    const result = decodeHtmlBuffer(buf);

    expect(result.charset).toBe("iso-8859-1");
    expect(result.charsetSource).toBe("meta");
    expect(result.decodeError).toBeUndefined();
    expect(result.text).toContain("Café");
  });

  it("ignores charset text inside unrelated meta attribute values", () => {
    const buf = Buffer.from(
      '<html><head><meta name="description" content="charset=iso-8859-1"></head><body>Caf\u00e9</body></html>',
      "latin1",
    );
    const result = decodeHtmlBuffer(buf, "text/html");

    expect(result.charset).toBeUndefined();
    expect(result.charsetSource).toBeUndefined();
    expect(result.decodeError).toBeUndefined();
    expect(result.text).toBe(buf.toString("utf8"));
  });

  it("requires a MIME parameter boundary before charset in Content-Type values", () => {
    const buf = Buffer.from(
      '<html><head><meta http-equiv="Content-Type" content="text/html; x-charset=iso-8859-1"></head><body>Caf\u00e9</body></html>',
      "latin1",
    );
    const result = decodeHtmlBuffer(buf, "text/html; x-charset=iso-8859-1");

    expect(result.charset).toBeUndefined();
    expect(result.charsetSource).toBeUndefined();
  });

  it("ignores custom elements whose names only start with meta", () => {
    const buf = Buffer.from(
      '<meta-data charset="iso-8859-1"><meta:custom charset="iso-8859-1">Caf\u00e9',
      "latin1",
    );
    const result = decodeHtmlBuffer(buf, "text/html");

    expect(result.charset).toBeUndefined();
    expect(result.charsetSource).toBeUndefined();
  });

  it("ignores meta tags inside HTML comments and other tags quoted attributes", () => {
    const buf = Buffer.from(
      '<!-- <meta charset="iso-8859-1"> --><div data-x=\'<meta charset="iso-8859-1">\' title=it\'s><meta charset="windows-1252"></div>Caf\u00e9',
      "latin1",
    );
    const result = decodeHtmlBuffer(buf, "text/html");

    expect(result.charset).toBe("windows-1252");
    expect(result.charsetSource).toBe("meta");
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

  it("accepts a complete meta charset tag ending at byte 1024", () => {
    expect(META_CHARSET_PRESCAN_BYTES).toBe(1024);
    const tag = '<meta charset="iso-8859-1">';
    const padding = " ".repeat(1024 - tag.length);
    const buf = Buffer.from(`${padding}${tag}Caf\u00e9`, "latin1");
    const result = decodeHtmlBuffer(buf, "text/html");

    expect(result.charset).toBe("iso-8859-1");
    expect(result.charsetSource).toBe("meta");
    expect(result.text).toContain("Café");
  });

  it("ignores meta charset declarations past the 1024-byte prescan limit", () => {
    expect(META_CHARSET_PRESCAN_BYTES).toBe(1024);
    const padding = " ".repeat(1024);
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

  it("ignores a meta tag whose closing > or value extends past byte 1024", () => {
    expect(META_CHARSET_PRESCAN_BYTES).toBe(1024);

    // Cut lands between value and closing '>'.
    const tag = '<meta charset="iso-8859-1">';
    const closingPastBoundary = Buffer.from(
      `${" ".repeat(1024 - tag.length + 1)}${tag}Caf\u00e9`,
      "latin1",
    );
    const res1 = decodeHtmlBuffer(closingPastBoundary, "text/html");
    expect(res1.charset).toBeUndefined();
    expect(res1.decodeError).toBeUndefined();

    // Cut lands inside the charset value ('windows-1251' -> 'windows-1').
    const prefix = '<meta charset="windows-1';
    const truncatedValue = Buffer.from(
      `${" ".repeat(1024 - prefix.length)}<meta charset="windows-1251">`,
      "latin1",
    );
    const res2 = decodeHtmlBuffer(truncatedValue, "text/html");
    expect(res2.charset).toBeUndefined();
    expect(res2.decodeError).toBeUndefined();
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

  it("handles quoted attribute values containing angle brackets inside meta tags", () => {
    const buf = Buffer.from(
      '<meta data-a="1>2" data-b=\'3<4\' charset="iso-8859-1">Caf\u00e9',
      "latin1",
    );
    const result = decodeHtmlBuffer(buf, "text/html");

    expect(result.charset).toBe("iso-8859-1");
    expect(result.charsetSource).toBe("meta");
    expect(result.text).toContain("Café");
  });

  it.each([
    '<meta charset="utf-16"><p>Caf\u00e9</p>',
    '<meta charset="UTF-16LE"><p>Caf\u00e9</p>',
    '<meta charset="utf-16be"><p>Caf\u00e9</p>',
    '<meta http-equiv="Content-Type" content="text/html; charset=utf-16"><p>Caf\u00e9</p>',
  ])("maps meta-declared UTF-16 labels to utf8 (%s)", html => {
    const buf = Buffer.from(html, "utf8");
    const result = decodeHtmlBuffer(buf, "text/html");

    expect(result.charset).toBe("utf8");
    expect(result.charsetSource).toBe("meta");
    expect(result.decodeError).toBeUndefined();
    expect(result.text).toContain("<p>Café</p>");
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

function makeFetchMeta(
  formats: Meta["options"]["formats"],
  bodyBuffer?: Buffer,
  contentType?: string,
): Meta {
  return {
    id: "fetch-test",
    url: "https://example.com/doc",
    ctx: { teamId: "test", zeroDataRetention: false },
    state: {},
    options: {
      ...applyScrapeOptionsDefaults(scrapeOptions.parse({})),
      formats,
    },
    internalOptions: { teamId: "test", orgId: null },
    logger: createLogger({ silent: true }),
    abort: new AbortManager(),
    featureFlags: new Set(),
    mock: null,
    imageOcrEnabled: async () => false,
    pdfPrefetch: undefined,
    documentPrefetch: undefined,
    imagePrefetch: undefined,
    fetchPrefetch:
      bodyBuffer !== undefined
        ? {
            url: "https://example.com/doc",
            status: 200,
            contentType: contentType ?? "text/html",
            bodyBuffer,
            proxyUsed: "basic",
          }
        : undefined,
    costTracking: new CostTracking(),
    threatDecisions: [],
  };
}

describe("scrapeURLWithFetch markdown-direct and rawBase64", () => {
  const mockedFetch = vi.mocked(undiciFetch);

  beforeEach(() => {
    mockedFetch.mockReset();
  });
  it("sends Accept: text/markdown over network and populates markdown natively for text/markdown responses", async () => {
    const md = "# Hello\n\n[Link](https://example.com)";
    const fakeResponse = new UndiciResponse(md, {
      status: 200,
      headers: { "content-type": "text/markdown; charset=utf-8" },
    });
    Object.defineProperty(fakeResponse, "url", {
      value: "https://example.com/doc",
    });
    mockedFetch.mockResolvedValueOnce(fakeResponse);

    const res = await scrapeURLWithFetch(
      makeFetchMeta([
        { type: "markdown", sourcePreference: ["markdown-direct"] },
      ]),
    );
    expect(mockedFetch).toHaveBeenCalledWith(
      "https://example.com/doc",
      expect.objectContaining({
        headers: { Accept: "text/markdown, text/x-markdown;q=0.9" },
      }),
    );
    expect(res.markdown).toBe(md);
    expect(res.contentType).toBe("text/markdown; charset=utf-8");
    expect(res.rawBase64).toBeUndefined();
  });

  it("preserves empty HTTP 204 responses for combined rawBase64 + markdown", async () => {
    const fakeResponse = new UndiciResponse(null, { status: 204 });
    Object.defineProperty(fakeResponse, "url", {
      value: "https://example.com/empty",
    });
    mockedFetch.mockResolvedValueOnce(fakeResponse);

    const res = await scrapeURLWithFetch(
      makeFetchMeta([{ type: "rawBase64" }, { type: "markdown" }]),
    );
    expect(res.statusCode).toBe(204);
    expect(res.rawBase64).toBe("");
    expect(res.html).toBe("");
  });

  it("returns both rawBase64 and decoded html/markdown when rawBase64 is combined with other formats", async () => {
    const html = "<html><body><h1>Combo</h1></body></html>";
    const buf = Buffer.from(html, "utf8");
    const res = await scrapeURLWithFetch(
      makeFetchMeta(
        [{ type: "rawBase64" }, { type: "markdown" }],
        buf,
        "text/html; charset=utf-8",
      ),
    );
    expect(res.rawBase64).toBe(buf.toString("base64"));
    expect(res.html).toBe(html);
  });

  it("allows arbitrary binary bytes when rawBase64 is requested alone", async () => {
    const zipBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01]);
    const res = await scrapeURLWithFetch(
      makeFetchMeta([{ type: "rawBase64" }], zipBytes, "application/zip"),
    );
    expect(res.rawBase64).toBe(zipBytes.toString("base64"));
    expect(res.html).toBe("");
  });

  it("enforces payload size limits when rawBase64 is requested", async () => {
    const oversized = Buffer.alloc(PDF_DOWNLOAD_MAX_FILE_SIZE + 1);
    await expect(
      scrapeURLWithFetch(
        makeFetchMeta(
          [{ type: "rawBase64" }, { type: "markdown" }],
          oversized,
          "text/html",
        ),
      ),
    ).rejects.toBeInstanceOf(UnsupportedFileError);
  });

  it("rejects declared oversized identity network responses before reading body", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024));
      },
      cancel() {
        cancel();
      },
    });
    const fakeResponse = new UndiciResponse(stream, {
      status: 200,
      headers: {
        "content-type": "text/html",
        "content-length": String(PDF_DOWNLOAD_MAX_FILE_SIZE + 1),
      },
    });
    Object.defineProperty(fakeResponse, "url", {
      value: "https://example.com/doc",
    });
    mockedFetch.mockResolvedValueOnce(fakeResponse);

    await expect(
      scrapeURLWithFetch(
        makeFetchMeta([{ type: "rawBase64" }, { type: "markdown" }]),
      ),
    ).rejects.toBeInstanceOf(UnsupportedFileError);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("skips declared Content-Length fast-reject for gzip responses and enforces streamed body bounds", async () => {
    const chunkBytes = new Uint8Array(20 * 1024 * 1024);
    let pulls = 0;
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        if (pulls <= 4) {
          controller.enqueue(chunkBytes);
        } else {
          controller.close();
        }
      },
      cancel() {
        cancel();
      },
    });
    const fakeResponse = new UndiciResponse(stream, {
      status: 200,
      headers: {
        "content-type": "text/html",
        "content-encoding": "gzip",
        "content-length": String(PDF_DOWNLOAD_MAX_FILE_SIZE + 100),
      },
    });
    Object.defineProperty(fakeResponse, "url", {
      value: "https://example.com/doc",
    });
    mockedFetch.mockResolvedValueOnce(fakeResponse);

    await expect(
      scrapeURLWithFetch(
        makeFetchMeta([{ type: "rawBase64" }, { type: "markdown" }]),
      ),
    ).rejects.toBeInstanceOf(UnsupportedFileError);
    expect(pulls).toBeGreaterThanOrEqual(3);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe("scrapeURLWithFetch file type check", () => {
  const mockedFetch = vi.mocked(undiciFetch);

  beforeEach(() => {
    mockedFetch.mockReset();
  });

  it("stops downloading a binary file after its leading bytes", async () => {
    let pulls = 0;
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        controller.enqueue(new Uint8Array(64 * 1024));
      },
      cancel() {
        cancel();
      },
    });
    mockedFetch.mockResolvedValueOnce(
      new UndiciResponse(stream, {
        status: 200,
        headers: { "content-type": "application/octet-stream" },
      }),
    );

    await expect(
      scrapeURLWithFetch(makeFetchMeta([{ type: "markdown" }])),
    ).rejects.toBeInstanceOf(UnsupportedFileError);
    expect(pulls).toBeLessThan(5);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("hands a PDF served as application/octet-stream to the pdf engine", async () => {
    mockedFetch.mockResolvedValueOnce(
      new UndiciResponse("%PDF-1.7\n\0", {
        status: 200,
        headers: { "content-type": "application/octet-stream" },
      }),
    );

    await expect(
      scrapeURLWithFetch(makeFetchMeta([{ type: "markdown" }])),
    ).rejects.toMatchObject({ featureFlags: ["pdf"] });
  });

  it("returns a page served as application/octet-stream", async () => {
    const page = `<html><body>${"Hello ".repeat(5000)}</body></html>`;
    mockedFetch.mockResolvedValueOnce(
      new UndiciResponse(page, {
        status: 200,
        headers: { "content-type": "application/octet-stream" },
      }),
    );

    const res = await scrapeURLWithFetch(makeFetchMeta([{ type: "markdown" }]));
    expect(res.html).toBe(page);
  });
});

function makeFetchMockMeta(headers: Array<[string, string]>): Meta {
  return {
    id: "fetch-etag-test",
    url: "https://example.com/page",
    ctx: { teamId: "test-team", zeroDataRetention: false },
    state: {},
    options: applyScrapeOptionsDefaults(scrapeOptions.parse({})),
    internalOptions: { teamId: "test-team", orgId: null },
    logger: createLogger({ silent: true }),
    abort: new AbortManager(),
    featureFlags: new Set(),
    mock: {
      requests: [
        {
          time: 1,
          options: {
            url: "https://example.com/page",
            method: "GET",
            ignoreResponse: false,
            ignoreFailure: false,
            tryCount: 1,
          },
          result: {
            url: "https://example.com/page",
            body: "<html><body>Hello</body></html>",
            status: 200,
            headers,
          },
        },
      ],
      tracker: {},
    },
    imageOcrEnabled: async () => false,
    pdfPrefetch: undefined,
    documentPrefetch: undefined,
    imagePrefetch: undefined,
    fetchPrefetch: undefined,
    costTracking: new CostTracking(),
    threatDecisions: [],
  };
}

describe("scrapeURLWithFetch ETag extraction", () => {
  it.each(["ETag", "etag"])(
    "extracts trimmed ETag header case-insensitively (%s)",
    async headerName => {
      const res = await scrapeURLWithFetch(
        makeFetchMockMeta([
          ["content-type", "text/html; charset=utf-8"],
          [headerName, '  W/"v42"  '],
        ]),
      );
      expect(res.etag).toBe('W/"v42"');
    },
  );

  it.each<[string, Array<[string, string]>]>([
    ["absent", [["content-type", "text/html"]]],
    [
      "blank",
      [
        ["content-type", "text/html"],
        ["etag", "   "],
      ],
    ],
  ])("omits etag when header is %s", async (_label, headers) => {
    const res = await scrapeURLWithFetch(makeFetchMockMeta(headers));
    expect(res.etag).toBeUndefined();
  });
});
