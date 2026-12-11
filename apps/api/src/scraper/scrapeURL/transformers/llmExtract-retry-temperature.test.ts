import { MockLanguageModelV3 } from "ai/test";
import { vi } from "vitest";
import { createLogger } from "winston";
import { CostTracking } from "../../../lib/cost-tracking";
import { getModel } from "../../../lib/generic-ai";
import type { JsonObject } from "../../../lib/json-types";
import {
  generateCrawlerOptionsFromPrompt,
  generateSchemaFromPrompt,
} from "./llmExtract";

vi.mock("../../../lib/generic-ai", () => ({ getModel: vi.fn() }));

const logger = createLogger({ silent: true });
const metadata = { teamId: "test-team" };
const schema = {
  type: "object",
  properties: { name: { type: "string" } },
  required: ["name"],
  additionalProperties: false,
};

function reply(
  object: JsonObject,
): Awaited<ReturnType<MockLanguageModelV3["doGenerate"]>> {
  return {
    content: [{ type: "text", text: JSON.stringify(object) }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: {
      inputTokens: {
        total: 1,
        noCache: 1,
        cacheRead: undefined,
        cacheWrite: undefined,
      },
      outputTokens: { total: 1, text: 1, reasoning: undefined },
    },
    warnings: [],
  };
}

beforeEach(() => vi.mocked(getModel).mockReset());

it("varies the model's sampling after a schema fails strict validation", async () => {
  const unsupported = { type: "string" };
  const model = new MockLanguageModelV3({
    modelId: "gpt-4o-mini",
    doGenerate: [reply(unsupported), reply(unsupported), reply(schema)],
  });
  vi.mocked(getModel).mockReturnValue(model);
  const result = await generateSchemaFromPrompt(
    "extract a name",
    logger,
    new CostTracking(),
    metadata,
  );
  expect(result.extract).toEqual(schema);
  expect(model.doGenerateCalls.map(call => call.temperature)).toEqual([
    0, 0.1, 0.3,
  ]);
});

it("varies the model's sampling when retrying crawler options after an error", async () => {
  const generate = vi
    .fn<MockLanguageModelV3["doGenerate"]>()
    .mockRejectedValueOnce(new Error("transient test failure"))
    .mockRejectedValueOnce(new Error("transient test failure"))
    .mockResolvedValueOnce(reply({ maxDepth: 2 }));
  const model = new MockLanguageModelV3({
    modelId: "gpt-4o-mini",
    doGenerate: generate,
  });
  vi.mocked(getModel).mockReturnValue(model);
  const result = await generateCrawlerOptionsFromPrompt(
    "crawl two levels",
    logger,
    new CostTracking(),
    metadata,
  );
  expect(result.extract).toEqual({ maxDepth: 2 });
  expect(model.doGenerateCalls.map(call => call.temperature)).toEqual([
    0, 0.1, 0.3,
  ]);
});

it.each(["gpt-5-mini", "openai/gpt-5-mini", "openrouter/openai/gpt-5-mini"])(
  "keeps the fixed GPT-5 temperature for deployment override %s",
  async modelId => {
    const model = new MockLanguageModelV3({
      modelId,
      doGenerate: reply(schema),
    });
    vi.mocked(getModel).mockReturnValue(model);
    await generateSchemaFromPrompt(
      "extract a name",
      logger,
      new CostTracking(),
      metadata,
    );
    expect(model.doGenerateCalls.map(call => call.temperature)).toEqual([1]);
  },
);

it("applies the fallback model's temperature rule after a rate limit", async () => {
  const primary = new MockLanguageModelV3({
    modelId: "gpt-4o-mini",
    doGenerate: async () => {
      throw new Error("rate limit");
    },
  });
  const fallback = new MockLanguageModelV3({
    modelId: "gpt-5-mini",
    doGenerate: reply({ maxDepth: 2 }),
  });
  vi.mocked(getModel)
    .mockReturnValueOnce(primary)
    .mockReturnValueOnce(fallback);
  const result = await generateCrawlerOptionsFromPrompt(
    "crawl two levels",
    logger,
    new CostTracking(),
    metadata,
  );
  expect(result.extract).toEqual({ maxDepth: 2 });
  expect(primary.doGenerateCalls.map(call => call.temperature)).toEqual([0]);
  expect(fallback.doGenerateCalls.map(call => call.temperature)).toEqual([1]);
});
