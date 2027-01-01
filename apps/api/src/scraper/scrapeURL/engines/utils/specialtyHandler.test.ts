import { afterEach, describe, expect, it, vi } from "vitest";
import { createLogger } from "winston";
import { readFile, unlink } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { AddFeatureError, UnsupportedFileError } from "../../error";
import type { SpecialtyHandoffResponse } from "./specialtyHandler";

import { specialtyScrapeCheck } from "./specialtyHandler";

const logger = createLogger({ silent: true });

const PDF = Buffer.from(
  "%PDF-1.3\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n",
);
// Leading bytes of an OOXML/ODF (ZIP) container and of a legacy Office
// (OLE2/CFB) file, padded so the payloads are longer than any signature.
const DOCX = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]),
  Buffer.alloc(64),
]);
const DOC = Buffer.concat([
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  Buffer.alloc(64),
]);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64),
]);
// JPEG 2000 signature box: a real image format none of the parsers open.
const JP2 = Buffer.concat([
  Buffer.from([
    0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a,
  ]),
  Buffer.alloc(64),
]);

const DOWNLOAD_URL = "https://example.com/collection/items/42/download";

/** A chrome-cdp (or tlsclient binary) response: the file was captured. */
function download(
  bytes: Buffer,
  overrides: Partial<SpecialtyHandoffResponse> = {},
): SpecialtyHandoffResponse {
  return {
    content: "",
    pageStatusCode: 200,
    url: DOWNLOAD_URL,
    file: { content: bytes.toString("base64") },
    ...overrides,
  };
}

/** A response whose body came back inline as text (no captured file). */
function inline(content: string): SpecialtyHandoffResponse {
  return {
    content,
    pageStatusCode: 200,
    url: DOWNLOAD_URL,
  };
}

const ocrGate = () => vi.fn(async () => true);

const tempFiles: Array<string> = [];
afterEach(async () => {
  await Promise.all(
    tempFiles.splice(0).map(file => unlink(file).catch(() => undefined)),
  );
});

async function expectHandoff(run: Promise<unknown>): Promise<AddFeatureError> {
  try {
    await run;
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(AddFeatureError);
    if (!(error instanceof AddFeatureError)) {
      throw new Error("expected AddFeatureError", { cause: error });
    }
    for (const prefetch of [
      error.pdfPrefetch,
      error.documentPrefetch,
      error.imagePrefetch,
    ]) {
      if (prefetch) {
        tempFiles.push(prefetch.filePath);
      }
    }
    return error;
  }
  throw new Error("expected specialtyScrapeCheck to hand the file off");
}

async function expectUnsupported(run: Promise<unknown>): Promise<string> {
  const failure = await run.then(
    () => null,
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(UnsupportedFileError);
  if (!(failure instanceof UnsupportedFileError)) {
    throw new Error("expected UnsupportedFileError");
  }
  return failure.message;
}

describe("specialtyScrapeCheck: the bytes decide when the header does not", () => {
  it.each([
    "image/jp2",
    "image/jpeg",
    "application/x-download",
    "application/force-download",
    "text/plain; charset=utf-8",
  ])("hands a PDF served as %s to the pdf engine", async contentType => {
    const gate = ocrGate();
    const handoff = await expectHandoff(
      specialtyScrapeCheck(
        logger,
        { "Content-Type": contentType },
        download(PDF),
        undefined,
        undefined,
        gate,
      ),
    );

    expect(handoff.featureFlags).toEqual(["pdf"]);
    expect(handoff.pdfPrefetch).toMatchObject({
      status: 200,
      url: DOWNLOAD_URL,
      proxyUsed: "basic",
    });
    expect(handoff.pdfPrefetch!.filePath).toMatch(/\.pdf$/);
    expect(await readFile(handoff.pdfPrefetch!.filePath)).toEqual(PDF);
    expect(handoff.documentPrefetch).toBeUndefined();
    expect(handoff.imagePrefetch).toBeUndefined();
    // Not a raster image, so the per-team OCR gate is never consulted.
    expect(gate).not.toHaveBeenCalled();
  });

  it("carries the proxy that fetched the mislabeled PDF", async () => {
    const handoff = await expectHandoff(
      specialtyScrapeCheck(
        logger,
        { "content-type": "image/jp2" },
        download(PDF, { usedMobileProxy: true }),
      ),
    );
    expect(handoff.pdfPrefetch).toMatchObject({ proxyUsed: "stealth" });
  });

  it("hands an OOXML document served as an image to the document engine", async () => {
    const handoff = await expectHandoff(
      specialtyScrapeCheck(
        logger,
        { "content-type": "image/png" },
        download(DOCX),
        undefined,
        undefined,
        ocrGate(),
      ),
    );

    expect(handoff.featureFlags).toEqual(["document"]);
    // The header is passed through as served: the document engine treats it
    // as an extension hint only and falls back to the URL and the bytes.
    expect(handoff.documentPrefetch).toMatchObject({
      status: 200,
      url: DOWNLOAD_URL,
      contentType: "image/png",
    });
    expect(await readFile(handoff.documentPrefetch!.filePath)).toEqual(DOCX);
    expect(handoff.pdfPrefetch).toBeUndefined();
    expect(handoff.imagePrefetch).toBeUndefined();
  });

  it("hands a legacy Office file to the document engine, pinning .doc URLs to Word", async () => {
    const generic = await expectHandoff(
      specialtyScrapeCheck(
        logger,
        { "content-type": "image/jp2" },
        download(DOC),
      ),
    );
    expect(generic.featureFlags).toEqual(["document"]);
    expect(generic.documentPrefetch?.contentType).toBe("image/jp2");

    const word = await expectHandoff(
      specialtyScrapeCheck(
        logger,
        { "content-type": "image/jp2" },
        download(DOC, { url: "https://example.com/files/report.doc?dl=1" }),
      ),
    );
    expect(word.featureFlags).toEqual(["document"]);
    expect(word.documentPrefetch?.contentType).toBe("application/msword");
    expect(word.documentPrefetch?.filePath).toMatch(/\.doc$/);
  });

  it("still sends a real raster image to OCR before sniffing for documents", async () => {
    const gate = ocrGate();
    const handoff = await expectHandoff(
      specialtyScrapeCheck(
        logger,
        { "content-type": "image/jp2" },
        download(PNG),
        undefined,
        undefined,
        gate,
      ),
    );

    expect(handoff.featureFlags).toEqual(["image"]);
    expect(handoff.imagePrefetch).toMatchObject({ contentType: "image/png" });
    expect(handoff.pdfPrefetch).toBeUndefined();
    expect(gate).toHaveBeenCalledTimes(1);
  });

  it("keeps rejecting an image format no parser can open", async () => {
    const gate = ocrGate();
    const message = await expectUnsupported(
      specialtyScrapeCheck(
        logger,
        { "content-type": "image/jp2" },
        download(JP2),
        undefined,
        undefined,
        gate,
      ),
    );
    expect(message).toContain("image/jp2");
    expect(gate).not.toHaveBeenCalled();
  });

  it("leaves a declared ZIP archive with the unsupported-file rejection", async () => {
    const message = await expectUnsupported(
      specialtyScrapeCheck(
        logger,
        { "content-type": "application/zip" },
        download(DOCX),
      ),
    );
    expect(message).toContain("application/zip");
  });

  it("keeps routing application/octet-stream by its bytes", async () => {
    const pdf = await expectHandoff(
      specialtyScrapeCheck(
        logger,
        { "content-type": "application/octet-stream" },
        download(PDF),
      ),
    );
    expect(pdf.featureFlags).toEqual(["pdf"]);

    const docx = await expectHandoff(
      specialtyScrapeCheck(
        logger,
        { "content-type": "application/octet-stream" },
        download(DOCX),
      ),
    );
    expect(docx.featureFlags).toEqual(["document"]);
    expect(docx.documentPrefetch?.contentType).toBe("application/octet-stream");
  });

  it.each([
    "application/octet-stream",
    "binary/octet-stream",
    "application/x-msdownload",
  ])("rejects a binary file served as %s", async contentType => {
    const executable = Buffer.concat([
      Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]),
      Buffer.alloc(64),
    ]);
    const captured = await expectUnsupported(
      specialtyScrapeCheck(
        logger,
        { "content-type": contentType },
        download(executable),
      ),
    );
    expect(captured).toContain(contentType);

    await expectUnsupported(
      specialtyScrapeCheck(
        logger,
        { "content-type": contentType },
        inline(executable.toString("latin1")),
      ),
    );
  });

  it.each([
    ["HTML", Buffer.from("<!DOCTYPE html><html><body>Page</body></html>")],
    ["plain text", Buffer.from("Caf\u00e9, na\u00efve\n")],
    [
      "UTF-16 text",
      Buffer.concat([
        Buffer.from([0xff, 0xfe]),
        Buffer.from("a,b\n1,2\n", "utf16le"),
      ]),
    ],
    [
      "UTF-32BE text",
      Buffer.from([0x00, 0x00, 0xfe, 0xff, 0x00, 0x00, 0x00, 0x61]),
    ],
    ["gzip", gzipSync("<urlset></urlset>")],
  ])("keeps %s served as application/octet-stream", async (_name, bytes) => {
    await expect(
      specialtyScrapeCheck(
        logger,
        { "content-type": "application/octet-stream" },
        download(bytes),
      ),
    ).resolves.toBeUndefined();
  });

  it("keeps UTF-16 text without a byte order mark when the charset says so", async () => {
    await expect(
      specialtyScrapeCheck(
        logger,
        { "content-type": "application/octet-stream; charset=utf-16le" },
        download(Buffer.from("a,b\n1,2\n", "utf16le")),
      ),
    ).resolves.toBeUndefined();
  });

  it("sends an image served as binary/octet-stream to OCR", async () => {
    const handoff = await expectHandoff(
      specialtyScrapeCheck(
        logger,
        { "content-type": "binary/octet-stream" },
        download(PNG),
        undefined,
        undefined,
        ocrGate(),
      ),
    );
    expect(handoff.featureFlags).toEqual(["image"]);
  });

  it("sniffs a body fire-engine returned inline as text", async () => {
    // tlsclient returns UTF-8 bodies as `content` rather than as a file. A
    // body that opens with the PDF magic is still a PDF; with nothing
    // captured the prefetch is null, so the pdf engine fetches it itself.
    const handoff = await expectHandoff(
      specialtyScrapeCheck(
        logger,
        { "content-type": "application/x-download" },
        inline("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n"),
      ),
    );
    expect(handoff.featureFlags).toEqual(["pdf"]);
    expect(handoff.pdfPrefetch).toBeNull();
  });

  it("does not sniff an ordinary rendered page", async () => {
    await expect(
      specialtyScrapeCheck(
        logger,
        { "content-type": "text/html; charset=utf-8" },
        inline("<!DOCTYPE html><html><body>PK</body></html>"),
      ),
    ).resolves.toBeUndefined();
  });

  it("does not mistake a text body that merely starts with PK for an archive", async () => {
    await expect(
      specialtyScrapeCheck(
        logger,
        { "content-type": "text/plain" },
        inline("PKI certificate bundle\n"),
      ),
    ).resolves.toBeUndefined();
  });

  it("recognizes a header-less download by its bytes", async () => {
    const pdf = await expectHandoff(
      specialtyScrapeCheck(logger, undefined, download(PDF)),
    );
    expect(pdf.featureFlags).toEqual(["pdf"]);

    const docx = await expectHandoff(
      specialtyScrapeCheck(logger, {}, download(DOCX)),
    );
    expect(docx.featureFlags).toEqual(["document"]);
    expect(docx.documentPrefetch?.contentType).toBeUndefined();
  });

  it("marks an inline PDF handoff with the body length the response declared", async () => {
    const declared = await expectHandoff(
      specialtyScrapeCheck(
        logger,
        { "content-type": "application/pdf" },
        download(PDF, {
          responseHeaders: {
            "Content-Type": "application/pdf",
            "Content-Length": "123456",
          },
        }),
      ),
    );
    expect(declared.pdfPrefetch?.handoff).toEqual({ contentLength: 123_456 });

    const encoded = await expectHandoff(
      specialtyScrapeCheck(
        logger,
        { "content-type": "application/pdf" },
        download(PDF, {
          responseHeaders: {
            "content-length": "999",
            "content-encoding": "gzip",
          },
        }),
      ),
    );
    expect(encoded.pdfPrefetch?.handoff).toEqual({ contentLength: undefined });
  });

  it("does nothing without a fire-engine response to sniff", async () => {
    await expect(
      specialtyScrapeCheck(logger, { "content-type": "text/html" }),
    ).resolves.toBeUndefined();
  });
});
