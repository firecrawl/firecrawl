import { readFileSync } from "node:fs";
import { copyFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Response } from "undici";
import { createLogger } from "winston";
import type { Meta } from "../..";
import {
  applyScrapeOptionsDefaults,
  scrapeOptions,
} from "../../../../controllers/v2/types";
import { CostTracking } from "../../../../lib/cost-tracking";
import { AbortManager } from "../../lib/abortManager";
import { UnsupportedFileError } from "../../error";
import { fetchFileToBuffer } from "../utils/downloadFile";
import { scrapeDocument } from ".";

vi.mock("../utils/downloadFile", async importOriginal => ({
  ...(await importOriginal<{ fetchFileToBuffer: typeof fetchFileToBuffer }>()),
  fetchFileToBuffer: vi.fn(),
}));

const DOCX_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const samplesDir = path.join(process.cwd(), "samples");
const docx = readFileSync(path.join(samplesDir, "sample.docx"));

function makeMeta(parsers: unknown, prefetch?: Meta["documentPrefetch"]): Meta {
  return {
    id: "scrape-id",
    url: "https://example.com/files/report.docx",
    ctx: { teamId: "test-team", zeroDataRetention: false },
    state: {},
    options: {
      ...applyScrapeOptionsDefaults(
        scrapeOptions.parse(parsers === undefined ? {} : { parsers }),
      ),
    },
    internalOptions: {
      teamId: "test-team",
      orgId: null,
      zeroDataRetention: false,
      forceEngine: "document",
    },
    logger: createLogger({ silent: true }),
    abort: new AbortManager(),
    featureFlags: new Set(["document"]),
    mock: null,
    imageOcrEnabled: async () => false,
    pdfPrefetch: undefined,
    documentPrefetch: prefetch,
    imagePrefetch: undefined,
    fetchPrefetch: undefined,
    costTracking: new CostTracking(),
    threatDecisions: [],
  };
}

function serve(buffer: Buffer, contentType: string) {
  const response = new Response(null, {
    status: 200,
    headers: { "content-type": contentType },
  });
  Object.defineProperty(response, "url", {
    value: "https://example.com/files/report.docx",
  });
  vi.mocked(fetchFileToBuffer).mockResolvedValueOnce({ response, buffer });
}

describe("document engine", () => {
  beforeEach(() => {
    vi.mocked(fetchFileToBuffer).mockReset();
  });

  it("parses a document by default", async () => {
    serve(docx, DOCX_TYPE);
    const result = await scrapeDocument(makeMeta(undefined));
    expect(result.markdown).toContain("**Hello!**");
    expect(result.contentType).toBe(DOCX_TYPE);
  });

  it("parses a document when parsers lists only pdf", async () => {
    serve(docx, DOCX_TYPE);
    const result = await scrapeDocument(makeMeta(["pdf"]));
    expect(result.markdown).toContain("**Hello!**");
  });

  it("returns the original file base64-encoded with parsers: []", async () => {
    serve(docx, DOCX_TYPE);
    const result = await scrapeDocument(makeMeta([]));
    expect(Buffer.from(result.html, "base64").equals(docx)).toBe(true);
    expect(result.markdown).toBe(result.html);
    expect(result.contentType).toBe(DOCX_TYPE);
    expect(vi.mocked(fetchFileToBuffer).mock.calls[0][3]).toBe(
      50 * 1024 * 1024,
    );
  });

  it("names the type from the extension when a prefetched file is served as octet-stream", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "document-engine-"));
    const filePath = path.join(dir, "report.docx");
    await copyFile(path.join(samplesDir, "sample.docx"), filePath);
    const result = await scrapeDocument(
      makeMeta([], {
        filePath,
        url: "https://example.com/files/report.docx",
        status: 200,
        proxyUsed: "basic",
        contentType: "application/octet-stream",
      }),
    );
    expect(Buffer.from(result.html, "base64").equals(docx)).toBe(true);
    expect(result.contentType).toBe(DOCX_TYPE);
  });

  it("refuses an original file over the size limit", async () => {
    serve(Buffer.alloc(50 * 1024 * 1024 + 1), DOCX_TYPE);
    await expect(scrapeDocument(makeMeta([]))).rejects.toBeInstanceOf(
      UnsupportedFileError,
    );
  });
});
