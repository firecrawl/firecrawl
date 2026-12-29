import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const mockConfig = vi.hoisted(() => ({
  PDF_OCR_URL: undefined as string | undefined,
  PDF_OCR_API_KEY: undefined as string | undefined,
  PDF_OCR_TIMEOUT_MS: 60_000,
}));

vi.mock("../../../../../config", () => ({ config: mockConfig }));

import type { PdfOcrLogger, PdfOcrMeta } from "../ocr";
import {
  PDF_OCR_MAX_FILE_SIZE,
  shouldUsePdfOcr,
  PDF_OCR_MAX_RESPONSE_BYTES,
  buildPdfOcrRequest,
  ocrPdfWithService,
  parsePdfOcrResponse,
} from "../ocr";

type Answer = {
  status?: number;
  headers?: Record<string, string>;
  body: string;
};

type Received = { headers: IncomingMessage["headers"]; body: string };

let server: Server | undefined;
let baseUrl = "";
let received: Array<Received> = [];

async function listen(
  handler: (request: Received) => Answer | Promise<Answer>,
) {
  received = [];
  server = createServer((request, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", chunk => chunks.push(Buffer.from(chunk)));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      received.push({ headers: request.headers, body });
      Promise.resolve(handler({ headers: request.headers, body }))
        .then(answer => {
          response.writeHead(answer.status ?? 200, answer.headers ?? {});
          response.end(answer.body);
        })
        .catch(() => {
          response.destroy();
        });
    });
  });
  server.on("clientError", (_error, socket) => socket.destroy());
  await new Promise<void>(resolve => {
    server!.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("server did not bind");
  }
  baseUrl = `http://127.0.0.1:${address.port}/ocr`;
}

/** A server that sends the headers and half a body, then never finishes. */
async function listenStall() {
  received = [];
  server = createServer((request, response) => {
    request.on("data", () => undefined);
    request.on("end", () => {
      received.push({ headers: request.headers, body: "" });
      response.writeHead(200, { "content-type": "application/json" });
      response.write('{"markdown":"half');
      // Deliberately never ended: the client has to abort.
    });
  });
  server.on("clientError", (_error, socket) => socket.destroy());
  await new Promise<void>(resolve => {
    server!.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("server did not bind");
  }
  baseUrl = `http://127.0.0.1:${address.port}/ocr`;
}

let dir: string;
let pdfPath: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "pdf-ocr-test-"));
  pdfPath = join(dir, "doc.pdf");
  await writeFile(pdfPath, "%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

afterEach(async () => {
  mockConfig.PDF_OCR_URL = undefined;
  mockConfig.PDF_OCR_API_KEY = undefined;
  mockConfig.PDF_OCR_TIMEOUT_MS = 60_000;
  if (server) {
    const closing = server;
    server = undefined;
    closing.closeAllConnections();
    await new Promise<void>(resolve => {
      closing.close(() => resolve());
    });
  }
});

const warn = vi.fn();

function logger(): PdfOcrLogger {
  const stub: PdfOcrLogger = {
    child: () => stub,
    info: vi.fn(),
    warn,
  };
  return stub;
}

function meta(
  options: { scrapeTimeout?: number; signal?: AbortSignal } = {},
): PdfOcrMeta {
  const signal = options.signal ?? new AbortController().signal;
  return {
    id: "test-scrape",
    logger: logger(),
    abort: {
      asSignal: () => signal,
      scrapeTimeout: () => options.scrapeTimeout,
    },
  };
}

const json = (body: unknown, status = 200): Answer => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

describe("ocrPdfWithService", () => {
  it("returns null without sending anything when no endpoint is configured", async () => {
    await listen(() => json({ markdown: "unused" }));

    const value = meta();
    await expect(ocrPdfWithService(value, pdfPath, 5)).resolves.toBeNull();
    expect(received).toHaveLength(0);
  });

  it("posts the document and the page cap, and returns the endpoint's markdown", async () => {
    await listen(() => json({ markdown: "# Title\n\nBody", pages: 4 }));
    mockConfig.PDF_OCR_URL = baseUrl;

    const value = meta();
    const result = await ocrPdfWithService(value, pdfPath, 7);

    expect(received).toHaveLength(1);
    expect(received[0].headers["content-type"]).toBe("application/json");
    expect(JSON.parse(received[0].body)).toEqual({
      pdf: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n").toString("base64"),
      max_pages: 7,
    });
    expect(result).not.toBeNull();
    expect(result!.markdown).toBe("# Title\n\nBody");
    expect(result!.html).toContain("<h1>Title</h1>");
    expect(result!.pagesProcessed).toBe(4);
    expect(result!.pageCount).toBe(4);
  });

  it("sends the default page cap when the request sets none", async () => {
    await listen(() => json({ markdown: "text" }));
    mockConfig.PDF_OCR_URL = baseUrl;

    const value = meta();
    await ocrPdfWithService(value, pdfPath);

    expect(JSON.parse(received[0].body).max_pages).toBe(1000);
  });

  it("uses a text body as the markdown", async () => {
    await listen(() => ({
      headers: { "content-type": "text/markdown; charset=utf-8" },
      body: "Plain OCR text",
    }));
    mockConfig.PDF_OCR_URL = baseUrl;

    const value = meta();
    const result = await ocrPdfWithService(value, pdfPath);

    expect(result!.markdown).toBe("Plain OCR text");
  });

  it("rejects an HTML body instead of using it as markdown", async () => {
    await listen(() => ({
      headers: { "content-type": "text/html" },
      body: "<html><body>404</body></html>",
    }));
    mockConfig.PDF_OCR_URL = baseUrl;

    const value = meta();
    await expect(ocrPdfWithService(value, pdfPath)).resolves.toBeNull();
  });

  it("returns null when the endpoint sends headers and then stalls", async () => {
    await listenStall();
    mockConfig.PDF_OCR_URL = baseUrl;

    const startedAt = Date.now();
    const value = meta({ scrapeTimeout: 1200 });
    await expect(ocrPdfWithService(value, pdfPath)).resolves.toBeNull();
    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeGreaterThanOrEqual(1000);
    expect(elapsed).toBeLessThan(5000);
  });

  it("does not start a request when the scrape was already aborted", async () => {
    await listen(() => json({ markdown: "unused" }));
    mockConfig.PDF_OCR_URL = baseUrl;

    const controller = new AbortController();
    controller.abort();
    const value = meta({ signal: controller.signal });
    await expect(ocrPdfWithService(value, pdfPath)).resolves.toBeNull();
    expect(received).toHaveLength(0);
  });

  it("keeps the html the endpoint returns", async () => {
    await listen(() => json({ markdown: "text", html: "<p>text</p>" }));
    mockConfig.PDF_OCR_URL = baseUrl;

    const value = meta();
    const result = await ocrPdfWithService(value, pdfPath);

    expect(result!.html).toBe("<p>text</p>");
  });

  it("returns null when the endpoint rejects the document, without logging its body", async () => {
    await listen(() =>
      json(
        { error: "page 4 is not a scan", markdown: "DOCUMENT CONTENT" },
        400,
      ),
    );
    mockConfig.PDF_OCR_URL = baseUrl;

    const value = meta();
    await expect(ocrPdfWithService(value, pdfPath)).resolves.toBeNull();

    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("400");
    // Neither the endpoint's error text nor the document reaches the logs.
    expect(logged).not.toContain("page 4 is not a scan");
    expect(logged).not.toContain("DOCUMENT CONTENT");
  });

  it("returns null when the endpoint answers after the timeout", async () => {
    await listen(async () => {
      await new Promise(resolve => {
        setTimeout(resolve, 2000);
      });
      return json({ markdown: "too late" });
    });
    mockConfig.PDF_OCR_URL = baseUrl;

    const value = meta({ scrapeTimeout: 1200 });
    await expect(ocrPdfWithService(value, pdfPath)).resolves.toBeNull();

    expect(JSON.stringify(warn.mock.calls)).toContain("PDF OCR request failed");
  });

  it("does not start a request when the scrape has no time left", async () => {
    await listen(() => json({ markdown: "unused" }));
    mockConfig.PDF_OCR_URL = baseUrl;

    const value = meta({ scrapeTimeout: 400 });
    await expect(ocrPdfWithService(value, pdfPath)).resolves.toBeNull();
    expect(received).toHaveLength(0);
  });

  it("returns null when the response exceeds the size limit", async () => {
    await listen(() => ({
      headers: { "content-type": "text/plain" },
      body: "a".repeat(PDF_OCR_MAX_RESPONSE_BYTES + 1024),
    }));
    mockConfig.PDF_OCR_URL = baseUrl;

    const value = meta();
    await expect(ocrPdfWithService(value, pdfPath)).resolves.toBeNull();
  });

  it("returns null when the response carries no markdown", async () => {
    await listen(() => json({ result: "not the contract" }));
    mockConfig.PDF_OCR_URL = baseUrl;

    const value = meta();
    await expect(ocrPdfWithService(value, pdfPath)).resolves.toBeNull();
  });

  it("skips a file larger than the limit without sending it", async () => {
    await listen(() => json({ markdown: "unused" }));
    mockConfig.PDF_OCR_URL = baseUrl;

    const bigPath = join(dir, "big.pdf");
    await writeFile(bigPath, Buffer.alloc(PDF_OCR_MAX_FILE_SIZE + 1, 0x25));
    try {
      const value = meta();
      await expect(ocrPdfWithService(value, bigPath)).resolves.toBeNull();
      expect(received).toHaveLength(0);
    } finally {
      await rm(bigPath, { force: true });
    }
  });
});

describe("buildPdfOcrRequest", () => {
  it("adds the bearer token only when an API key is configured", () => {
    mockConfig.PDF_OCR_URL = "http://ocr.internal:8000/ocr";

    const without = buildPdfOcrRequest(
      "http://ocr.internal:8000/ocr",
      "QUJD",
      undefined,
    );
    expect(without.init.headers.get("authorization")).toBeNull();

    mockConfig.PDF_OCR_API_KEY = "secret";
    const withKey = buildPdfOcrRequest(
      "http://ocr.internal:8000/ocr",
      "QUJD",
      3,
    );
    expect(withKey.init.headers.get("authorization")).toBe("Bearer secret");
    expect(JSON.parse(withKey.init.body)).toEqual({
      pdf: "QUJD",
      max_pages: 3,
    });
  });
});

describe("parsePdfOcrResponse", () => {
  it("rejects a JSON body whose markdown is empty", () => {
    expect(
      parsePdfOcrResponse("application/json", '{"markdown":"  "}'),
    ).toBeNull();
  });

  it("rejects a body that is not JSON and not text", () => {
    expect(parsePdfOcrResponse("application/octet-stream", "%%%")).toBeNull();
  });

  it("reads the page count from any of the accepted field names", () => {
    expect(
      parsePdfOcrResponse(
        "application/json",
        '{"markdown":"x","pages_processed":9}',
      )?.pagesProcessed,
    ).toBe(9);
    expect(
      parsePdfOcrResponse("application/json", '{"markdown":"x","page_count":2}')
        ?.pagesProcessed,
    ).toBe(2);
  });
});

describe("shouldUsePdfOcr", () => {
  it("runs only when the endpoint is configured, the mode allows OCR, and extraction produced nothing", () => {
    expect(
      shouldUsePdfOcr({
        configured: true,
        mode: "auto",
        hasResult: false,
        nativePdfType: "Scanned",
      }),
    ).toBe(true);
  });

  it("stays off without an endpoint", () => {
    expect(
      shouldUsePdfOcr({
        configured: false,
        mode: "auto",
        hasResult: false,
        nativePdfType: "Scanned",
      }),
    ).toBe(false);
  });

  it("stays off in fast mode", () => {
    expect(
      shouldUsePdfOcr({
        configured: true,
        mode: "fast",
        hasResult: false,
        nativePdfType: "Scanned",
      }),
    ).toBe(false);
  });

  it("leaves a PDF with a text layer to pdf-parse", () => {
    expect(
      shouldUsePdfOcr({
        configured: true,
        mode: "auto",
        hasResult: false,
        nativePdfType: "TextBased",
      }),
    ).toBe(false);
  });

  it("runs when detection could not classify the document", () => {
    expect(
      shouldUsePdfOcr({
        configured: true,
        mode: "auto",
        hasResult: false,
        nativePdfType: undefined,
      }),
    ).toBe(true);
  });

  it("stays off when extraction already produced a result", () => {
    expect(
      shouldUsePdfOcr({
        configured: true,
        mode: "auto",
        hasResult: true,
        nativePdfType: "Scanned",
      }),
    ).toBe(false);
  });
});
