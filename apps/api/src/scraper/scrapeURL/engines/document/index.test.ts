import { readFileSync } from "node:fs";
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
import { fetchFileToBuffer } from "../utils/downloadFile";
import { scrapeDocument } from ".";

vi.mock("../utils/downloadFile", async importOriginal => ({
  ...(await importOriginal<{ fetchFileToBuffer: typeof fetchFileToBuffer }>()),
  fetchFileToBuffer: vi.fn(),
}));

const samplesDir = path.join(process.cwd(), "samples");

const documents = [
  {
    name: "report.docx",
    file: readFileSync(path.join(samplesDir, "sample.docx")),
    contentType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  {
    name: "sheet.xlsx",
    file: readFileSync(path.join(samplesDir, "sample.xlsx")),
    contentType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
];

function makeMeta(url: string, parsers: unknown): Meta {
  return {
    id: "scrape-id",
    url,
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
    documentPrefetch: undefined,
    imagePrefetch: undefined,
    fetchPrefetch: undefined,
    costTracking: new CostTracking(),
    threatDecisions: [],
  };
}

function serve(url: string, buffer: Buffer, contentType: string) {
  const response = new Response(null, {
    status: 200,
    headers: { "content-type": contentType },
  });
  Object.defineProperty(response, "url", { value: url });
  vi.mocked(fetchFileToBuffer).mockResolvedValueOnce({ response, buffer });
}

// A document is parsed whatever `parsers` lists: the original file is the
// rawBase64 format's job, so an empty list leaves documents as they are.
describe("document engine parses documents under any parsers list", () => {
  beforeEach(() => {
    vi.mocked(fetchFileToBuffer).mockReset();
  });

  it.each(documents)("$name", async ({ name, file, contentType }) => {
    const url = `https://example.com/files/${name}`;
    const results: Array<Awaited<ReturnType<typeof scrapeDocument>>> = [];
    for (const parsers of [undefined, [], ["pdf"]]) {
      serve(url, file, contentType);
      results.push(await scrapeDocument(makeMeta(url, parsers)));
    }
    const [byDefault, emptyList, pdfOnly] = results;

    expect(byDefault.markdown?.trim()).not.toBe("");
    expect(byDefault.markdown).not.toBe(file.toString("base64"));
    expect(byDefault.contentType).toBe(contentType);
    expect(emptyList).toStrictEqual(byDefault);
    expect(pdfOnly).toStrictEqual(byDefault);
  });

  it("keeps the text of a DOCX under an empty parsers list", async () => {
    const { name, file, contentType } = documents[0];
    const url = `https://example.com/files/${name}`;
    serve(url, file, contentType);
    const result = await scrapeDocument(makeMeta(url, []));
    expect(result.markdown).toContain("**Hello!**");
  });
});
