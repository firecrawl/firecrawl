import { vi } from "vitest";
import type { generateObject as generateObjectFn } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { createLogger } from "winston";

type GenerateObjectArgs = Parameters<typeof generateObjectFn>[0];
type MockGenerateObjectResult = {
  object: JsonObject;
  usage: { inputTokens: number; outputTokens: number };
};

const mocks = vi.hoisted(() => ({
  generateObject: vi.fn<
    (args: GenerateObjectArgs) => Promise<MockGenerateObjectResult>
  >(async () => ({
    object: { ok: true },
    usage: { inputTokens: 1, outputTokens: 1 },
  })),
}));

vi.mock("../../../lib/ai-telemetry", () => ({
  aiTelemetry: (options: unknown) => options,
}));
vi.mock("ai", async importOriginal => {
  const actual = await importOriginal<{
    generateObject: typeof generateObjectFn;
  }>();
  return {
    ...actual,
    generateObject: mocks.generateObject,
  };
});

import { encoding_for_model } from "@dqbd/tiktoken";
import { z } from "zod";
import {
  generateCompletions,
  generateCrawlerOptionsFromPrompt,
  performCleanContent,
  performSummary,
} from "./llmExtract";
import { prepareOptionalScalarAbstentionSchema } from "./optionalScalarAbstention";
import type { Meta } from "..";
import {
  applyScrapeOptionsDefaults,
  scrapeOptions,
} from "../../../controllers/v2/types";
import { AbortManager } from "../lib/abortManager";
import { CostTracking } from "../../../lib/cost-tracking";
import { jsonRecordSchema } from "../../../lib/json-types";
import type { JsonObject } from "../../../lib/json-types";
import { modelPrices } from "../../../lib/model-prices";
import { createService, replaceService } from "../../../service/service";

const noopLogger = createLogger({ silent: true });

const wrappedJsonSchema = z.object({
  schema: z.object({
    jsonSchema: jsonRecordSchema,
  }),
});

const telemetrySchema = z.object({
  isEnabled: z.boolean().optional(),
  recordInputs: z.boolean().optional(),
  recordOutputs: z.boolean().optional(),
  functionId: z.string().optional(),
  metadata: jsonRecordSchema.optional(),
});

const schemaWithPropertiesSchema = z.object({
  properties: jsonRecordSchema,
});

function run(markdown: string, modelId: string, schema?: unknown) {
  return generateCompletions({
    logger: noopLogger,
    options: { schema },
    markdown,
    model: new MockLanguageModelV3({ modelId }),
    retryModel: new MockLanguageModelV3({ modelId }),
    costTrackingOptions: { costTracking: new CostTracking(), metadata: {} },
    metadata: { teamId: "test-team" },
  });
}

function lastCall(): GenerateObjectArgs {
  const calls = mocks.generateObject.mock.calls;
  expect(calls).toHaveLength(1);
  return calls[0][0];
}

function lastCallPrompt(): string {
  const prompt = lastCall().prompt;
  if (typeof prompt !== "string") {
    throw new Error("Expected string prompt");
  }
  return prompt;
}

function lastCallJsonSchema(): JsonObject {
  const parsed = wrappedJsonSchema.safeParse(lastCall());
  if (!parsed.success) {
    throw new Error("Expected schema.jsonSchema object");
  }
  return parsed.data.schema.jsonSchema;
}

function lastCallTelemetry() {
  const parsed = telemetrySchema.safeParse(lastCall().telemetry);
  if (!parsed.success) {
    throw new Error("Expected telemetry object");
  }
  return {
    isEnabled: parsed.data.isEnabled,
    recordInputs: parsed.data.recordInputs,
    recordOutputs: parsed.data.recordOutputs,
    functionId: parsed.data.functionId,
    metadata: parsed.data.metadata,
  };
}

const telemetryEnabledSchema = z.object({ isEnabled: z.boolean() });

function lastCallTelemetryEnabled(): boolean {
  return telemetryEnabledSchema.parse(lastCall().telemetry).isEnabled;
}

function makeSummaryMeta(zeroDataRetention: boolean): Meta {
  return {
    id: "test-scrape",
    url: "https://example.com",
    ctx: { teamId: "test-team", zeroDataRetention },
    state: {},
    options: {
      ...applyScrapeOptionsDefaults(scrapeOptions.parse({})),
      formats: [{ type: "summary" }],
    },
    internalOptions: { zeroDataRetention, teamId: "test-team", orgId: null },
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

function countTokens(text: string): number {
  const encoder = encoding_for_model("gpt-4o-mini");
  try {
    return encoder.encode(text).length;
  } finally {
    encoder.free();
  }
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
              name: "openai",
              enabled: () => true,
              model: modelId =>
                new MockLanguageModelV3({ modelId, provider: "openai" }),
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

beforeEach(() => {
  mocks.generateObject.mockClear();
});

describe("generateCompletions content trimming", () => {
  // ~3.3 characters per token like real pages: ~400k tokens, more than
  // gpt-6-luna's window.
  const hugeMarkdown =
    "The quick brown fox jumps over the lazy dog. [link](https://example.com/a/b?c=1) 12345 ".repeat(
      15_000,
    );

  it("trims content that would overflow the model's context window", async () => {
    const result = await run(hugeMarkdown, "gpt-6-luna");

    expect(result.warning).toContain(
      "the input has been automatically trimmed",
    );
    // The content is trimmed to exactly 80% of the window; the rest of the
    // prompt is a short instruction.
    const budget = Math.floor(modelPrices["gpt-6-luna"].max_input_tokens * 0.8);
    const promptTokens = countTokens(lastCallPrompt());
    expect(promptTokens).toBeGreaterThan(budget);
    expect(promptTokens).toBeLessThanOrEqual(budget + 100);
  });

  it("leaves content that fits untouched", async () => {
    const markdown = "a small page";
    const result = await run(markdown, "gpt-6-luna");

    expect(result.warning).toBeUndefined();
    expect(lastCallPrompt()).toContain(markdown);
  });

  it("does not trim for models without known limits", async () => {
    const result = await run(hugeMarkdown, "some-unlisted-model");

    expect(result.warning).toBeUndefined();
    expect(lastCallPrompt()).toContain(hugeMarkdown);
  });
});

describe("generateCompletions schema normalization", () => {
  it("turns a bare property map into an object schema, skipping $schema", async () => {
    await run("page", "gpt-4o-mini", {
      $schema: "http://json-schema.org/draft-07/schema#",
      judgments: {
        type: "array",
        items: {
          type: "object",
          properties: { citation: { type: "String" } },
        },
      },
    });

    expect(lastCallJsonSchema()).toEqual({
      type: "object",
      properties: {
        judgments: {
          type: "array",
          items: {
            type: "object",
            properties: { citation: { type: "string" } },
            required: ["citation"],
            additionalProperties: false,
          },
        },
      },
      required: ["judgments"],
      additionalProperties: false,
    });
  });

  it("wraps nullable root arrays in an object", async () => {
    await run("page", "gpt-4o-mini", {
      type: ["array", "null"],
      items: { type: "string" },
    });

    expect(lastCallJsonSchema()).toEqual({
      type: "object",
      properties: {
        items: { type: ["array", "null"], items: { type: "string" } },
      },
      required: ["items"],
      additionalProperties: false,
    });
  });

  it("closes nullable objects so strict mode accepts them", async () => {
    await run("page", "gpt-4o-mini", {
      type: "object",
      properties: {
        address: {
          type: ["object", "null"],
          properties: { city: { type: "string" } },
        },
      },
    });

    const parsedSchema =
      schemaWithPropertiesSchema.safeParse(lastCallJsonSchema());
    expect(
      parsedSchema.success ? parsedSchema.data.properties.address : undefined,
    ).toEqual({
      type: ["object", "null"],
      properties: { city: { type: "string" } },
      required: ["city"],
      additionalProperties: false,
    });
  });

  it("preserves synthetically nullable optional scalar types through strict normalization", async () => {
    const prepared = prepareOptionalScalarAbstentionSchema({
      type: "object",
      properties: {
        name: { type: "string" },
        price: { type: "number" },
        status: { type: "string", enum: ["open", "closed"] },
      },
      required: ["name"],
    });
    expect(prepared).not.toBeNull();

    await run("page", "gpt-4o-mini", prepared?.wireSchema);

    expect(lastCallJsonSchema()).toEqual({
      type: "object",
      properties: {
        name: { type: "string" },
        price: { type: ["number", "null"] },
        status: { type: "string", enum: ["open", "closed"] },
      },
      required: ["name", "price", "status"],
      additionalProperties: false,
    });
  });
});

describe("generateCompletions telemetry metadata", () => {
  it("tags crawl-prompt spans with the crawl id", async () => {
    await generateCrawlerOptionsFromPrompt(
      "only the blog",
      noopLogger,
      new CostTracking(),
      { teamId: "test-team", crawlId: "test-crawl" },
    );

    const telemetry = lastCallTelemetry();
    expect(telemetry.functionId).toBe("generateCrawlerOptionsFromPrompt");
    expect(telemetry.metadata).toMatchObject({
      teamId: "test-team",
      crawlId: "test-crawl",
    });
  });

  it("leaves crawlId out when previewing params without a crawl", async () => {
    await generateCrawlerOptionsFromPrompt(
      "only the blog",
      noopLogger,
      new CostTracking(),
      { teamId: "test-team" },
    );

    expect(lastCallTelemetry().metadata).toEqual({
      teamId: "test-team",
    });
  });

  it("keeps tagging scrape spans with the scrape id", async () => {
    await generateCompletions({
      logger: noopLogger,
      options: {},
      markdown: "page",
      costTrackingOptions: { costTracking: new CostTracking(), metadata: {} },
      metadata: { teamId: "test-team", scrapeId: "test-scrape" },
    });

    expect(lastCallTelemetry().metadata).toMatchObject({
      teamId: "test-team",
      scrapeId: "test-scrape",
    });
  });

  it("adds the requesting feature's span metadata without overriding the job ids", async () => {
    await generateCompletions({
      logger: noopLogger,
      options: {},
      markdown: "page",
      costTrackingOptions: { costTracking: new CostTracking(), metadata: {} },
      metadata: {
        teamId: "test-team",
        functionId: "monitor/searchJudge",
        scrapeId: "test-scrape",
        telemetry: {
          teamId: "other-team",
          jobId: "test-check",
          jobKind: "monitor",
          feature: "monitor_search_judge",
        },
      },
    });

    const telemetry = lastCallTelemetry();
    expect(telemetry.functionId).toBe("monitor/searchJudge");
    expect(telemetry.metadata).toMatchObject({
      teamId: "test-team",
      scrapeId: "test-scrape",
      jobId: "test-check",
      jobKind: "monitor",
      feature: "monitor_search_judge",
    });
  });

  it("omits teamId and disables content capture for isolated shadow telemetry", async () => {
    await generateCompletions({
      logger: noopLogger,
      options: {},
      markdown: "page",
      costTrackingOptions: { costTracking: new CostTracking(), metadata: {} },
      metadata: {
        teamId: "",
        functionId: "optionalAbstentionShadow",
        telemetry: {
          teamId: "stale-team",
          feature: "optional_abstention_shadow",
        },
      },
      telemetryRecordInputs: false,
      telemetryRecordOutputs: false,
    });

    const telemetry = lastCallTelemetry();
    expect(telemetry).toEqual({
      isEnabled: true,
      recordInputs: false,
      recordOutputs: false,
      functionId: "optionalAbstentionShadow",
      metadata: {
        feature: "optional_abstention_shadow",
      },
    });
  });
});

describe("performSummary zero data retention", () => {
  beforeEach(() => {
    mocks.generateObject.mockImplementationOnce(async () => ({
      object: { summary: "A short summary." },
      usage: { inputTokens: 1, outputTokens: 1 },
    }));
  });

  it("summarizes with telemetry off under zero data retention", async () => {
    const document = await performSummary(makeSummaryMeta(true), {
      markdown: "# Page\n\nSome content.",
      metadata: { statusCode: 200, proxyUsed: "basic" },
    });

    expect(document.summary).toBe("A short summary.");
    expect(document.warning).toBeUndefined();
    expect(lastCallTelemetryEnabled()).toBe(false);
  });

  it("keeps telemetry on without zero data retention", async () => {
    const document = await performSummary(makeSummaryMeta(false), {
      markdown: "# Page\n\nSome content.",
      metadata: { statusCode: 200, proxyUsed: "basic" },
    });

    expect(document.summary).toBe("A short summary.");
    expect(lastCallTelemetryEnabled()).toBe(true);
  });
});

describe("performSummary failure", () => {
  it("keeps the page and adds a warning when the model call fails", async () => {
    mocks.generateObject.mockRejectedValueOnce(new Error("upstream failed"));

    const document = await performSummary(makeSummaryMeta(true), {
      markdown: "# Page\n\nSome content.",
      metadata: { statusCode: 200, proxyUsed: "basic" },
    });

    expect(document.markdown).toBe("# Page\n\nSome content.");
    expect(document.summary).toBeUndefined();
    expect(document.warning).toContain("Summary generation failed");
  });
});

function makeCleanContentMeta(zeroDataRetention: boolean): Meta {
  const meta = makeSummaryMeta(zeroDataRetention);
  return {
    ...meta,
    options: { ...meta.options, formats: [], onlyCleanContent: true },
  };
}

describe("performCleanContent zero data retention", () => {
  beforeEach(() => {
    mocks.generateObject.mockImplementationOnce(async () => ({
      object: { cleanedContent: "Cleaned content." },
      usage: { inputTokens: 1, outputTokens: 1 },
    }));
  });

  it("cleans content with telemetry off under zero data retention", async () => {
    const document = await performCleanContent(makeCleanContentMeta(true), {
      markdown: "# Page\n\nSome content.",
      metadata: { statusCode: 200, proxyUsed: "basic" },
    });

    expect(document.markdown).toBe("Cleaned content.");
    expect(document.warning).toBeUndefined();
    expect(lastCallTelemetryEnabled()).toBe(false);
    expect(lastCall().providerOptions?.openai).toEqual({
      strictJsonSchema: true,
      reasoningEffort: "none",
      store: false,
    });
  });

  it("keeps telemetry on without zero data retention", async () => {
    const document = await performCleanContent(makeCleanContentMeta(false), {
      markdown: "# Page\n\nSome content.",
      metadata: { statusCode: 200, proxyUsed: "basic" },
    });

    expect(document.markdown).toBe("Cleaned content.");
    expect(lastCallTelemetryEnabled()).toBe(true);
    expect(lastCall().providerOptions?.openai).toEqual({
      strictJsonSchema: true,
      reasoningEffort: "none",
    });
  });
});

describe("performCleanContent failure", () => {
  it("keeps the markdown and adds a warning when the model call fails", async () => {
    mocks.generateObject.mockRejectedValueOnce(new Error("upstream failed"));

    const document = await performCleanContent(makeCleanContentMeta(true), {
      markdown: "# Page\n\nSome content.",
      metadata: { statusCode: 200, proxyUsed: "basic" },
    });

    expect(document.markdown).toBe("# Page\n\nSome content.");
    expect(document.warning).toContain("Content cleaning failed");
  });
});
