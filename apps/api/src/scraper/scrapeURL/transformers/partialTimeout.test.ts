import { createLogger } from "winston";
import type {
  performLLMExtract as performLLMExtractFn,
  performSummary as performSummaryFn,
} from "./llmExtract";
import type { Meta } from "..";
import type { Document } from "../../../controllers/v2/types";
import {
  applyScrapeOptionsDefaults,
  scrapeOptions,
} from "../../../controllers/v2/types";
import { CostTracking } from "../../../lib/cost-tracking";
import { ScrapeJobTimeoutError } from "../../../lib/error";
import { coreParts, createService, defaultModules } from "../../../service";
import { withService } from "../../../service/testing";
import { AbortManager, AbortManagerThrownError } from "../lib/abortManager";
import { ParseRulesTimeoutError } from "../error";
import type { runParseRules as runParseRulesFn } from "../lib/parseRulesThread";
import { runParseRules } from "../lib/parseRulesThread";
import { executeTransformers } from ".";
import { performLLMExtract, performSummary } from "./llmExtract";

vi.mock("../lib/parseRulesThread", () => ({
  runParseRules: vi.fn<typeof runParseRulesFn>(),
}));

vi.mock("./llmExtract", async importOriginal => {
  const actual = await importOriginal<{
    performLLMExtract: typeof performLLMExtractFn;
    performSummary: typeof performSummaryFn;
  }>();

  return {
    ...actual,
    performLLMExtract: vi.fn(actual.performLLMExtract),
    performSummary: vi.fn(actual.performSummary),
  };
});

const mockedPerformLLMExtract = vi.mocked(performLLMExtract);
const mockedPerformSummary = vi.mocked(performSummary);

function buildMeta(overrides: Partial<Meta> = {}): Meta {
  return {
    id: "test-scrape-partial",
    url: "https://example.com/article",
    ctx: { teamId: "test-team", zeroDataRetention: false },
    state: {},
    options: {
      ...applyScrapeOptionsDefaults(scrapeOptions.parse({})),
      formats: [
        { type: "markdown" },
        { type: "json", schema: { type: "object" } },
      ],
      onlyMainContent: false,
    },
    internalOptions: { teamId: "test-team", orgId: null },
    logger: createLogger({ silent: true }),
    abort: new AbortManager(),
    featureFlags: new Set(),
    mock: null,
    imageOcrEnabled: async () => false,
    pdfPrefetch: undefined,
    documentPrefetch: undefined,
    imagePrefetch: undefined,
    fetchPrefetch: undefined,
    costTracking: new CostTracking(),
    threatDecisions: [],
    ...overrides,
  };
}

function buildInputDoc(overrides: Partial<Document> = {}): Document {
  return {
    rawHtml:
      "<html><head><title>Article</title></head><body><h1>Hello World</h1><p>Body text</p></body></html>",
    markdown: "# Hello World\n\nBody text",
    metadata: {
      sourceURL: "https://example.com/article",
      url: "https://example.com/article",
      statusCode: 200,
      contentType: "text/html; charset=utf-8",
      proxyUsed: "basic",
    },
    ...overrides,
  };
}

function parseOptions(
  timeoutBehavior: "fail" | "return-partial",
): Meta["options"] {
  return {
    ...applyScrapeOptionsDefaults(scrapeOptions.parse({ timeoutBehavior })),
    formats: [{ type: "markdown" }, { type: "parse", rules: { title: "h1" } }],
    onlyMainContent: false,
  };
}

describe("executeTransformers partial timeout and action outcomes", () => {
  beforeEach(() => {
    mockedPerformLLMExtract.mockReset();
    mockedPerformSummary.mockReset();
  });

  it("returns partial markdown when json times out under timeoutBehavior='return-partial'", async () => {
    const controller = new AbortController();
    const abort = new AbortManager({
      signal: controller.signal,
      tier: "scrape",
      throwable: () => new ScrapeJobTimeoutError("Scrape timed out"),
    });

    mockedPerformLLMExtract.mockImplementationOnce(async () => {
      return await new Promise<Document>(() => {
        // Never resolves; simulates a hanging LLM call when scrape deadline fires.
      });
    });

    const meta = buildMeta({
      abort,
      options: {
        ...applyScrapeOptionsDefaults(
          scrapeOptions.parse({ timeoutBehavior: "return-partial" }),
        ),
        formats: [
          { type: "markdown" },
          { type: "json", schema: { type: "object" } },
          { type: "summary" },
        ],
        onlyMainContent: false,
      },
    });

    setTimeout(() => controller.abort(), 25);

    const document = await executeTransformers(meta, buildInputDoc());

    expect(document.markdown).toBe("# Hello World\n\nBody text");
    expect(document.json).toBeUndefined();
    expect(document.summary).toBeUndefined();
    expect(document.metadata.partial).toBe(true);
    expect(document.metadata.timedOutFormats).toEqual(["json", "summary"]);
    expect(document.warning).toContain("Partial result returned");
    expect(document.warning).toContain("json");
    expect(document.warning).toContain("summary");
    expect(mockedPerformSummary).not.toHaveBeenCalled();
  });

  it("fails when parse rules hit their limit, or lists parse as timed out under timeoutBehavior='return-partial'", async () => {
    vi.mocked(runParseRules).mockRejectedValue(new ParseRulesTimeoutError());
    await expect(
      executeTransformers(
        buildMeta({ options: parseOptions("fail") }),
        buildInputDoc(),
      ),
    ).rejects.toMatchObject({ code: "SCRAPE_PARSE_TIMEOUT", httpStatus: 408 });

    const document = await executeTransformers(
      buildMeta({ options: parseOptions("return-partial") }),
      buildInputDoc(),
    );
    expect(document.markdown).toBe("# Hello World\n\nBody text");
    expect(document.parsed).toBeUndefined();
    expect(document.metadata.partial).toBe(true);
    expect(document.metadata.timedOutFormats).toEqual(["parse"]);
  });

  it("throws on scrape timeout by default (timeoutBehavior='fail' or omitted)", async () => {
    const controller = new AbortController();
    controller.abort();
    const abort = new AbortManager({
      signal: controller.signal,
      tier: "scrape",
      throwable: () => new ScrapeJobTimeoutError("Scrape timed out"),
    });

    mockedPerformLLMExtract.mockImplementationOnce(async m => {
      m.abort.throwIfAborted();
      return buildInputDoc();
    });

    const meta = buildMeta({ abort });

    await expect(
      executeTransformers(meta, buildInputDoc()),
    ).rejects.toBeInstanceOf(AbortManagerThrownError);
  });

  it("does NOT return partial on external abort (client disconnect/cancel)", async () => {
    const controller = new AbortController();
    controller.abort();
    const abort = new AbortManager({
      signal: controller.signal,
      tier: "external",
      throwable: () => new Error("Client disconnected"),
    });

    const meta = buildMeta({
      abort,
      options: {
        ...applyScrapeOptionsDefaults(
          scrapeOptions.parse({ timeoutBehavior: "return-partial" }),
        ),
        formats: [
          { type: "markdown" },
          { type: "json", schema: { type: "object" } },
        ],
        onlyMainContent: false,
      },
    });

    await expect(
      executeTransformers(meta, buildInputDoc()),
    ).rejects.toBeInstanceOf(AbortManagerThrownError);
  });

  it("preserves document.actions.outcomes when other action arrays are empty", async () => {
    const meta = buildMeta({
      options: {
        ...applyScrapeOptionsDefaults(
          scrapeOptions.parse({
            actions: [
              {
                type: "scroll",
                direction: "right",
                amount: "viewport",
                maxScrolls: 3,
              },
            ],
          }),
        ),
        formats: [{ type: "markdown" }],
        onlyMainContent: false,
      },
    });

    const inputDoc = buildInputDoc({
      actions: {
        screenshots: [],
        scrapes: [],
        javascriptReturns: [],
        pdfs: [],
        outcomes: [
          {
            index: 0,
            type: "scroll",
            status: "applied",
            durationMs: 42,
          },
        ],
      },
    });

    const document = await executeTransformers(meta, inputDoc);

    expect(document.actions?.outcomes).toEqual([
      {
        index: 0,
        type: "scroll",
        status: "applied",
        durationMs: 42,
      },
    ]);
  });

  it("throws instead of returning an empty 200 when only json was requested and it times out", async () => {
    const controller = new AbortController();
    controller.abort();
    const abort = new AbortManager({
      signal: controller.signal,
      tier: "scrape",
      throwable: () => new ScrapeJobTimeoutError("Scrape timed out"),
    });

    mockedPerformLLMExtract.mockImplementationOnce(async m => {
      m.abort.throwIfAborted();
      return buildInputDoc();
    });

    const meta = buildMeta({
      abort,
      options: {
        ...applyScrapeOptionsDefaults(
          scrapeOptions.parse({ timeoutBehavior: "return-partial" }),
        ),
        formats: [{ type: "json", schema: { type: "object" } }],
        onlyMainContent: false,
      },
    });

    await expect(
      executeTransformers(meta, buildInputDoc()),
    ).rejects.toBeInstanceOf(AbortManagerThrownError);
  });

  it("isolates returned document from late mutations by a timed-out secondary step", async () => {
    const controller = new AbortController();
    const abort = new AbortManager({
      signal: controller.signal,
      tier: "scrape",
      throwable: () => new ScrapeJobTimeoutError("Scrape timed out"),
    });

    let capturedDoc: Document | undefined;
    mockedPerformLLMExtract.mockImplementationOnce(async (_m, doc) => {
      capturedDoc = doc;
      return await new Promise<Document>(() => {});
    });

    const meta = buildMeta({
      abort,
      options: {
        ...applyScrapeOptionsDefaults(
          scrapeOptions.parse({ timeoutBehavior: "return-partial" }),
        ),
        formats: [
          { type: "markdown" },
          { type: "json", schema: { type: "object" } },
        ],
        onlyMainContent: false,
      },
    });

    setTimeout(() => controller.abort(), 20);
    const result = await executeTransformers(meta, buildInputDoc());

    // Mutate the timed-out step's copy after executeTransformers returned.
    if (capturedDoc) {
      capturedDoc.json = { leaked: true };
      capturedDoc.warning = "corrupted";
      capturedDoc.metadata.partial = false;
    }

    expect(result.json).toBeUndefined();
    expect(result.metadata.partial).toBe(true);
    expect(result.warning).toContain("Partial result returned");
  });

  it("always runs scrape.document.final privacy/safety hooks even after a partial timeout", async () => {
    const controller = new AbortController();
    const abort = new AbortManager({
      signal: controller.signal,
      tier: "scrape",
      throwable: () => new ScrapeJobTimeoutError("Scrape timed out"),
    });

    mockedPerformLLMExtract.mockImplementationOnce(async () => {
      return await new Promise<Document>(() => {});
    });

    let finalHookRan = false;
    const svc = createService(
      {
        modules: defaultModules(),
        extensions: [
          {
            name: "test-privacy-final",
            hooks: {
              "scrape.document.final": doc => {
                finalHookRan = true;
                delete doc.html;
                delete doc.rawHtml;
                return doc;
              },
            },
          },
        ],
      },
      coreParts(),
    );

    const meta = buildMeta({
      abort,
      options: {
        ...applyScrapeOptionsDefaults(
          scrapeOptions.parse({ timeoutBehavior: "return-partial" }),
        ),
        formats: [
          { type: "markdown" },
          { type: "html" },
          { type: "json", schema: { type: "object" } },
        ],
        onlyMainContent: false,
      },
    });

    setTimeout(() => controller.abort(), 20);
    const result = await withService(svc, () =>
      executeTransformers(meta, buildInputDoc()),
    );

    expect(finalHookRan).toBe(true);
    expect(result.html).toBeUndefined();
    expect(result.rawHtml).toBeUndefined();
    expect(result.markdown).toBe("# Hello World\n\nBody text");
    expect(result.metadata.partial).toBe(true);
    expect(result.metadata.timedOutFormats).toEqual(["json"]);
  });
});
