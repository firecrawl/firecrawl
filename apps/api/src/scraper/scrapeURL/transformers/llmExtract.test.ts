import { MockLanguageModelV3 } from "ai/test";
import { vi } from "vitest";
import type { extractData as extractDataFn } from "../lib/jsonExtract";
import type { encoding_for_model as encodingForModelFn } from "@dqbd/tiktoken";
import { createLogger } from "winston";

vi.mock("../lib/jsonExtract", async importOriginal => {
  const actual = await importOriginal<{
    extractData: typeof extractDataFn;
  }>();
  return {
    ...actual,
    extractData: vi.fn(async () => ({
      extractedDataArray: [],
      warning: undefined,
    })),
  };
});

import {
  performCleanContent,
  performLLMExtract,
  performSummary,
  removeDefaultProperty,
  trimToTokenLimit,
} from "./llmExtract";
import { extractData } from "../lib/jsonExtract";
import { JSON_GROUNDING_SYSTEM_PROMPT } from "./jsonGroundingPrompt";
import { config } from "../../../config";
import { encoding_for_model } from "@dqbd/tiktoken";
import type { Tiktoken } from "@dqbd/tiktoken";
import type { InternalOptions, Meta } from "..";
import type {
  Document,
  JsonFormatWithOptions,
} from "../../../controllers/v2/types";
import type { JsonObject } from "../../../lib/json-types";
import {
  applyScrapeOptionsDefaults,
  scrapeOptions,
} from "../../../controllers/v2/types";
import { CostTracking } from "../../../lib/cost-tracking";
import { AbortManager } from "../lib/abortManager";
import { createService, replaceService } from "../../../service/service";

vi.mock("@dqbd/tiktoken", () => ({
  encoding_for_model: vi.fn(),
}));

function makeBaseMeta(overrides: {
  url?: string;
  options?: Partial<Meta["options"]>;
  internalOptions?: Partial<InternalOptions>;
  logger?: Meta["logger"];
}): Meta {
  return {
    id: "test-id",
    url: overrides.url ?? "https://example.com",
    ctx: { teamId: "test-team", zeroDataRetention: false },
    state: {},
    options: {
      ...applyScrapeOptionsDefaults(scrapeOptions.parse({})),
      ...overrides.options,
    },
    internalOptions: {
      zeroDataRetention: false,
      teamId: "test-team",
      orgId: null,
      ...overrides.internalOptions,
    },
    logger: overrides.logger ?? createLogger({ silent: true }),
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

function makeCleanContentMeta(
  onlyCleanContent: boolean,
  logger?: Meta["logger"],
): Meta {
  return makeBaseMeta({
    options: { onlyCleanContent },
    logger,
  });
}

function makeSummaryMeta(): Meta {
  return makeBaseMeta({
    options: { formats: [{ type: "summary" }] },
  });
}

function makeSchemaMeta(
  schema: JsonObject,
  overrides: {
    prompt?: string;
    internalOptions?: Partial<InternalOptions>;
    logger?: Meta["logger"];
    url?: string;
  } = {},
): Meta {
  const format: JsonFormatWithOptions = { type: "json", schema };
  if (overrides.prompt !== undefined) {
    format.prompt = overrides.prompt;
  }
  const meta = makeBaseMeta({
    url: overrides.url ?? "https://example.com/item/123",
    options: {
      formats: [format],
    },
    internalOptions: overrides.internalOptions,
    logger: overrides.logger,
  });
  if (overrides.internalOptions?.zeroDataRetention !== undefined) {
    meta.ctx = {
      ...meta.ctx,
      zeroDataRetention: overrides.internalOptions.zeroDataRetention,
    };
  }
  return meta;
}

function makeJsonMeta(
  internalOptions: Partial<InternalOptions> = {},
  url = "https://example.com",
): Meta {
  return makeBaseMeta({
    url,
    options: {
      formats: [
        {
          type: "json",
          schema: {
            type: "object",
            properties: { rows: { type: "array" } },
          },
        },
      ],
    },
    internalOptions,
  });
}

function extractDataArgs() {
  const calls = vi.mocked(extractData).mock.calls;
  expect(calls).toHaveLength(1);
  return calls[0][0];
}

beforeAll(() => {
  replaceService(
    createService(
      { modules: {} },
      {
        core: {
          name: "core",
          llmProviders: [
            {
              name: "ollama",
              enabled: () => true,
              model: modelId =>
                new MockLanguageModelV3({ modelId, provider: "ollama" }),
            },
          ],
        },
        logger: { error: vi.fn() },
      },
    ),
  );
});

afterAll(() => {
  replaceService(undefined);
});

const originalGroundingPromptConfig = {
  JSON_GROUNDING_PROMPT: config.JSON_GROUNDING_PROMPT,
  JSON_GROUNDING_PROMPT_TEAM_IDS: config.JSON_GROUNDING_PROMPT_TEAM_IDS,
  JSON_GROUNDING_PROMPT_ROLLOUT_PERCENT:
    config.JSON_GROUNDING_PROMPT_ROLLOUT_PERCENT,
};

function setGroundingPrompt(enabled: boolean) {
  config.JSON_GROUNDING_PROMPT = enabled;
  config.JSON_GROUNDING_PROMPT_TEAM_IDS = undefined;
  config.JSON_GROUNDING_PROMPT_ROLLOUT_PERCENT = 0;
}

beforeEach(() => {
  setGroundingPrompt(false);
});

afterAll(() => {
  Object.assign(config, originalGroundingPromptConfig);
});

describe("removeDefaultProperty", () => {
  it("should remove the default property from a simple object", () => {
    const input = { default: "test", test: "test" };
    const expectedOutput = { test: "test" };
    expect(removeDefaultProperty(input)).toEqual(expectedOutput);
  });

  it("should remove the default property from a nested object", () => {
    const input = {
      default: "test",
      nested: { default: "nestedTest", test: "nestedTest" },
    };
    const expectedOutput = { nested: { test: "nestedTest" } };
    expect(removeDefaultProperty(input)).toEqual(expectedOutput);
  });

  it("should remove the default property from an array of objects", () => {
    const input = {
      array: [
        { default: "test1", test: "test1" },
        { default: "test2", test: "test2" },
      ],
    };
    const expectedOutput = { array: [{ test: "test1" }, { test: "test2" }] };
    expect(removeDefaultProperty(input)).toEqual(expectedOutput);
  });

  it("should handle objects without a default property", () => {
    const input = { test: "test" };
    const expectedOutput = { test: "test" };
    expect(removeDefaultProperty(input)).toEqual(expectedOutput);
  });

  it("should handle null and non-object inputs", () => {
    expect(removeDefaultProperty(null)).toBeNull();
    expect(removeDefaultProperty("string")).toBe("string");
    expect(removeDefaultProperty(123)).toBe(123);
  });
});

describe("trimToTokenLimit", () => {
  // Exercise the real tiktoken encoder/decoder rather than a mock. The function's
  // correctness (and the event-loop-freeze regression it guards against) depends on
  // the real encode -> slice -> decode round-trip, which a hand-rolled mock cannot
  // model faithfully.
  let realEncodingForModel: typeof encodingForModelFn;

  beforeAll(async () => {
    ({ encoding_for_model: realEncodingForModel } = await vi.importActual<{
      encoding_for_model: typeof encodingForModelFn;
    }>("@dqbd/tiktoken"));
  });

  // Records the length of every string handed to encode(), so we can prove the
  // synchronous tokenizer never has to chew through an unbounded input.
  let encodeInputLengths: Array<number>;
  let freeCalls: number;

  beforeEach(() => {
    vi.clearAllMocks();
    encodeInputLengths = [];
    freeCalls = 0;
    vi.mocked(encoding_for_model).mockImplementation(model => {
      const encoder = realEncodingForModel(model);
      const realEncode = encoder.encode.bind(encoder);
      const realFree = encoder.free.bind(encoder);
      encoder.encode = (input: string) => {
        encodeInputLengths.push(input.length);
        return realEncode(input);
      };
      encoder.free = () => {
        freeCalls++;
        return realFree();
      };
      return encoder;
    });
  });

  it("should return original text untouched if within token limit", () => {
    const text = "This is a test text";

    const result = trimToTokenLimit(text, 1000, "gpt-4o");

    expect(result.text).toBe(text);
    expect(result.numTokens).toBeGreaterThan(0);
    expect(result.numTokens).toBeLessThanOrEqual(1000);
    expect(result.warning).toBeUndefined();
    expect(freeCalls).toBe(1);
  });

  it("should trim to exactly maxTokens and return a byte-exact prefix", () => {
    const text = "The quick brown fox jumps over the lazy dog. ".repeat(100);
    const maxTokens = 50;

    const result = trimToTokenLimit(text, maxTokens, "gpt-4o");

    expect(result.numTokens).toBe(maxTokens);
    expect(result.warning).toContain("automatically trimmed");
    // ASCII content round-trips exactly, so the result must be a clean prefix.
    expect(text.startsWith(result.text)).toBe(true);
    expect(result.text.length).toBeLessThan(text.length);
    expect(freeCalls).toBe(1);
  });

  it("should append previous warning if provided", () => {
    const text = "This is a test text that is definitely too long. ".repeat(
      100,
    );
    const previousWarning = "Previous warning message";

    const result = trimToTokenLimit(text, 20, "gpt-4o", previousWarning);

    expect(result.warning).toContain("automatically trimmed");
    expect(result.warning).toContain(previousWarning);
  });

  it("should encode only a bounded amount of a huge input (freeze regression)", () => {
    // Before the fix, this synchronously tokenized the entire multi-megabyte
    // string (and re-encoded it in a loop), blocking the event loop for tens of
    // seconds. The pre-trim must cap how much text the encoder ever sees.
    const maxTokens = 1000;
    const huge = "A".repeat(10_000_000);

    const start = Date.now();
    const result = trimToTokenLimit(huge, maxTokens, "gpt-4o");
    const durationMs = Date.now() - start;

    // The encoder must never be handed more than the char-bounded candidate.
    expect(Math.max(...encodeInputLengths)).toBeLessThanOrEqual(maxTokens * 5);
    expect(result.numTokens).toBeLessThanOrEqual(maxTokens);
    expect(result.text.length).toBeLessThanOrEqual(maxTokens * 5);
    expect(result.warning).toBeDefined();
    // Generous threshold: bounded tokenization should complete near-instantly.
    expect(durationMs).toBeLessThan(2000);
    expect(freeCalls).toBe(1);
  });

  it("should use fallback approach when encoder initialization throws", () => {
    const text = "This is some text to test fallback";
    vi.mocked(encoding_for_model).mockImplementationOnce(() => {
      throw new Error("Encoder error");
    });

    const result = trimToTokenLimit(text, 10, "gpt-4o");

    expect(result.text.length).toBeLessThanOrEqual(Math.floor(10 * 2.8));
    expect(result.numTokens).toBe(10);
    expect(result.warning).toContain("Failed to derive number of LLM tokens");
  });

  it("should keep the previous warning when the text fits", () => {
    const result = trimToTokenLimit("short text", 1000, "gpt-4o", "earlier");

    expect(result.text).toBe("short text");
    expect(result.warning).toBe("earlier");
  });

  it("should handle empty text", () => {
    const result = trimToTokenLimit("", 10, "gpt-4o");

    expect(result.text).toBe("");
    expect(result.numTokens).toBe(0);
    expect(result.warning).toBeUndefined();
    expect(freeCalls).toBe(1);
  });

  it("should not crash on unicode and stay within the token budget", () => {
    const text = "Hello 👋 World 🌍 ".repeat(500);
    const maxTokens = 5;

    const result = trimToTokenLimit(text, maxTokens, "gpt-4o");

    expect(typeof result.text).toBe("string");
    expect(result.numTokens).toBeLessThanOrEqual(maxTokens);
    expect(result.warning).toContain("automatically trimmed");
    expect(freeCalls).toBe(1);
  });

  it("should pre-trim by characters even when the result fits the token budget", () => {
    // Repeated single characters tokenize into far fewer tokens than characters,
    // so a char-pre-trimmed candidate can already be under maxTokens.
    const maxTokens = 100;
    const text = "A".repeat(maxTokens * 5 * 4); // well past the char cap

    const result = trimToTokenLimit(text, maxTokens, "gpt-4o");

    expect(result.text.length).toBeLessThanOrEqual(maxTokens * 5);
    expect(result.text.length).toBeLessThan(text.length);
    expect(result.numTokens).toBeLessThanOrEqual(maxTokens);
    expect(result.warning).toContain("automatically trimmed");
  });
});

describe("performSummary", () => {
  it("should skip summary generation and add warning when markdown is empty", async () => {
    const result = await performSummary(makeSummaryMeta(), makeDocument(""));

    expect(result.summary).toBeUndefined();
    expect(result.warning).toContain(
      "Summary generation was skipped because the markdown content is empty",
    );
  });

  it("should skip summary generation when markdown is whitespace-only", async () => {
    const result = await performSummary(
      makeSummaryMeta(),
      makeDocument("   \n\t  "),
    );

    expect(result.summary).toBeUndefined();
    expect(result.warning).toContain(
      "Summary generation was skipped because the markdown content is empty",
    );
  });
});

describe("performCleanContent", () => {
  const mockEncode = vi.fn<Tiktoken["encode"]>();
  const mockFree = vi.fn<Tiktoken["free"]>();
  const mockEncoder: Tiktoken = {
    encode: mockEncode,
    free: mockFree,
    encode_ordinary: vi.fn<Tiktoken["encode_ordinary"]>(),
    encode_with_unstable: vi.fn<Tiktoken["encode_with_unstable"]>(),
    encode_single_token: vi.fn<Tiktoken["encode_single_token"]>(),
    decode: vi.fn<Tiktoken["decode"]>(),
    decode_single_token_bytes: vi.fn<Tiktoken["decode_single_token_bytes"]>(),
    token_byte_values: vi.fn<Tiktoken["token_byte_values"]>(),
    name: "mock",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(encoding_for_model).mockReturnValue(mockEncoder);
  });

  it("should skip cleaning when input tokens exceed model max output tokens", async () => {
    const longMarkdown = "A".repeat(200_000); // simulate a very long document
    // Simulate 80,000 tokens - well above gpt-4o-mini's 16,384 output limit
    mockEncode.mockReturnValue(new Uint32Array(80_000));

    const document = makeDocument(longMarkdown);
    const result = await performCleanContent(
      makeCleanContentMeta(true),
      document,
    );

    // Should preserve original markdown
    expect(result.markdown).toBe(longMarkdown);
    // Should have a warning about skipping
    expect(result.warning).toContain("Content cleaning was skipped");
    expect(result.warning).toContain("too long");
    expect(result.warning).toContain("80000 tokens");
    expect(result.warning).toContain("original markdown has been preserved");
  });

  it("should not skip cleaning when input tokens are within model output limit", async () => {
    // Simulate 5,000 tokens - well within gpt-4o-mini's 16,384 output limit
    mockEncode.mockReturnValue(new Uint32Array(5000));

    const document = makeDocument("Short content for cleaning");

    // Track whether logger.child was called with the generateCompletions method,
    // which only happens after the guard passes.
    const testLogger = createLogger({ silent: true });
    const loggerChild = vi.spyOn(testLogger, "child");
    const meta = makeCleanContentMeta(true, testLogger);

    // The call will fail inside generateCompletions (no LLM provider configured),
    // but if it gets that far, it proves the guard didn't fire.
    try {
      await performCleanContent(meta, document);
    } catch {
      // Expected - no LLM available in test
    }

    // Verify the guard did NOT skip: logger.child should have been called with
    // the generateCompletions method, which only happens after the guard.
    expect(loggerChild).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "performCleanContent/generateCompletions",
      }),
    );
    expect(document.warning ?? "").not.toContain(
      "Content cleaning was skipped because the content is too long",
    );
  });

  it("should return document unchanged when onlyCleanContent is false", async () => {
    const document = makeDocument("Some content");
    const result = await performCleanContent(
      makeCleanContentMeta(false),
      document,
    );

    expect(result.markdown).toBe("Some content");
    expect(result.warning).toBeUndefined();
  });
});

describe("performLLMExtract telemetry attribution", () => {
  beforeEach(() => {
    vi.mocked(extractData).mockClear();
  });

  it("traces plain JSON extraction as performLLMExtract", async () => {
    await performLLMExtract(makeJsonMeta(), makeDocument("# page"));

    const args = extractDataArgs();
    expect(args.extractOptions.model).toMatchObject({ provider: "ollama" });
    expect(args.extractOptions.retryModel).toMatchObject({
      provider: "ollama",
    });
    expect(args.extractOptions.metadata).toEqual({
      teamId: "test-team",
      functionId: "performLLMExtract",
      scrapeId: "test-id",
      telemetry: { jsonGroundingPrompt: "off" },
    });
    expect(args.metadata.functionId).toBe("performLLMExtract");
  });

  it("traces the extraction as the requesting feature when set", async () => {
    const metadata = {
      teamId: "test-team",
      monitorId: "test-monitor",
      jobId: "test-check",
      jobKind: "monitor",
      feature: "monitor_search_judge",
    };
    await performLLMExtract(
      makeJsonMeta({
        llmTelemetry: { functionId: "monitor/searchJudge", metadata },
      }),
      makeDocument("# page"),
    );

    const args = extractDataArgs();
    expect(args.extractOptions.metadata).toEqual({
      teamId: "test-team",
      functionId: "monitor/searchJudge",
      scrapeId: "test-id",
      telemetry: { ...metadata, jsonGroundingPrompt: "off" },
    });
    expect(args.metadata.functionId).toBe("monitor/searchJudge");
  });
});

describe("performLLMExtract grounding prompt", () => {
  const itemSchema = {
    type: "object",
    properties: { name: { type: "string" } },
    required: ["name"],
  };

  beforeEach(() => {
    vi.mocked(extractData).mockClear();
  });

  it("sends no system prompt by default", async () => {
    await performLLMExtract(makeSchemaMeta(itemSchema), makeDocument("# page"));

    const args = extractDataArgs();
    expect(args.extractOptions.options.systemPrompt).toBeUndefined();
    expect(args.extractOptions.metadata.telemetry).toEqual({
      jsonGroundingPrompt: "off",
    });
  });

  it("sends the grounding prompt and labels the call when enabled", async () => {
    setGroundingPrompt(true);
    await performLLMExtract(
      makeSchemaMeta(itemSchema, { prompt: "Extract main item" }),
      makeDocument("# page"),
    );

    const args = extractDataArgs();
    expect(args.extractOptions.options.systemPrompt).toBe(
      JSON_GROUNDING_SYSTEM_PROMPT,
    );
    expect(args.extractOptions.options.prompt).toBe("Extract main item");
    expect(args.extractOptions.options.schema).toEqual(itemSchema);
    expect(args.extractOptions.metadata.telemetry).toEqual({
      jsonGroundingPrompt: "on",
    });
  });

  it("leaves another feature's call through the json format as is", async () => {
    setGroundingPrompt(true);
    await performLLMExtract(
      makeJsonMeta({
        llmTelemetry: {
          functionId: "monitor/searchJudge",
          metadata: { feature: "monitor_search_judge" },
        },
      }),
      makeDocument("# page"),
    );

    const args = extractDataArgs();
    expect(args.extractOptions.options.systemPrompt).toBeUndefined();
    expect(args.extractOptions.metadata.telemetry).toEqual({
      feature: "monitor_search_judge",
      jsonGroundingPrompt: "off",
    });
  });
});

describe("performLLMExtract empty-result handling", () => {
  it("keeps the json key (null) and adds a warning when extraction produces nothing", async () => {
    const mockMeta = makeJsonMeta({}, "https://example.com/doc.pdf");
    const document = makeDocument("# some content");

    const result = await performLLMExtract(mockMeta, document);

    // the requested format must never vanish silently
    expect(result.json).toBeNull();
    expect(result.warning).toContain(
      "JSON extraction did not produce a result",
    );
  });
});

describe("performLLMExtract optional-scalar abstention", () => {
  const originalMode = process.env.JSON_OPTIONAL_ABSTENTION_MODE;
  const originalSampleRatio =
    process.env.JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO;

  const productSchema = {
    type: "object",
    properties: {
      name: { type: "string" },
      price: { type: "number" },
      subtitle: { type: "string" },
      inStock: { type: "boolean" },
      declaredNullable: { type: ["string", "null"] },
      status: { type: "string", enum: ["active", "archived"] },
      tags: { type: "array", items: { type: "string" } },
    },
    required: ["name"],
  };

  beforeEach(() => {
    vi.mocked(extractData).mockReset();
    delete process.env.JSON_OPTIONAL_ABSTENTION_MODE;
    delete process.env.JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(extractData).mockImplementation(async () => ({
      extractedDataArray: [],
      warning: undefined,
    }));
    if (originalMode === undefined) {
      delete process.env.JSON_OPTIONAL_ABSTENTION_MODE;
    } else {
      process.env.JSON_OPTIONAL_ABSTENTION_MODE = originalMode;
    }
    if (originalSampleRatio === undefined) {
      delete process.env.JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO;
    } else {
      process.env.JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO =
        originalSampleRatio;
    }
  });

  it.each([undefined, "off"])(
    "is a complete no-op when mode is %s",
    async modeValue => {
      if (modeValue === undefined) {
        delete process.env.JSON_OPTIONAL_ABSTENTION_MODE;
      } else {
        process.env.JSON_OPTIONAL_ABSTENTION_MODE = modeValue;
      }
      const testLogger = createLogger({ silent: true });
      const infoSpy = vi.spyOn(testLogger, "info");
      vi.mocked(extractData).mockResolvedValueOnce({
        extractedDataArray: [
          {
            name: "Widget",
            price: null,
            inStock: false,
            declaredNullable: null,
          },
        ],
        warning: undefined,
      });

      const result = await performLLMExtract(
        makeSchemaMeta(productSchema, { logger: testLogger }),
        makeDocument("# Widget"),
      );

      expect(vi.mocked(extractData)).toHaveBeenCalledTimes(1);
      const args = extractDataArgs();
      expect(args.extractOptions.options.schema).toEqual(productSchema);
      expect(args.extractOptions.options.systemPrompt).toBeUndefined();
      expect(result.json).toEqual({
        name: "Widget",
        price: null,
        inStock: false,
        declaredNullable: null,
      });
      expect(infoSpy).not.toHaveBeenCalledWith(
        "json_optional_abstention_shadow",
        expect.anything(),
      );
    },
  );

  it("widens eligible optional non-nullable scalars on the wire without adding a system prompt and strips only synthetic nulls in enforce mode", async () => {
    process.env.JSON_OPTIONAL_ABSTENTION_MODE = "enforce";
    vi.mocked(extractData).mockResolvedValueOnce({
      extractedDataArray: [
        {
          name: "Widget",
          price: null,
          subtitle: "Edition 1",
          inStock: false,
          declaredNullable: null,
          status: "archived",
          tags: [],
        },
      ],
      warning: undefined,
    });

    const result = await performLLMExtract(
      makeSchemaMeta(productSchema, { prompt: "Extract main item" }),
      makeDocument("# Widget (unavailable)"),
    );

    expect(vi.mocked(extractData)).toHaveBeenCalledTimes(1);
    const args = extractDataArgs();
    expect(args.extractOptions.options.prompt).toBe("Extract main item");
    expect(args.extractOptions.options.systemPrompt).toBeUndefined();
    expect(args.extractOptions.options.schema).toEqual({
      type: "object",
      properties: {
        name: { type: "string" },
        price: { type: ["number", "null"] },
        subtitle: { type: ["string", "null"] },
        inStock: { type: "boolean" },
        declaredNullable: { type: ["string", "null"] },
        status: { type: "string", enum: ["active", "archived"] },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["name"],
    });
    expect(result.json).toEqual({
      name: "Widget",
      subtitle: "Edition 1",
      inStock: false,
      declaredNullable: null,
      status: "archived",
      tags: [],
    });
    expect(result.json).not.toHaveProperty("price");
  });

  it("leaves schemas with zero eligible optional scalars untouched in enforce mode", async () => {
    process.env.JSON_OPTIONAL_ABSTENTION_MODE = "enforce";
    const allRequiredSchema = {
      type: "object",
      properties: {
        name: { type: "string" },
        price: { type: ["number", "null"] },
      },
      required: ["name"],
    };
    vi.mocked(extractData).mockResolvedValueOnce({
      extractedDataArray: [{ name: "Widget", price: null }],
      warning: undefined,
    });

    const result = await performLLMExtract(
      makeSchemaMeta(allRequiredSchema),
      makeDocument("# Widget"),
    );

    const args = extractDataArgs();
    expect(args.extractOptions.options.schema).toEqual(allRequiredSchema);
    expect(args.extractOptions.options.systemPrompt).toBeUndefined();
    expect(result.json).toEqual({ name: "Widget", price: null });
  });

  it("serves baseline, isolates billing, and logs shape-only shadow telemetry in shadow mode", async () => {
    process.env.JSON_OPTIONAL_ABSTENTION_MODE = "shadow";
    process.env.JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO = "1";

    const testLogger = createLogger({ silent: true });
    const infoSpy = vi.spyOn(testLogger, "info");
    const meta = makeSchemaMeta(productSchema, {
      url: "https://secret-shop.example/private-item",
      prompt: "secret user prompt",
      logger: testLogger,
      internalOptions: {
        llmTelemetry: {
          functionId: "monitor/searchJudge",
          metadata: { feature: "monitor_search_judge" },
        },
      },
    });

    vi.mocked(extractData)
      .mockImplementationOnce(async ({ extractOptions }) => {
        extractOptions.costTrackingOptions.costTracking.addCall({
          type: "other",
          metadata: { tag: "baseline" },
          model: "gpt-4o-mini",
          cost: 0.001,
        });
        return {
          extractedDataArray: [
            {
              name: "Secret Widget",
              price: 0,
              subtitle: "Edition 1",
              inStock: false,
              declaredNullable: null,
              status: "archived",
              tags: [],
            },
          ],
          warning: undefined,
        };
      })
      .mockImplementationOnce(async ({ extractOptions }) => {
        extractOptions.costTrackingOptions.costTracking.addCall({
          type: "other",
          metadata: { tag: "shadow" },
          model: "gpt-4o-mini",
          cost: 0.999,
        });
        return {
          extractedDataArray: [
            {
              name: "Secret Widget",
              price: null,
              subtitle: "Edition 1",
              inStock: false,
              declaredNullable: null,
              status: "archived",
              tags: [],
            },
          ],
          warning: undefined,
        };
      });

    const result = await performLLMExtract(
      meta,
      makeDocument("Secret page body content"),
    );

    // Baseline response and billing must remain completely unchanged.
    expect(result.json).toEqual({
      name: "Secret Widget",
      price: 0,
      subtitle: "Edition 1",
      inStock: false,
      declaredNullable: null,
      status: "archived",
      tags: [],
    });
    expect(result.warning).toBeUndefined();
    expect(meta.costTracking.calls).toHaveLength(1);
    expect(meta.costTracking.toJSON().totalCost).toBeCloseTo(0.001);

    await vi.waitFor(() => {
      expect(infoSpy).toHaveBeenCalledWith("json_optional_abstention_shadow", {
        canonicalLog: "json_optional_abstention_shadow",
        mode: "shadow",
        eligibleOptionalScalars: 2,
        baselineFilled: 2,
        candidateOmittedNulls: 1,
        baselineZerosBecameNull: 1,
        candidateError: false,
        shadowMs: expect.any(Number),
      });
    });

    // Shadow LLM telemetry must be isolated from customer team/job/feature attribution and content export.
    const shadowCallArgs = vi.mocked(extractData).mock.calls[1]?.[0];
    expect(shadowCallArgs).toBeDefined();
    expect(shadowCallArgs?.scrapeId).toBeUndefined();
    expect(shadowCallArgs?.metadata).toEqual({
      teamId: "",
      functionId: "optionalAbstentionShadow",
    });
    expect(shadowCallArgs?.extractOptions.metadata).toEqual({
      teamId: "",
      functionId: "optionalAbstentionShadow",
      telemetry: {
        feature: "optional_abstention_shadow",
        jsonGroundingPrompt: "off",
      },
    });
    expect(shadowCallArgs?.extractOptions.options.systemPrompt).toBeUndefined();
    expect(shadowCallArgs?.extractOptions.telemetryRecordInputs).toBe(false);
    expect(shadowCallArgs?.extractOptions.telemetryRecordOutputs).toBe(false);

    // Telemetry must be shape-only with no URL, prompt, schema, page text, or values.
    const serialized = JSON.stringify(infoSpy.mock.calls);
    expect(serialized).not.toContain("secret-shop.example");
    expect(serialized).not.toContain("secret user prompt");
    expect(serialized).not.toContain("Secret page body content");
    expect(serialized).not.toContain("Secret Widget");
    expect(serialized).not.toContain("declaredNullable");
  });

  it("isolates candidate rejections in shadow mode without affecting baseline output or warnings", async () => {
    process.env.JSON_OPTIONAL_ABSTENTION_MODE = "shadow";
    process.env.JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO = "1";

    const testLogger = createLogger({ silent: true });
    const infoSpy = vi.spyOn(testLogger, "info");
    vi.mocked(extractData)
      .mockResolvedValueOnce({
        extractedDataArray: [
          { name: "Widget", price: 0, subtitle: "Edition 1", inStock: true },
        ],
        warning: undefined,
      })
      .mockRejectedValueOnce(new Error("candidate upstream timeout"));

    const result = await performLLMExtract(
      makeSchemaMeta(productSchema, { logger: testLogger }),
      makeDocument("# Widget"),
    );

    expect(result.json).toEqual({
      name: "Widget",
      price: 0,
      subtitle: "Edition 1",
      inStock: true,
    });
    expect(result.warning).toBeUndefined();

    await vi.waitFor(() => {
      expect(infoSpy).toHaveBeenCalledWith("json_optional_abstention_shadow", {
        canonicalLog: "json_optional_abstention_shadow",
        mode: "shadow",
        eligibleOptionalScalars: 2,
        baselineFilled: 2,
        candidateOmittedNulls: 0,
        baselineZerosBecameNull: 0,
        candidateError: true,
        shadowMs: expect.any(Number),
      });
    });
  });

  it("sends the grounding prompt on the shadow call when the served call has it", async () => {
    process.env.JSON_OPTIONAL_ABSTENTION_MODE = "shadow";
    process.env.JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO = "1";
    setGroundingPrompt(true);
    vi.mocked(extractData).mockResolvedValue({
      extractedDataArray: [{ name: "Widget", price: 0 }],
      warning: undefined,
    });

    await performLLMExtract(
      makeSchemaMeta(productSchema),
      makeDocument("# Widget"),
    );

    await vi.waitFor(() => {
      expect(vi.mocked(extractData)).toHaveBeenCalledTimes(2);
    });
    const [servedCall, shadowCall] = vi.mocked(extractData).mock.calls;
    expect(servedCall[0].extractOptions.options.systemPrompt).toBe(
      JSON_GROUNDING_SYSTEM_PROMPT,
    );
    expect(shadowCall[0].extractOptions.options.systemPrompt).toBe(
      JSON_GROUNDING_SYSTEM_PROMPT,
    );
    expect(shadowCall[0].extractOptions.metadata.telemetry).toEqual({
      feature: "optional_abstention_shadow",
      jsonGroundingPrompt: "on",
    });
  });

  it("skips shadow execution for zeroDataRetention requests, 0-eligible schemas, and 0 sample ratio", async () => {
    process.env.JSON_OPTIONAL_ABSTENTION_MODE = "shadow";
    process.env.JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO = "1";

    // ZDR request
    vi.mocked(extractData).mockResolvedValueOnce({
      extractedDataArray: [{ name: "Widget", price: 0 }],
      warning: undefined,
    });
    await performLLMExtract(
      makeSchemaMeta(productSchema, {
        internalOptions: { zeroDataRetention: true },
      }),
      makeDocument("# Widget"),
    );
    expect(vi.mocked(extractData)).toHaveBeenCalledTimes(1);

    // 0-eligible schema
    vi.mocked(extractData).mockClear();
    vi.mocked(extractData).mockResolvedValueOnce({
      extractedDataArray: [{ name: "Widget" }],
      warning: undefined,
    });
    await performLLMExtract(
      makeSchemaMeta({
        type: "object",
        properties: { name: { type: "string" } },
        required: ["name"],
      }),
      makeDocument("# Widget"),
    );
    expect(vi.mocked(extractData)).toHaveBeenCalledTimes(1);

    // Restricted teamFlags (forced ZDR, DPA/training restrictions) even when zeroDataRetention is false
    for (const restrictedFlags of [
      { scrapeZDR: "forced" as const },
      { dpaRestricted: true },
      { trainingRestricted: true },
      { safeMode: true },
    ]) {
      vi.mocked(extractData).mockClear();
      vi.mocked(extractData).mockResolvedValueOnce({
        extractedDataArray: [{ name: "Widget", price: 0 }],
        warning: undefined,
      });
      await performLLMExtract(
        makeSchemaMeta(productSchema, {
          internalOptions: {
            zeroDataRetention: false,
            orgId: "org-1",
            teamFlags: restrictedFlags,
          },
        }),
        makeDocument("# Widget"),
      );
      expect(vi.mocked(extractData)).toHaveBeenCalledTimes(1);
    }

    // Fail closed when orgId is set without snapshotted teamFlags
    vi.mocked(extractData).mockClear();
    vi.mocked(extractData).mockResolvedValueOnce({
      extractedDataArray: [{ name: "Widget", price: 0 }],
      warning: undefined,
    });
    await performLLMExtract(
      makeSchemaMeta(productSchema, {
        internalOptions: {
          zeroDataRetention: false,
          orgId: "org-1",
        },
      }),
      makeDocument("# Widget"),
    );
    expect(vi.mocked(extractData)).toHaveBeenCalledTimes(1);

    // Sample ratio 0
    process.env.JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO = "0";
    vi.mocked(extractData).mockClear();
    vi.mocked(extractData).mockResolvedValueOnce({
      extractedDataArray: [{ name: "Widget", price: 0 }],
      warning: undefined,
    });
    await performLLMExtract(
      makeSchemaMeta(productSchema),
      makeDocument("# Widget"),
    );
    expect(vi.mocked(extractData)).toHaveBeenCalledTimes(1);
  });
});
