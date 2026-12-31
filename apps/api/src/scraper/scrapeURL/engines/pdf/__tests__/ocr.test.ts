import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
} from "vitest";
import { config } from "../../../../../config";
import {
  AbortManager,
  AbortManagerThrownError,
} from "../../../lib/abortManager";
import { scrapePDFWithOCR } from "../ocr";

type CapturedRequest = {
  method: string | undefined;
  headers: IncomingMessage["headers"];
  body: Buffer;
};

function makePdf(pages: Array<Array<string> | null>): Buffer {
  const objects: Array<[number, string]> = [
    [1, "<< /Type /Catalog /Pages 2 0 R >>"],
    [
      2,
      `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    ],
    [
      3,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    ],
  ];
  pages.forEach((lines, i) => {
    const pageId = 4 + i * 2;
    const contentId = pageId + 1;
    const content =
      lines === null
        ? "0.5 0.5 10 10 re f"
        : `BT /F1 12 Tf 72 720 Td ${lines
            .map((line, j) => `${j === 0 ? "" : "0 -14 Td "}(${line}) Tj`)
            .join(" ")} ET`;
    objects.push(
      [
        pageId,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
      ],
      [
        contentId,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ],
    );
  });

  let out = "%PDF-1.4\n";
  const offsets: Array<number> = [];
  for (const [id, body] of objects) {
    offsets[id] = out.length;
    out += `${id} 0 obj\n${body}\nendobj\n`;
  }
  const xrefPos = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= objects.length; id++) {
    out += `${offsets[id]}`.padStart(10, "0") + " 00000 n \n";
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  const pdf = Buffer.alloc(out.length);
  pdf.write(out, "latin1");
  return pdf;
}

const createLoggerStub = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => createLoggerStub,
};

function makeMeta(abort?: AbortManager): any {
  return {
    id: "ocr-test",
    url: "https://example.com/file.pdf",
    logger: {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
      child: () => createLoggerStub,
    },
    abort: abort ?? new AbortManager(),
  };
}

describe("scrapePDFWithOCR", () => {
  let dir: string;
  let minimalPdfPath: string;
  let mixedPdfPath: string;

  let server: Server;
  let endpoint: string;
  let requests: Array<CapturedRequest>;
  let handle: (request: CapturedRequest, response: ServerResponse) => void;

  const originalUrl = config.PDF_OCR_URL;
  const originalTimeout = config.PDF_OCR_TIMEOUT_MS;
  const originalMaxBytes = config.PDF_OCR_MAX_BYTES;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "pdf-ocr-test-"));
    minimalPdfPath = join(dir, "scan.pdf");
    await writeFile(minimalPdfPath, makePdf([null]));
    mixedPdfPath = join(dir, "mixed.pdf");
    await writeFile(
      mixedPdfPath,
      makePdf([["Selectable page one"], null, ["Selectable page three"]]),
    );

    requests = [];
    server = createServer((req, res) => {
      const chunks: Array<Buffer> = [];
      req.on("data", chunk => chunks.push(chunk));
      req.on("end", () => {
        const captured: CapturedRequest = {
          method: req.method,
          headers: req.headers,
          body: Buffer.concat(chunks),
        };
        requests.push(captured);
        handle(captured, res);
      });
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
    requests = [];
    config.PDF_OCR_URL = endpoint;
    config.PDF_OCR_TIMEOUT_MS = 5000;
    config.PDF_OCR_MAX_BYTES = 50 * 1024 * 1024;
    handle = (_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({ markdown: "# OCR output\n\nRecognized text" }),
      );
    };
  });

  afterEach(() => {
    config.PDF_OCR_URL = originalUrl;
    config.PDF_OCR_TIMEOUT_MS = originalTimeout;
    config.PDF_OCR_MAX_BYTES = originalMaxBytes;
  });

  it("is disabled by default and makes no request when PDF_OCR_URL is unset", async () => {
    config.PDF_OCR_URL = undefined;

    const result = await scrapePDFWithOCR(makeMeta(), minimalPdfPath, 3);

    expect(result).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it("posts the PDF as multipart with max_pages and timeout and returns Markdown", async () => {
    const result = await scrapePDFWithOCR(makeMeta(), minimalPdfPath, 7);

    expect(result?.markdown).toBe("# OCR output\n\nRecognized text");
    expect(result?.html).toContain("<h1>OCR output</h1>");
    expect(requests).toHaveLength(1);
    const request = requests[0];
    expect(request.method).toBe("POST");
    expect(String(request.headers["content-type"])).toContain(
      "multipart/form-data",
    );
    expect(request.body.includes(Buffer.from("%PDF-1.4"))).toBe(true);
    expect(request.body.toString("latin1")).toContain('name="max_pages"');
    expect(request.body.toString("latin1")).toContain("\r\n\r\n7\r\n");
    expect(request.body.toString("latin1")).toContain('name="timeout"');
  });

  it("accepts a plain-text Markdown response and preserves provided HTML", async () => {
    handle = (_request, response) => {
      response.writeHead(200, { "content-type": "text/markdown" });
      response.end("Plain OCR text");
    };
    const plain = await scrapePDFWithOCR(makeMeta(), minimalPdfPath);
    expect(plain?.markdown).toBe("Plain OCR text");
    expect(plain?.html).toContain("<p>Plain OCR text</p>");

    handle = (_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          markdown: "Text",
          html: "<section>Provided</section>",
        }),
      );
    };
    const withHtml = await scrapePDFWithOCR(makeMeta(), minimalPdfPath);
    expect(withHtml?.html).toBe("<section>Provided</section>");
  });

  it("falls back to null when the OCR service errors", async () => {
    handle = (_request, response) => {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "boom" }));
    };

    const result = await scrapePDFWithOCR(makeMeta(), minimalPdfPath);

    expect(result).toBeNull();
    expect(requests).toHaveLength(1);
  });

  it("falls back to null on an invalid or empty response", async () => {
    handle = (_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end("not json");
    };
    expect(await scrapePDFWithOCR(makeMeta(), minimalPdfPath)).toBeNull();

    handle = (_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ markdown: "   " }));
    };
    expect(await scrapePDFWithOCR(makeMeta(), minimalPdfPath)).toBeNull();

    handle = (_request, response) => {
      response.writeHead(200, { "content-type": "image/png" });
      response.end("binary");
    };
    expect(await scrapePDFWithOCR(makeMeta(), minimalPdfPath)).toBeNull();
  });

  it("times out and falls back to null", async () => {
    config.PDF_OCR_TIMEOUT_MS = 25;
    handle = (_request, response) => {
      setTimeout(() => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ markdown: "too late" }));
      }, 300);
    };

    const startedAt = Date.now();
    const result = await scrapePDFWithOCR(makeMeta(), minimalPdfPath);

    expect(result).toBeNull();
    expect(Date.now() - startedAt).toBeLessThan(250);
  });

  it("skips files above PDF_OCR_MAX_BYTES", async () => {
    config.PDF_OCR_MAX_BYTES = 10;

    const result = await scrapePDFWithOCR(makeMeta(), minimalPdfPath);

    expect(result).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it("rethrows abort errors instead of falling back", async () => {
    const controller = new AbortController();
    controller.abort();
    const abort = new AbortManager({
      signal: controller.signal,
      tier: "scrape",
      throwable: () => new Error("scrape cancelled"),
    });

    await expect(
      scrapePDFWithOCR(makeMeta(abort), minimalPdfPath),
    ).rejects.toBeInstanceOf(AbortManagerThrownError);
    expect(requests).toHaveLength(0);
  });

  it("sends a mixed text/scan/text PDF whole and returns all OCR pages", async () => {
    const mixedBytes = await readFile(mixedPdfPath);
    handle = (_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          markdown:
            "Page 1: Selectable page one\n\nPage 2: Scanned text\n\nPage 3: Selectable page three",
        }),
      );
    };

    const result = await scrapePDFWithOCR(makeMeta(), mixedPdfPath);

    expect(result?.markdown).toContain("Page 2: Scanned text");
    expect(result?.markdown).toContain("Page 3: Selectable page three");
    expect(requests).toHaveLength(1);
    expect(requests[0].body.includes(mixedBytes)).toBe(true);
  });
});
