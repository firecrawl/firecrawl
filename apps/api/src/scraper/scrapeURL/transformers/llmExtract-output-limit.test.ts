import { vi } from "vitest";
import type {
  generateObject as generateObjectFn,
  generateText as generateTextFn,
} from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { createLogger } from "winston";

type GenerateObjectArgs = Parameters<typeof generateObjectFn>[0];
type MockGenerateObjectResult = {
  object: unknown;
  usage: { inputTokens: number; outputTokens: number };
};

const mocks = vi.hoisted(() => ({
  generateObject:
    vi.fn<(args: GenerateObjectArgs) => Promise<MockGenerateObjectResult>>(),
  generateText: vi.fn(),
}));

vi.mock("ai", async importOriginal => {
  const actual = await importOriginal<{
    generateObject: typeof generateObjectFn;
    generateText: typeof generateTextFn;
  }>();
  return {
    ...actual,
    generateObject: mocks.generateObject,
    generateText: mocks.generateText,
  };
});

import { JSONParseError, NoObjectGeneratedError } from "ai";
import { generateCompletions, isTruncatedJson } from "./llmExtract";
import { CostTracking } from "../../../lib/cost-tracking";

const noopLogger = createLogger({ silent: true });

function run(costTracking = new CostTracking()) {
  return generateCompletions({
    logger: noopLogger,
    options: {
      schema: {
        type: "object",
        properties: { items: { type: "array", items: { type: "string" } } },
      },
    },
    markdown: "page",
    model: new MockLanguageModelV3({ modelId: "gpt-4o-mini" }),
    retryModel: new MockLanguageModelV3({ modelId: "gpt-4.1-mini" }),
    costTrackingOptions: { costTracking, metadata: {} },
    metadata: { teamId: "test-team" },
  });
}

// Mirrors the SDK: the repair hook runs on the unparseable text, and the call
// fails if it returns null.
function respondWith(
  text: string,
  finishReason: "length" | "stop",
  tryRepair = true,
  cacheReadTokens?: number,
) {
  mocks.generateObject.mockImplementationOnce(async args => {
    const repaired = tryRepair
      ? await args.experimental_repairText?.({
          text,
          error: new JSONParseError({ text, cause: new Error("parse failed") }),
        })
      : undefined;
    if (repaired !== null && repaired !== undefined) {
      const parsed: unknown = JSON.parse(repaired);
      return {
        object: parsed,
        usage: { inputTokens: 1, outputTokens: 1 },
      };
    }
    throw new NoObjectGeneratedError({
      message: "No object generated: could not parse the response.",
      text,
      response: {
        id: "test-response",
        timestamp: new Date(0),
        modelId: "gpt-4o-mini",
      },
      usage: {
        inputTokens: 40,
        outputTokens: 20,
        totalTokens: 60,
        inputTokenDetails: {
          noCacheTokens: 40 - (cacheReadTokens ?? 0),
          cacheReadTokens,
          cacheWriteTokens: undefined,
        },
        outputTokenDetails: {
          textTokens: 20,
          reasoningTokens: undefined,
        },
      },
      finishReason,
    });
  });
}

beforeEach(() => {
  mocks.generateObject.mockReset();
  mocks.generateText.mockReset();
});

describe("isTruncatedJson", () => {
  it.each([
    ['{"items": ["a", "b"', true],
    ['{"items": ["a", "unterminated', true],
    ['```json\n{"items": [', true],
    [String.raw`{"quote": "\"}`, true],
    ['{"items": ["a", "b"]}', false],
    ['```json\n{"items": ["a"]}\n```', false],
    ['{"brace": "}", "bracket": "["}', false],
    ["not json at all", false],
    ['{"items": [1, 2}', false],
    ['[{"a": 1]', false],
    ['{"a": 1}}', false],
  ])("%s -> %s", (text, expected) => {
    expect(isTruncatedJson(text)).toBe(expected);
  });
});

describe("generateCompletions at the output token limit", () => {
  it("returns nothing and skips the LLM repair when output was cut off", async () => {
    const costTracking = new CostTracking();
    respondWith('{"items": ["a", "b", "c', "length");

    await expect(run(costTracking)).rejects.toThrow(
      "the extracted data exceeded the model's maximum output length",
    );
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(costTracking.calls).toMatchObject([
      { model: "gpt-4o-mini", tokens: { input: 40, output: 20 } },
    ]);
    expect(costTracking.toJSON().totalCost).toBeGreaterThan(0);
  });

  it("records a truncated fallback response against the fallback model", async () => {
    const costTracking = new CostTracking();
    mocks.generateObject.mockRejectedValueOnce(new Error("Quota exceeded"));
    respondWith('{"items": ["a", "b", "c', "length");

    await expect(run(costTracking)).rejects.toThrow(
      "the extracted data exceeded the model's maximum output length",
    );
    expect(mocks.generateObject).toHaveBeenCalledTimes(2);
    expect(costTracking.calls).toMatchObject([
      { model: "gpt-4.1-mini", tokens: { input: 40, output: 20 } },
    ]);
    expect(costTracking.toJSON().totalCost).toBeGreaterThan(0);
  });

  it("uses the fallback cache-read rate for usage reported on truncated output", async () => {
    const costTracking = new CostTracking();
    mocks.generateObject.mockRejectedValueOnce(new Error("Quota exceeded"));
    respondWith('{"items": ["a", "b", "c', "length", true, 25);
    await expect(run(costTracking)).rejects.toThrow(
      "the extracted data exceeded the model's maximum output length",
    );
    expect(costTracking.calls).toMatchObject([
      { model: "gpt-4.1-mini", tokens: { input: 40, output: 20 } },
    ]);
    expect(costTracking.toJSON().totalCost).toBeCloseTo(0.0000405, 10);
  });

  it("still repairs complete output wrapped in a code block", async () => {
    const costTracking = new CostTracking();
    respondWith('```json\n{"items": ["a"]}\n```', "stop");

    const result = await run(costTracking);

    expect(result.extract).toEqual({ items: ["a"] });
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(costTracking.calls).toMatchObject([
      { model: "gpt-4o-mini", tokens: { input: 1, output: 1 } },
    ]);
  });

  it("records usage once when recovering a JSON object from the SDK error", async () => {
    const costTracking = new CostTracking();
    respondWith('```json\n{"items": ["a"]}\n```', "stop", false);

    const result = await run(costTracking);

    expect(result.extract).toEqual({ items: ["a"] });
    expect(costTracking.calls).toMatchObject([
      { model: "gpt-4o-mini", tokens: { input: 40, output: 20 } },
    ]);
  });
});
