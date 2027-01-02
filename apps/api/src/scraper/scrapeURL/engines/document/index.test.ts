import path from "node:path";
import { readFileSync } from "node:fs";
import type {
  readFile as readFileType,
  stat as statType,
  unlink as unlinkType,
} from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Headers as UndiciHeaders, Response as UndiciResponse } from "undici";
import type { fetch as undiciFetchType } from "undici";
import type { fetchFileToBuffer as fetchFileToBufferType } from "../utils/downloadFile";
import {
  DocumentAntibotError,
  EngineUnsuccessfulError,
  UnsupportedFileError,
} from "../../error";

const mocks = vi.hoisted(() => ({
  fetchFileToBuffer: vi.fn<typeof fetchFileToBufferType>(),
  undiciFetch: vi.fn<typeof undiciFetchType>(),
  stat: vi.fn(),
  readFile: vi.fn(),
  unlink: vi.fn(async () => undefined),
}));

vi.mock("undici", async importOriginal => {
  const actual = await importOriginal<{
    Headers: typeof UndiciHeaders;
    Response: typeof UndiciResponse;
    fetch: typeof undiciFetchType;
  }>();
  return {
    ...actual,
    fetch: mocks.undiciFetch,
  };
});

vi.mock("../utils/safeFetch", () => ({
  getSecureDispatcher: vi.fn(() => undefined),
  TLS_CERT_ERROR_CODES: new Set<string>(),
}));

vi.mock("../utils/downloadFile", async importOriginal => {
  const actual = await importOriginal<{
    fetchFileToBuffer: typeof fetchFileToBufferType;
  }>();
  return {
    ...actual,
    fetchFileToBuffer: mocks.fetchFileToBuffer,
  };
});

vi.mock("node:fs/promises", async importOriginal => {
  const actual = await importOriginal<{
    stat: typeof statType;
    readFile: typeof readFileType;
    unlink: typeof unlinkType;
  }>();
  return {
    ...actual,
    stat: mocks.stat,
    readFile: mocks.readFile,
    unlink: mocks.unlink,
  };
});

import {
  convertDocument,
  DOCUMENT_MAX_FILE_BYTES,
  scrapeDocument,
} from "./index";
import { fileSizeLimitReason } from "../utils/downloadFile";

const sample = (file: string) =>
  readFileSync(path.join(process.cwd(), "samples", file));

function makeMeta(url: string, documentPrefetch?: any): any {
  const abortController = new AbortController();
  return {
    id: "doc-test-1",
    url,
    rewrittenUrl: undefined,
    internalOptions: { forceEngine: "document" },
    featureFlags: new Set(["document"]),
    options: {
      headers: undefined,
      formats: [{ type: "markdown" }],
      skipTlsVerification: false,
    },
    abort: {
      asSignal: () => abortController.signal,
    },
    documentPrefetch,
    pdfPrefetch: undefined,
    imagePrefetch: undefined,
    logger: {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    },
  };
}

describe("convertDocument", () => {
  it("converts a supported document", async () => {
    const markdown = await convertDocument(
      sample("sample.docx"),
      null,
      null,
      true,
    );
    expect(markdown).toContain("DOCX file to test the Firecrawl");
  });

  it("rejects an unrecognized document format with UnsupportedFileError", async () => {
    const conversion = convertDocument(
      sample("sample.hwpx"),
      null,
      "application/x-download",
      true,
    );
    await expect(conversion).rejects.toBeInstanceOf(UnsupportedFileError);
    await expect(conversion).rejects.toThrow(
      "cannot process: unrecognized document format (content type: application/x-download)",
    );
  });

  it("keeps the converter error when the file was not known to be a document", async () => {
    const conversion = convertDocument(
      sample("sample.hwpx"),
      null,
      null,
      false,
    );
    await expect(conversion).rejects.not.toBeInstanceOf(UnsupportedFileError);
    await expect(conversion).rejects.toThrow(/^unsupported input:/);
  });
});

describe("scrapeDocument size caps", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("passes DOCUMENT_MAX_FILE_BYTES to direct fetchFileToBuffer downloads", async () => {
    mocks.fetchFileToBuffer.mockRejectedValueOnce(
      new UnsupportedFileError(fileSizeLimitReason(DOCUMENT_MAX_FILE_BYTES)),
    );

    await expect(
      scrapeDocument(makeMeta("https://example.com/download?id=99")),
    ).rejects.toThrow("File exceeds size limit");

    expect(mocks.fetchFileToBuffer).toHaveBeenCalledWith(
      "https://example.com/download?id=99",
      false,
      expect.any(Object),
      DOCUMENT_MAX_FILE_BYTES,
      expect.any(Function),
    );
  });

  it("validates Content-Type via fetchFileToBuffer hook before buffering non-document responses", async () => {
    mocks.fetchFileToBuffer.mockImplementationOnce(
      async (_url, _skipTls, _init, _maxSize, validateResponse) => {
        const fakeResponse = new UndiciResponse(null, {
          status: 200,
          headers: new UndiciHeaders({
            "Content-Type": "application/octet-stream",
          }),
        });
        Object.defineProperty(fakeResponse, "url", {
          value: "https://example.com/not-a-doc",
        });
        await validateResponse?.(fakeResponse);
        throw new Error("should have rejected before reading response body");
      },
    );

    await expect(
      scrapeDocument(makeMeta("https://example.com/not-a-doc")),
    ).rejects.toBeInstanceOf(DocumentAntibotError);

    mocks.fetchFileToBuffer.mockImplementationOnce(
      async (_url, _skipTls, _init, _maxSize, validateResponse) => {
        const fakeResponse = new UndiciResponse(null, {
          status: 200,
          headers: new UndiciHeaders({ "Content-Type": "text/html" }),
        });
        Object.defineProperty(fakeResponse, "url", {
          value: "https://example.com/html-page",
        });
        await validateResponse?.(fakeResponse);
        throw new Error("should have rejected before reading response body");
      },
    );
    const nonDocumentFlagMeta = makeMeta("https://example.com/html-page");
    nonDocumentFlagMeta.featureFlags = new Set();
    await expect(scrapeDocument(nonDocumentFlagMeta)).rejects.toBeInstanceOf(
      EngineUnsuccessfulError,
    );

    mocks.fetchFileToBuffer.mockImplementationOnce(
      async (_url, _skipTls, _init, _maxSize, validateResponse) => {
        const fakeResponse = new UndiciResponse(null, {
          status: 200,
          headers: new UndiciHeaders({ "Content-Type": "application/msword" }),
        });
        Object.defineProperty(fakeResponse, "url", {
          value: "https://example.com/releases/Setup-x64.msi",
        });
        await validateResponse?.(fakeResponse);
        throw new Error("should have rejected installer redirect before body");
      },
    );
    await expect(
      scrapeDocument(makeMeta("https://example.com/report.doc")),
    ).rejects.toBeInstanceOf(UnsupportedFileError);
  });

  it("cancels the response stream in real fetchFileToBuffer when validateResponse rejects", async () => {
    const { fetchFileToBuffer: realFetchFileToBuffer } = await vi.importActual<{
      fetchFileToBuffer: typeof fetchFileToBufferType;
    }>("../utils/downloadFile");
    let bodyRead = false;
    let bodyCancelled = false;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull() {
          bodyRead = true;
          throw new Error("should not pull body chunks");
        },
        cancel() {
          bodyCancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const mockedResponse = new UndiciResponse(stream, {
      status: 200,
      headers: new UndiciHeaders({
        "content-type": "application/octet-stream",
      }),
    });
    Object.defineProperty(mockedResponse, "url", {
      value: "https://example.com/binary",
    });
    mocks.undiciFetch.mockResolvedValueOnce(mockedResponse);
    await expect(
      realFetchFileToBuffer(
        "https://example.com/binary",
        false,
        undefined,
        DOCUMENT_MAX_FILE_BYTES,
        res => {
          if (res.headers.get("content-type") === "application/octet-stream") {
            throw new DocumentAntibotError();
          }
        },
      ),
    ).rejects.toBeInstanceOf(DocumentAntibotError);
    expect(bodyRead).toBe(false);
    expect(bodyCancelled).toBe(true);
  });

  it("rejects oversized prefetched files before reading them into memory and unlinks the temp file", async () => {
    mocks.stat.mockResolvedValueOnce({ size: DOCUMENT_MAX_FILE_BYTES + 1 });

    await expect(
      scrapeDocument(
        makeMeta("https://example.com/large.doc", {
          filePath: "/tmp/tempFile-oversized.doc",
          status: 200,
          proxyUsed: "basic",
          contentType: "application/msword",
        }),
      ),
    ).rejects.toMatchObject({
      httpStatus: 422,
      message: expect.stringContaining("File exceeds size limit of 50 MiB"),
    });

    expect(mocks.readFile).not.toHaveBeenCalled();
    expect(mocks.unlink).toHaveBeenCalledWith("/tmp/tempFile-oversized.doc");
  });

  it("skips fast Content-Length rejection for non-identity encodings in fetchFileToBuffer and enforces maxSize on decoded bytes", async () => {
    const { fetchFileToBuffer: realFetchFileToBuffer } = await vi.importActual<{
      fetchFileToBuffer: typeof fetchFileToBufferType;
    }>("../utils/downloadFile");

    // Compressed response whose wire Content-Length exceeds maxSize, but decoded body fits.
    const smallDecoded = Buffer.from("decoded-doc-bytes");
    const smallResponse = new UndiciResponse(smallDecoded, {
      status: 200,
      headers: new UndiciHeaders({
        "content-type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "content-encoding": "gzip",
        "content-length": String(DOCUMENT_MAX_FILE_BYTES + 100),
      }),
    });
    mocks.undiciFetch.mockResolvedValueOnce(smallResponse);
    const ok = await realFetchFileToBuffer(
      "https://example.com/compressed.docx",
      false,
      undefined,
      1024,
    );
    expect(ok.buffer).toEqual(smallDecoded);

    // Compressed response whose decoded stream exceeds maxSize is still canceled and rejected.
    let streamCancelled = false;
    let pulls = 0;
    const oversizedStream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls += 1;
          controller.enqueue(new Uint8Array(600));
        },
        cancel() {
          streamCancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const oversizedResponse = new UndiciResponse(oversizedStream, {
      status: 200,
      headers: new UndiciHeaders({
        "content-type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "content-encoding": "br",
        "content-length": "5000",
      }),
    });
    mocks.undiciFetch.mockResolvedValueOnce(oversizedResponse);
    await expect(
      realFetchFileToBuffer(
        "https://example.com/too-large.docx",
        false,
        undefined,
        1024,
      ),
    ).rejects.toBeInstanceOf(UnsupportedFileError);
    expect(pulls).toBe(2);
    expect(streamCancelled).toBe(true);
  });
});
