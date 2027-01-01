import { createServer } from "node:http";
import type { Server } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { config } from "../../../../../config";
import { AbortManager } from "../../../lib/abortManager";
import { PDFOCRRequiredError } from "../../../error";

const mocks = vi.hoisted(() => ({
  detectPdf: vi.fn(),
  processPdf: vi.fn(),
  scrapePDFWithParsePDF: vi.fn(),
}));

vi.mock("@mendable/firecrawl-rs", () => ({
  detectPdf: mocks.detectPdf,
  processPdf: mocks.processPdf,
}));

vi.mock("../pdfParse", () => ({
  scrapePDFWithParsePDF: mocks.scrapePDFWithParsePDF,
}));

import { scrapePDF } from "../index";

function tinyPdf(): Buffer {
  const body = [
    "%PDF-1.4",
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [] /Count 1 >> endobj",
    "trailer << /Size 3 /Root 1 0 R >>",
    "startxref",
    "0",
    "%%EOF",
    "",
  ].join("\n");
  return Buffer.alloc(body.length, body, "latin1");
}

const loggerStub = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => loggerStub,
};

function makeMeta(filePath: string, parsers: Array<unknown> = ["pdf"]): any {
  return {
    id: "ocr-index-test",
    url: "https://example.com/file.pdf",
    rewrittenUrl: "https://example.com/file.pdf",
    logger: {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
      child: () => loggerStub,
    },
    abort: new AbortManager(),
    options: { parsers, skipTlsVerification: false },
    featureFlags: new Set(["pdf"]),
    internalOptions: {},
    pdfPrefetch: {
      filePath,
      url: "https://example.com/file.pdf",
      status: 200,
      proxyUsed: "basic",
    },
  };
}

describe("scrapePDF OCR hook", () => {
  let dir: string;
  let server: Server;
  let endpoint: string;
  let ocrRequests: number;

  const originalOcrUrl = config.PDF_OCR_URL;
  const originalRust = config.PDF_RUST_EXTRACT_ENABLE;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "pdf-ocr-index-test-"));
    server = createServer((_req, res) => {
      ocrRequests++;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ markdown: "# OCR page\n\nScanned text" }));
    });
    await new Promise<void>(resolve => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("mock OCR server did not bind a TCP port");
    }
    endpoint = `http://127.0.0.1:${address.port}/ocr`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => {
      server.close(() => resolve());
    });
    await rm(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    ocrRequests = 0;
    config.PDF_OCR_URL = endpoint;
    config.PDF_RUST_EXTRACT_ENABLE = false;
    mocks.detectPdf.mockReset();
    mocks.detectPdf.mockResolvedValue({
      pdfType: "Scanned",
      pageCount: 2,
      logs: [],
    });
    mocks.scrapePDFWithParsePDF.mockReset();
    mocks.scrapePDFWithParsePDF.mockResolvedValue({
      markdown: "pdf-parse fallback",
      html: "<p>pdf-parse fallback</p>",
    });
  });

  afterEach(() => {
    config.PDF_OCR_URL = originalOcrUrl;
    config.PDF_RUST_EXTRACT_ENABLE = originalRust;
  });

  async function writeFixture(name: string): Promise<string> {
    const filePath = join(dir, name);
    await writeFile(filePath, tinyPdf());
    return filePath;
  }

  it("uses the OCR endpoint for a scanned PDF when PDF_OCR_URL is set", async () => {
    const result = await scrapePDF(makeMeta(await writeFixture("scan.pdf")));

    expect(result.markdown).toBe("# OCR page\n\nScanned text");
    expect(result.html).toContain("<h1>OCR page</h1>");
    expect(ocrRequests).toBe(1);
    expect(mocks.scrapePDFWithParsePDF).not.toHaveBeenCalled();
  });

  it("keeps fast mode throwing PDFOCRRequiredError without calling OCR", async () => {
    const meta = makeMeta(await writeFixture("fast.pdf"), [
      { type: "pdf", mode: "fast" },
    ]);

    await expect(scrapePDF(meta)).rejects.toBeInstanceOf(PDFOCRRequiredError);
    expect(ocrRequests).toBe(0);
    expect(mocks.scrapePDFWithParsePDF).not.toHaveBeenCalled();
  });

  it("falls back to pdf-parse when PDF_OCR_URL is unset", async () => {
    config.PDF_OCR_URL = undefined;

    const result = await scrapePDF(makeMeta(await writeFixture("off.pdf")));

    expect(result.markdown).toBe("pdf-parse fallback");
    expect(ocrRequests).toBe(0);
    expect(mocks.scrapePDFWithParsePDF).toHaveBeenCalledTimes(1);
  });
});
