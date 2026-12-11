import { vi } from "vitest";
import type { extractData as extractDataFn } from "../lib/jsonExtract";
import type {
  encoding_for_model as encodingForModelFn,
  get_encoding as getEncodingFn,
} from "@dqbd/tiktoken";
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
import { encoding_for_model, get_encoding } from "@dqbd/tiktoken";
import type { Tiktoken } from "@dqbd/tiktoken";
import type { InternalOptions, Meta } from "..";
import type { Document } from "../../../controllers/v2/types";
import {
  applyScrapeOptionsDefaults,
  scrapeOptions,
} from "../../../controllers/v2/types";
import { CostTracking } from "../../../lib/cost-tracking";
import { coreLlmProviders } from "../../../lib/generic-ai";
import { AbortManager } from "../lib/abortManager";
import { createService, replaceService } from "../../../service/service";

vi.mock("@dqbd/tiktoken", () => ({
  encoding_for_model: vi.fn(),
  // gpt-6-luna has no published tiktoken encoding; the trim path falls back
  // to get_encoding("o200k_base"). A 4-chars-per-token stub is enough for
  // budget-sizing tests.
  get_encoding: vi.fn(() => ({
    encode: (s: string) => new Uint32Array(Math.ceil(s.length / 4)),
    decode: (tokens: Uint32Array) => new Uint8Array(tokens.length * 4),
    free: () => {},
  })),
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
        core: { name: "core", llmProviders: coreLlmProviders },
        logger: { error: vi.fn() },
      },
    ),
  );
});

afterAll(() => {
  replaceService(undefined);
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
    expect(args.extractOptions.metadata).toEqual({
      teamId: "test-team",
      functionId: "performLLMExtract",
      scrapeId: "test-id",
      telemetry: undefined,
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
      telemetry: metadata,
    });
    expect(args.metadata.functionId).toBe("monitor/searchJudge");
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

describe("selectModelForSchema (#6273)", () => {
  it("never defaults to a model OpenAI has dated for shutdown", async () => {
    const { selectModelForSchema } = await import("./llmExtract");
    const recursive = {
      type: "object",
      properties: { child: { $ref: "#/definitions/node" } },
      definitions: { node: { type: "object" } },
    };
    const cases = [
      selectModelForSchema(undefined),
      selectModelForSchema({ type: "object", properties: {} }),
      selectModelForSchema(recursive),
    ];
    for (const { modelName } of cases) {
      // gpt-4o-mini and gpt-4.1 snapshots shut down January 14, 2027.
      expect(["gpt-4o-mini", "gpt-4.1"]).not.toContain(modelName);
      const { modelPriceByName } = await import("./llmExtract");
      expect(
        modelPriceByName.has(modelName),
        `${modelName} must be priced in model-prices.ts so cost tracking works`,
      ).toBe(true);
    }
  });
});

describe("gpt-6-luna support (cubic review on #6303)", () => {
  it("trims with a real encoding instead of the character fallback", async () => {
    // gpt-6-luna is not a tiktoken model, so trimToTokenLimit falls back to
    // get_encoding("o200k_base"). Restore the real get_encoding (the module
    // stub above only models budget sizing and its decode returns zero
    // bytes), so this checks the actual token-slice + decode round-trip.
    const { get_encoding: realGetEncoding } = await vi.importActual<{
      get_encoding: typeof getEncodingFn;
    }>("@dqbd/tiktoken");
    vi.mocked(get_encoding).mockImplementation(name => realGetEncoding(name));

    const { trimToTokenLimit } = await import("./llmExtract");
    // Dense JSON-ish text so the candidate exceeds the token budget and the
    // encode -> slice -> decode path actually runs.
    const text = "[1,2,3,4,5,6,7,8,9,10],".repeat(200);
    const result = trimToTokenLimit(text, 100, "gpt-6-luna");
    expect(result.warning ?? "").not.toContain(
      "Failed to derive number of LLM tokens",
    );
    expect(result.numTokens).toBeLessThanOrEqual(100);
    // A real decode of a token prefix is byte-identical to the input's
    // prefix (all-ASCII here), which the stubbed encoder could never produce.
    expect(text.startsWith(result.text)).toBe(true);
  });

  it("prices inputs above 272K tokens at the higher tier", async () => {
    const { calculateCost } = await import("./llmExtract");
    const below = calculateCost("gpt-6-luna", 272_000, 1000);
    expect(below).toBeCloseTo((272_000 * 0.1 + 1000 * 0.5) / 1e6, 10);
    const above = calculateCost("gpt-6-luna", 300_000, 1000);
    expect(above).toBeCloseTo((300_000 * 0.2 + 1000 * 0.75) / 1e6, 10);
  });
});
