import { MockLanguageModelV3 } from "ai/test";
import { createLogger } from "winston";
import { CostTracking } from "../../../lib/cost-tracking";
import { generateCompletions } from "./llmExtract";

const logger = createLogger({ silent: true });

function modelWithCachedUsage(modelId: string, failure?: string) {
  return new MockLanguageModelV3({
    modelId,
    doGenerate: async () => {
      if (failure) {
        throw new Error(failure);
      }
      return {
        content: [{ type: "text", text: '{"name":"example"}' }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: {
            total: 2000,
            noCache: 500,
            cacheRead: 1500,
            cacheWrite: undefined,
          },
          outputTokens: { total: 20, text: 20, reasoning: undefined },
        },
        warnings: [],
      };
    },
  });
}

it.each([
  ["object primary", "object", false, "gpt-4o-mini", 0.0001995],
  ["text primary", "no-object", false, "gpt-4o-mini", 0.0001995],
  ["object fallback", "object", true, "gpt-4.1-mini", 0.000382],
  ["text fallback", "no-object", true, "gpt-4.1-mini", 0.000382],
] as const)(
  "prices only uncached input at the full rate (%s)",
  async (_case, mode, useFallback, model, cost) => {
    const costTracking = new CostTracking();
    await generateCompletions({
      logger,
      options: { prompt: "extract name" },
      markdown: "example",
      mode,
      model: modelWithCachedUsage(
        "gpt-4o-mini",
        useFallback ? "rate limit" : undefined,
      ),
      retryModel: modelWithCachedUsage("gpt-4.1-mini"),
      costTrackingOptions: { costTracking, metadata: {} },
      metadata: { teamId: "test-team" },
    });
    expect(costTracking.calls).toMatchObject([
      { model, tokens: { input: 2000, output: 20 } },
    ]);
    expect(costTracking.toJSON().totalCost).toBeCloseTo(cost, 10);
  },
);
