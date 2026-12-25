import { vi } from "vitest";
import type { generateText as generateTextFn } from "ai";
import type { encoding_for_model as encodingForModelFn } from "@dqbd/tiktoken";
import { MockLanguageModelV3 } from "ai/test";
import { createLogger } from "winston";

type GenerateTextArgs = Parameters<typeof generateTextFn>[0];
type MockGenerateTextResult = {
  text: string;
  usage: { inputTokens: number; outputTokens: number };
};

const mocks = vi.hoisted(() => ({
  generateText:
    vi.fn<(args: GenerateTextArgs) => Promise<MockGenerateTextResult>>(),
  getModel: vi.fn<(name: string, provider?: string) => LlmModel>(),
}));

vi.mock("ai", async importOriginal => {
  const actual = await importOriginal<{
    generateText: typeof generateTextFn;
  }>();
  return { ...actual, generateText: mocks.generateText };
});
vi.mock("@dqbd/tiktoken", async importOriginal => {
  const actual = await importOriginal<{
    encoding_for_model: typeof encodingForModelFn;
  }>();
  return {
    ...actual,
    encoding_for_model: vi.fn(actual.encoding_for_model),
  };
});
vi.mock("../../../lib/generic-ai", () => ({
  getModel: mocks.getModel,
}));

import { encoding_for_model } from "@dqbd/tiktoken";
import { keepWholeLines, performDirectQuoteQuery, performQuery } from "./query";
import type { Meta } from "..";
import type { Document, FormatObject } from "../../../controllers/v2/types";
import {
  applyScrapeOptionsDefaults,
  scrapeOptions,
} from "../../../controllers/v2/types";
import { CostTracking } from "../../../lib/cost-tracking";
import { withZeroDataRetention } from "../../../lib/otel-tracer";
import { modelPrices } from "../../../lib/model-prices";
import { AbortManager, AbortManagerThrownError } from "../lib/abortManager";
import { createService, replaceService } from "../../../service/service";
import type {
  LlmModel,
  LlmProvider,
  LlmProviderName,
} from "../../../service/llm-providers";

const noopLogger = createLogger({ silent: true });

type TestFormatInput =
  | FormatObject
  | { type: "query"; prompt: string; mode?: "freeform" | "directQuote" };

function makeMeta(formats: Array<TestFormatInput>): Meta {
  const normalizedFormats: Array<FormatObject> = formats.map(f =>
    f.type === "query" ? { ...f, mode: f.mode ?? "freeform" } : f,
  );
  return {
    id: "scrape-id",
    url: "https://example.com",
    ctx: { teamId: "test-team", zeroDataRetention: false },
    state: {},
    options: {
      ...applyScrapeOptionsDefaults(scrapeOptions.parse({})),
      formats: normalizedFormats,
    },
    internalOptions: {
      teamId: "test-team",
      orgId: null,
      zeroDataRetention: false,
    },
    logger: noopLogger,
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
  };
}

function makeDocument(markdown: string): Document {
  return {
    markdown,
    metadata: { statusCode: 200, proxyUsed: "basic" },
  };
}

function calls(): Array<GenerateTextArgs> {
  return mocks.generateText.mock.calls.map(([args]) => args);
}

function modelIdOf(model: GenerateTextArgs["model"]): string {
  return typeof model === "string" ? model : model.modelId;
}

function stringPrompt(prompt: GenerateTextArgs["prompt"]): string {
  if (typeof prompt !== "string") {
    throw new Error("Expected string prompt");
  }
  return prompt;
}

function respond(text: string) {
  mocks.generateText.mockResolvedValueOnce({
    text,
    usage: { inputTokens: 1, outputTokens: 1 },
  });
}

// One sentence per line; roughly 9 tokens per line.
function page(lines: number): string {
  return Array.from(
    { length: lines },
    (_, i) => `Line number ${i} says something short.`,
  ).join("\n\n");
}

function countTokens(text: string): number {
  const encoder = encoding_for_model("gpt-4o");
  try {
    return encoder.encode(text).length;
  } finally {
    encoder.free();
  }
}

// The numbered lines sent to the directQuote model.
function sentLines(prompt: GenerateTextArgs["prompt"]): Array<string> {
  return stringPrompt(prompt).split("<lines")[1].split("\n").slice(1, -1);
}

let realEncodingForModel: typeof encoding_for_model;

beforeAll(async () => {
  ({ encoding_for_model: realEncodingForModel } = await vi.importActual<{
    encoding_for_model: typeof encodingForModelFn;
  }>("@dqbd/tiktoken"));
});

function isExtensionProviderName(name: string): name is LlmProviderName {
  return name.length > 0;
}

const stubProvider = (name: string, enabled: () => boolean): LlmProvider => {
  if (!isExtensionProviderName(name)) {
    throw new Error("Provider name must be non-empty");
  }
  return {
    name,
    enabled,
    model: (id: string): LlmModel => new MockLanguageModelV3({ modelId: id }),
  };
};

let vertexEnabled = false;

beforeEach(() => {
  vertexEnabled = false;
  replaceService(
    createService(
      {
        modules: {},
        extensions: [
          {
            name: "extra-llm",
            llmProviders: [
              stubProvider("vertex", () => vertexEnabled),
              stubProvider("google", () => true),
            ],
          },
        ],
      },
      {
        core: {
          name: "core",
          llmProviders: [
            stubProvider("openai", () => true),
            stubProvider("ollama", () => false),
          ],
        },
        logger: { error: vi.fn() },
      },
    ),
  );
  mocks.generateText.mockReset();
  mocks.getModel
    .mockReset()
    .mockImplementation(
      (name: string) => new MockLanguageModelV3({ modelId: name }),
    );
  vi.mocked(encoding_for_model)
    .mockReset()
    .mockImplementation(realEncodingForModel);
});

afterEach(() => {
  replaceService(undefined);
});

describe("keepWholeLines", () => {
  const text = "0: first\n1: second\n2: third";

  it("drops a partial last line", () => {
    expect(keepWholeLines(text, "0: first\n1: sec")).toBe("0: first");
  });

  it("keeps a last line the cut ends exactly at", () => {
    expect(keepWholeLines(text, "0: first\n1: second")).toBe(
      "0: first\n1: second",
    );
    expect(keepWholeLines(text, "0: first\n")).toBe("0: first");
  });

  it("keeps a single line longer than the budget, cut short", () => {
    expect(keepWholeLines("0: one very long line", "0: one very")).toBe(
      "0: one very",
    );
  });
});

function useCoreProvidersOnly(options?: {
  openai?: boolean;
  ollama?: boolean;
}) {
  replaceService(
    createService(
      { modules: {} },
      {
        core: {
          name: "core",
          llmProviders: [
            stubProvider("openai", () => options?.openai ?? true),
            stubProvider("ollama", () => options?.ollama ?? false),
          ],
        },
        logger: { error: vi.fn() },
      },
    ),
  );
}

describe("performDirectQuoteQuery highlights", () => {
  it("uses gemini-3.5-flash-lite with minimal thinking on vertex or google", async () => {
    respond("[0]");
    const docGoogle = makeDocument("hello world.");
    const resGoogle = await performDirectQuoteQuery(
      makeMeta([]),
      docGoogle,
      "what does it say?",
      "hello world.",
      "highlights",
    );
    expect(resGoogle).toBe("hello world.");
    expect(mocks.getModel.mock.calls[0]).toEqual([
      "gemini-3.5-flash-lite",
      "google",
      { ctx: { teamId: "test-team", zeroDataRetention: false } },
    ]);
    expect(calls()[0].providerOptions).toEqual({
      google: { thinkingConfig: { thinkingLevel: "minimal" } },
    });

    mocks.getModel.mockClear();
    vertexEnabled = true;
    respond("[0]");
    const docVertex = makeDocument("hello world.");
    await performDirectQuoteQuery(
      makeMeta([]),
      docVertex,
      "what does it say?",
      "hello world.",
      "highlights",
    );
    expect(mocks.getModel.mock.calls[0]).toEqual([
      "gemini-3.5-flash-lite",
      "vertex",
      { ctx: { teamId: "test-team", zeroDataRetention: false } },
    ]);
  });

  it("keeps whole lines within a smaller-window fallback model's budget", async () => {
    mocks.generateText.mockRejectedValueOnce(new Error("unavailable"));
    respond("[0]");
    const markdown = page(40_000);
    const document = makeDocument(markdown);

    const highlights = await performDirectQuoteQuery(
      makeMeta([]),
      document,
      "what does line 0 say?",
      markdown,
      "highlights",
    );

    const [gemini, mini] = calls();
    expect(modelIdOf(gemini.model)).toBe("gemini-3.5-flash-lite");
    expect(sentLines(gemini.prompt)).toHaveLength(40_000);
    expect(modelIdOf(mini.model)).toBe("gpt-4o-mini");
    expect(mini.telemetry?.functionId).toBe("performQuery/highlights");

    const lines = sentLines(mini.prompt);
    expect(lines.length).toBeLessThan(40_000);
    lines.forEach((line, i) =>
      expect(line).toBe(`${i}: Line number ${i} says something short.`),
    );
    const budget = Math.floor(
      modelPrices["gpt-4o-mini"].max_input_tokens * 0.8,
    );
    const tokens = countTokens(lines.join("\n"));
    expect(tokens).toBeLessThanOrEqual(budget);
    expect(tokens).toBeGreaterThan(budget - 100);
    expect(highlights).toContain("Line number 0");
    expect(document.warning).toContain(
      "highlights were generated from the first part of it",
    );
  });

  it("keeps part of a single sentence longer than the window", async () => {
    useCoreProvidersOnly();
    respond("[0]");
    // One sentence (no punctuation), ~300k tokens (> gpt-4o-mini's 80% budget).
    const markdown = "word ".repeat(300_000);
    const document = makeDocument(markdown);

    await performDirectQuoteQuery(
      makeMeta([]),
      document,
      "anything about words?",
      markdown,
      "highlights",
    );

    const budget = Math.floor(
      modelPrices["gpt-4o-mini"].max_input_tokens * 0.8,
    );
    const lines = sentLines(calls()[0].prompt);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^0: word word/);
    expect(countTokens(lines[0])).toBeLessThanOrEqual(budget);
  });

  it("trims by bytes when the tokenizer fails", async () => {
    useCoreProvidersOnly();
    vi.mocked(encoding_for_model).mockImplementationOnce(() => {
      throw new Error("tokenizer unavailable");
    });
    respond("[0]");
    const markdown = page(40_000);
    const document = makeDocument(markdown);

    const highlights = await performDirectQuoteQuery(
      makeMeta([]),
      document,
      "what does line 0 say?",
      markdown,
      "highlights",
    );

    const budget = Math.floor(
      modelPrices["gpt-4o-mini"].max_input_tokens * 0.8,
    );
    const lines = sentLines(calls()[0].prompt);
    lines.forEach((line, i) =>
      expect(line).toBe(`${i}: Line number ${i} says something short.`),
    );
    // The byte cut keeps everything up to the last whole line.
    const bytes = Buffer.byteLength(lines.join("\n"));
    expect(bytes).toBeLessThanOrEqual(budget);
    expect(bytes).toBeGreaterThan(budget - 100);
    expect(highlights).toContain("Line number 0");
  });

  it("sends small pages untouched", async () => {
    respond("[1]");
    const document = makeDocument(page(3));

    await performQuery(
      makeMeta([
        { type: "query", prompt: "what does line 1 say?", mode: "directQuote" },
      ]),
      document,
    );

    const [args] = calls();
    expect(args.telemetry?.functionId).toBe("performQuery/directQuote");
    expect(args.prompt).toContain("2: Line number 2");
    expect(document.warning).toBeUndefined();
  });

  it("trims long pages through performQuery and populates answer and warning", async () => {
    useCoreProvidersOnly();
    respond("[0]");
    const document = makeDocument(page(40_000));

    await performQuery(
      makeMeta([
        { type: "query", prompt: "what does line 0 say?", mode: "directQuote" },
      ]),
      document,
    );

    const [args] = calls();
    expect(args.telemetry?.functionId).toBe("performQuery/directQuote");
    expect(sentLines(args.prompt).length).toBeLessThan(40_000);
    expect(document.answer).toContain("Line number 0");
    expect(document.warning).toContain(
      "answer was generated from the first part of it",
    );
  });
});

describe("performQuery freeform", () => {
  it("trims the page separately for a smaller-window fallback model", async () => {
    mocks.generateText.mockRejectedValueOnce(new Error("unavailable"));
    respond("the answer");
    // ~180k tokens: fits Gemini's window, not gpt-4o-mini's.
    const markdown = "lorem ipsum dolor sit amet ".repeat(36_000);
    const document = makeDocument(markdown);

    await performQuery(
      makeMeta([{ type: "query", prompt: "what is this?" }]),
      document,
    );

    const [gemini, mini] = calls();
    expect(modelIdOf(gemini.model)).toBe("gemini-3.5-flash-lite");
    expect(gemini.providerOptions).toEqual({
      google: { thinkingConfig: { thinkingLevel: "minimal" } },
    });
    expect(gemini.prompt).toContain(markdown);
    expect(modelIdOf(mini.model)).toBe("gpt-4o-mini");
    // The page is trimmed to exactly 80% of gpt-4o-mini's window; the rest of
    // the prompt is a few tags.
    const budget = Math.floor(
      modelPrices["gpt-4o-mini"].max_input_tokens * 0.8,
    );
    const miniTokens = countTokens(stringPrompt(mini.prompt));
    expect(miniTokens).toBeLessThanOrEqual(budget + 100);
    expect(miniTokens).toBeGreaterThan(budget - 100);
    expect(mini.telemetry?.functionId).toBe("performQuery/freeform");
    expect(document.answer).toBe("the answer");
    expect(document.warning).toContain(
      "the answer was generated from the first part of it",
    );
  });

  it("does not byte-trim or warn when a literal special token fits the token budget", async () => {
    useCoreProvidersOnly();
    respond("the answer");
    const budget = Math.floor(
      modelPrices["gpt-4o-mini"].max_input_tokens * 0.8,
    );
    // " the" is one o200k token and four bytes, so the page is longer in
    // bytes than the budget (tiktoken runs) and shorter in tokens.
    const filler = " the".repeat(Math.ceil((budget + 1) / 4));
    const midpoint = Math.floor(filler.length / 2);
    const markdown =
      filler.slice(0, midpoint) +
      "<|endoftext|>" +
      filler.slice(midpoint) +
      " END_OF_PAGE";
    expect(Buffer.byteLength(markdown, "utf8")).toBeGreaterThan(budget);
    const encoder = encoding_for_model("gpt-4o");
    try {
      expect(encoder.encode(markdown, [], []).length).toBeLessThan(budget);
    } finally {
      encoder.free();
    }

    const document = makeDocument(markdown);
    const meta = makeMeta([{ type: "query", prompt: "what is this?" }]);
    const warn = vi.spyOn(meta.logger, "warn");

    await performQuery(meta, document);

    const prompt = stringPrompt(calls()[0].prompt);
    expect(document.answer).toBe("the answer");
    expect(document.warning).toBeUndefined();
    expect(warn).not.toHaveBeenCalledWith(
      "Tokenizer failed, trimming by bytes",
      expect.anything(),
    );
    expect(prompt).toContain("<|endoftext|>");
    expect(prompt).toContain(" END_OF_PAGE");
    expect(prompt).toContain(markdown);
  });

  it("picks vertex when the registered vertex provider is enabled, otherwise google", async () => {
    respond("from google");
    const docGoogle = makeDocument("hello");
    await performQuery(makeMeta([{ type: "query", prompt: "hi" }]), docGoogle);
    expect(mocks.getModel.mock.calls[0]).toEqual([
      "gemini-3.5-flash-lite",
      "google",
      { ctx: { teamId: "test-team", zeroDataRetention: false } },
    ]);

    mocks.getModel.mockClear();
    vertexEnabled = true;
    respond("from vertex");
    const docVertex = makeDocument("hello");
    await performQuery(makeMeta([{ type: "query", prompt: "hi" }]), docVertex);
    expect(mocks.getModel.mock.calls[0]).toEqual([
      "gemini-3.5-flash-lite",
      "vertex",
      { ctx: { teamId: "test-team", zeroDataRetention: false } },
    ]);
  });

  it("uses openai directly when only core LLM providers are registered", async () => {
    replaceService(
      createService(
        { modules: {} },
        {
          core: {
            name: "core",
            llmProviders: [
              stubProvider("openai", () => true),
              stubProvider("ollama", () => false),
            ],
          },
          logger: { error: vi.fn() },
        },
      ),
    );

    respond("from openai");
    const doc = makeDocument("hello");
    await performQuery(makeMeta([{ type: "query", prompt: "hi" }]), doc);

    expect(mocks.getModel.mock.calls).toEqual([
      [
        "gpt-4o-mini",
        "openai",
        { ctx: { teamId: "test-team", zeroDataRetention: false } },
      ],
    ]);
    expect(doc.answer).toBe("from openai");
  });

  it("skips disabled google and vertex providers in freeform mode", async () => {
    replaceService(
      createService(
        {
          modules: {},
          extensions: [
            {
              name: "extra-llm",
              llmProviders: [
                stubProvider("vertex", () => false),
                stubProvider("google", () => false),
              ],
            },
          ],
        },
        {
          core: {
            name: "core",
            llmProviders: [
              stubProvider("openai", () => true),
              stubProvider("ollama", () => false),
            ],
          },
          logger: { error: vi.fn() },
        },
      ),
    );

    respond("from openai");
    const doc = makeDocument("hello");
    await performQuery(makeMeta([{ type: "query", prompt: "hi" }]), doc);

    expect(mocks.getModel.mock.calls).toEqual([
      [
        "gpt-4o-mini",
        "openai",
        { ctx: { teamId: "test-team", zeroDataRetention: false } },
      ],
    ]);
    expect(doc.answer).toBe("from openai");
  });

  it("uses ollama in freeform mode when ollama is enabled and optional providers are absent", async () => {
    replaceService(
      createService(
        { modules: {} },
        {
          core: {
            name: "core",
            llmProviders: [
              stubProvider("openai", () => false),
              stubProvider("ollama", () => true),
            ],
          },
          logger: { error: vi.fn() },
        },
      ),
    );

    respond("from ollama");
    const doc = makeDocument("hello");
    await performQuery(makeMeta([{ type: "query", prompt: "hi" }]), doc);

    expect(mocks.getModel.mock.calls).toEqual([
      [
        "gpt-4o-mini",
        "ollama",
        { ctx: { teamId: "test-team", zeroDataRetention: false } },
      ],
    ]);
    expect(doc.answer).toBe("from ollama");
  });

  it("falls back to the default core provider in directQuote/highlights when vertex and google are unregistered", async () => {
    replaceService(
      createService(
        { modules: {} },
        {
          core: {
            name: "core",
            llmProviders: [
              stubProvider("openai", () => true),
              stubProvider("ollama", () => false),
            ],
          },
          logger: { error: vi.fn() },
        },
      ),
    );

    respond("[0]");
    const markdown = "hello world.";
    const doc = makeDocument(markdown);
    const highlights = await performDirectQuoteQuery(
      makeMeta([]),
      doc,
      "what does it say?",
      markdown,
      "highlights",
    );

    expect(mocks.getModel.mock.calls).toEqual([
      [
        "gpt-4o-mini",
        "openai",
        { ctx: { teamId: "test-team", zeroDataRetention: false } },
      ],
    ]);
    expect(highlights).toBe("hello world.");
  });

  it.each(["freeform", "directQuote"] as const)(
    "rejects %s without trying disabled providers",
    async mode => {
      useCoreProvidersOnly({ openai: false, ollama: false });
      await expect(
        performQuery(
          makeMeta([{ type: "query", prompt: "what does it say?", mode }]),
          makeDocument("hello world."),
        ),
      ).rejects.toMatchObject({ code: "LLM_NOT_CONFIGURED" });
      expect(mocks.getModel).not.toHaveBeenCalled();
      expect(mocks.generateText).not.toHaveBeenCalled();
    },
  );

  it("does not fall back from Google to disabled OpenAI", async () => {
    replaceService(
      createService(
        { modules: {} },
        {
          core: {
            name: "core",
            llmProviders: [
              stubProvider("google", () => true),
              stubProvider("openai", () => false),
            ],
          },
          logger: { error: vi.fn() },
        },
      ),
    );
    mocks.generateText.mockRejectedValueOnce(new Error("upstream failed"));
    const doc = makeDocument("hello world.");
    await performQuery(makeMeta([{ type: "query", prompt: "hi" }]), doc);
    expect(mocks.getModel).toHaveBeenCalledTimes(1);
    expect(mocks.getModel.mock.calls[0][1]).toBe("google");
    expect(doc.warning).toContain("Query generation failed after all models.");
  });
});

function zdrMeta(formats: Array<TestFormatInput>): Meta {
  const meta = makeMeta(formats);
  meta.internalOptions.zeroDataRetention = true;
  return meta;
}

type ZdrSource = "internalOptions" | "ctx" | "active";

const ZDR_SOURCES: Array<ZdrSource> = ["internalOptions", "ctx", "active"];

function metaWithZdrFrom(
  source: ZdrSource,
  formats: Array<TestFormatInput>,
): Meta {
  const meta = makeMeta(formats);
  if (source === "internalOptions") {
    meta.internalOptions.zeroDataRetention = true;
  } else if (source === "ctx") {
    meta.ctx = { teamId: "test-team", zeroDataRetention: true };
  }
  return meta;
}

function runWithZdrFrom<T>(source: ZdrSource, fn: () => Promise<T>) {
  return source === "active" ? withZeroDataRetention(true, fn) : fn();
}

function providersUsed(): Array<string | undefined> {
  return mocks.getModel.mock.calls.map(([, provider]) => provider);
}

describe("zero data retention routing", () => {
  beforeEach(() => {
    vertexEnabled = true;
  });

  it("answers freeform queries without Gemini and with telemetry off", async () => {
    respond("from openai");
    const doc = makeDocument("hello");
    await performQuery(zdrMeta([{ type: "query", prompt: "hi" }]), doc);

    expect(providersUsed()).toEqual(["openai"]);
    expect(modelIdOf(calls()[0].model)).toBe("gpt-4o-mini");
    expect(calls()[0].telemetry).toEqual({
      isEnabled: false,
      integrations: [],
    });
    expect(doc.answer).toBe("from openai");
    expect(doc.warning).toBeUndefined();
  });

  it.each(ZDR_SOURCES)(
    "routes freeform and directQuote away from Gemini when ZDR comes from %s",
    async source => {
      respond("from openai");
      respond("[0]");
      const freeformDoc = makeDocument("hello world.");
      await runWithZdrFrom(source, () =>
        performQuery(
          metaWithZdrFrom(source, [{ type: "query", prompt: "hi" }]),
          freeformDoc,
        ),
      );
      const highlights = await runWithZdrFrom(source, () =>
        performDirectQuoteQuery(
          metaWithZdrFrom(source, []),
          makeDocument("hello world."),
          "what does it say?",
          "hello world.",
          "highlights",
        ),
      );

      expect(providersUsed()).toEqual(["openai", "openai"]);
      expect(calls().map(args => args.telemetry?.isEnabled)).toEqual([
        false,
        false,
      ]);
      expect(freeformDoc.answer).toBe("from openai");
      expect(highlights).toBe("hello world.");
    },
  );

  it.each(["query", "highlights"] as const)(
    "never falls back to Gemini in directQuote %s when every allowed model fails",
    async purpose => {
      mocks.generateText.mockRejectedValue(new Error("upstream failed"));
      const markdown = "hello world.";
      const result = await performDirectQuoteQuery(
        zdrMeta([]),
        makeDocument(markdown),
        "what does it say?",
        markdown,
        purpose,
      );

      expect(result).toBeNull();
      expect(providersUsed()).toEqual(["openai"]);
      expect(calls().map(args => args.telemetry?.isEnabled)).toEqual([false]);
    },
  );

  it("returns highlights from the allowed provider", async () => {
    respond("[0]");
    const markdown = "hello world.";
    const highlights = await performDirectQuoteQuery(
      zdrMeta([]),
      makeDocument(markdown),
      "what does it say?",
      markdown,
      "highlights",
    );

    expect(providersUsed()).toEqual(["openai"]);
    expect(highlights).toBe("hello world.");
  });

  it("keeps the unsupported warning when only Gemini providers are enabled", async () => {
    replaceService(
      createService(
        {
          modules: {},
          extensions: [
            {
              name: "extra-llm",
              llmProviders: [stubProvider("vertex", () => true)],
            },
          ],
        },
        {
          core: {
            name: "core",
            llmProviders: [
              stubProvider("openai", () => false),
              stubProvider("ollama", () => false),
            ],
          },
          logger: { error: vi.fn() },
        },
      ),
    );

    const doc = makeDocument("hello");
    await performQuery(zdrMeta([{ type: "query", prompt: "hi" }]), doc);

    expect(mocks.getModel).not.toHaveBeenCalled();
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(doc.answer).toBeUndefined();
    expect(doc.warning).toContain(
      "Query mode is not supported with zero data retention.",
    );
  });

  it("keeps the unsupported warning when no LLM provider is enabled", async () => {
    useCoreProvidersOnly({ openai: false, ollama: false });

    const doc = makeDocument("hello");
    await performQuery(zdrMeta([{ type: "query", prompt: "hi" }]), doc);

    expect(mocks.getModel).not.toHaveBeenCalled();
    expect(doc.warning).toContain(
      "Query mode is not supported with zero data retention.",
    );
  });

  it("still prefers Gemini without zero data retention", async () => {
    respond("from vertex");
    await performQuery(
      makeMeta([{ type: "query", prompt: "hi" }]),
      makeDocument("hello"),
    );

    expect(providersUsed()).toEqual(["vertex"]);
    expect(calls()[0].telemetry?.isEnabled).not.toBe(false);
  });
});

describe("query abort handling", () => {
  it("passes meta.abort.asSignal() to generateText in performDirectQuoteQuery", async () => {
    respond("[0]");
    const meta = makeMeta([]);
    const document = makeDocument("hello world.");

    await performDirectQuoteQuery(
      meta,
      document,
      "what does it say?",
      "hello world.",
      "highlights",
    );

    const [args] = calls();
    expect(args.abortSignal).toBe(meta.abort.asSignal());
  });

  it("throws AbortManagerThrownError before calling generateText when already aborted", async () => {
    const controller = new AbortController();
    const timeoutError = new Error("scrape timed out");
    controller.abort();

    const meta = makeMeta([]);
    meta.abort = new AbortManager({
      signal: controller.signal,
      tier: "scrape",
      throwable: () => timeoutError,
    });

    await expect(
      performDirectQuoteQuery(
        meta,
        makeDocument("hello world."),
        "what does it say?",
        "hello world.",
        "highlights",
      ),
    ).rejects.toMatchObject({
      name: "AbortManagerThrownError",
      tier: "scrape",
      inner: timeoutError,
    });
    expect(mocks.generateText).not.toHaveBeenCalled();
  });

  it("rethrows AbortManagerThrownError when performDirectQuoteQuery aborts in flight", async () => {
    const controller = new AbortController();
    const timeoutError = new Error("scrape timed out");

    const meta = makeMeta([]);
    meta.abort = new AbortManager({
      signal: controller.signal,
      tier: "scrape",
      throwable: () => timeoutError,
    });

    mocks.generateText.mockImplementationOnce(async ({ abortSignal }) => {
      controller.abort();
      expect(abortSignal?.aborted).toBe(true);
      const err = new Error("The operation was aborted");
      err.name = "AbortError";
      throw err;
    });

    const caught: unknown = await performDirectQuoteQuery(
      meta,
      makeDocument("hello world."),
      "what does it say?",
      "hello world.",
      "highlights",
    ).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(AbortManagerThrownError);
    if (!(caught instanceof AbortManagerThrownError)) {
      return;
    }
    expect(caught.tier).toBe("scrape");
    expect(caught.inner).toBe(timeoutError);
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
  });

  it("passes abortSignal and stops model fallback when performQuery freeform aborts", async () => {
    const controller = new AbortController();
    const timeoutError = new Error("scrape timed out");

    const meta = makeMeta([{ type: "query", prompt: "hi" }]);
    meta.abort = new AbortManager({
      signal: controller.signal,
      tier: "scrape",
      throwable: () => timeoutError,
    });

    mocks.generateText.mockImplementationOnce(async ({ abortSignal }) => {
      expect(abortSignal).toBe(meta.abort.asSignal());
      controller.abort();
      throw abortSignal?.reason ?? new Error("aborted");
    });

    const caught: unknown = await performQuery(
      meta,
      makeDocument("hello world."),
    ).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(AbortManagerThrownError);
    if (!(caught instanceof AbortManagerThrownError)) {
      return;
    }
    expect(caught.tier).toBe("scrape");
    expect(caught.inner).toBe(timeoutError);
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
  });
});
