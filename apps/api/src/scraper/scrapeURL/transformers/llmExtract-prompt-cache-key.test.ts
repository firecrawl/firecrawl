import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import { createLogger } from "winston";
import { z } from "zod";
import { config } from "../../../config";
import { CostTracking } from "../../../lib/cost-tracking";
import type { JsonValue } from "../../../lib/json-types";
import { withZeroDataRetention } from "../../../lib/otel-tracer";
import { generateCompletions } from "./llmExtract";

const noopLogger = createLogger({ silent: true });

const capturedBodySchema = z.object({
  prompt_cache_key: z.string().optional(),
  response_format: z
    .object({
      type: z.string(),
      json_schema: z.object({ strict: z.boolean().optional() }).optional(),
    })
    .optional(),
});

type CapturedBody = z.infer<typeof capturedBodySchema>;

function jsonResponse(payload: JsonValue, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function responsesJson(text: string): Response {
  return jsonResponse({
    id: "resp_test",
    object: "response",
    created_at: 1_700_000_000,
    model: "gpt-4o-mini",
    output: [
      {
        id: "msg_test",
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text, annotations: [] }],
      },
    ],
    usage: { input_tokens: 12, output_tokens: 6, total_tokens: 18 },
  });
}

function chatJson(text: string): Response {
  return jsonResponse({
    id: "chatcmpl_test",
    object: "chat.completion",
    created: 1_700_000_000,
    model: "gpt-4o-mini",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: text },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
  });
}

function createCaptureOpenAI(
  respond: (attempt: number) => Response = () =>
    responsesJson(JSON.stringify({ title: "Example", price: 42 })),
) {
  const bodies: Array<CapturedBody> = [];
  let attempt = 0;
  const openai = createOpenAI({
    apiKey: "test-key",
    fetch: async (_url, init) => {
      if (typeof init?.body !== "string") {
        throw new Error("Expected string JSON request body");
      }
      bodies.push(capturedBodySchema.parse(JSON.parse(init.body)));
      attempt += 1;
      return respond(attempt);
    },
  });
  return { openai, bodies };
}

function runGenerateCompletions(params: {
  model: LanguageModel;
  retryModel?: LanguageModel;
  teamId?: string;
  schema?: unknown;
  prompt?: string;
  systemPrompt?: string;
  mode?: "object" | "no-object";
  zeroDataRetention?: boolean;
}) {
  return generateCompletions({
    logger: noopLogger,
    options: {
      schema: params.schema,
      prompt: params.prompt,
      systemPrompt: params.systemPrompt,
    },
    markdown: "Example $42",
    mode: params.mode,
    model: params.model,
    retryModel: params.retryModel ?? params.model,
    costTrackingOptions: { costTracking: new CostTracking(), metadata: {} },
    metadata: { teamId: params.teamId ?? "team-alpha" },
    zeroDataRetention: params.zeroDataRetention,
  });
}

describe("generateCompletions OpenAI prompt_cache_key", () => {
  it("emits a deterministic <=64-char key invariant to schema key order and isolated across teams and schemas", async () => {
    const { openai, bodies } = createCaptureOpenAI();
    const model = openai("gpt-4o-mini");

    await runGenerateCompletions({
      model,
      teamId: "team-secret-1",
      schema: {
        type: "object",
        properties: { title: { type: "string" }, price: { type: "number" } },
      },
    });
    await runGenerateCompletions({
      model,
      teamId: "team-secret-1",
      schema: {
        properties: { price: { type: "number" }, title: { type: "string" } },
        type: "object",
      },
    });
    await runGenerateCompletions({
      model,
      teamId: "team-secret-2",
      schema: {
        type: "object",
        properties: { title: { type: "string" }, price: { type: "number" } },
      },
    });
    await runGenerateCompletions({
      model,
      teamId: "team-secret-1",
      schema: { type: "object", properties: { title: { type: "string" } } },
    });

    const [k1, k2, k3, k4] = bodies.map(b => b.prompt_cache_key);
    expect(k1).toMatch(/^fc-extract:[0-9a-f]{48}$/);
    expect(k1!.length).toBeLessThanOrEqual(64);
    expect(k1).not.toContain("team-secret-1");
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(k1).not.toBe(k4);
  });

  it("emits prompt_cache_key and strict schema on OpenAI Chat Completions requests", async () => {
    const { openai, bodies } = createCaptureOpenAI(() =>
      chatJson(JSON.stringify({ name: "Widget" })),
    );

    await runGenerateCompletions({
      model: openai.chat("gpt-4o-mini"),
      schema: { type: "object", properties: { name: { type: "string" } } },
    });

    expect(bodies).toHaveLength(1);
    expect(bodies[0].prompt_cache_key).toMatch(/^fc-extract:[0-9a-f]{48}$/);
    expect(bodies[0].response_format).toMatchObject({
      type: "json_schema",
      json_schema: { strict: true },
    });
  });

  it("omits prompt_cache_key under explicit ZDR, AsyncLocalStorage ZDR, and blank teamId", async () => {
    const { openai, bodies } = createCaptureOpenAI();
    const model = openai("gpt-4o-mini");
    const schema = {
      type: "object",
      properties: { title: { type: "string" } },
    };

    await runGenerateCompletions({ model, schema, zeroDataRetention: true });
    await withZeroDataRetention(true, () =>
      runGenerateCompletions({ model, schema }),
    );
    await runGenerateCompletions({ model, schema, teamId: "   " });

    expect(bodies.map(b => b.prompt_cache_key)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("handles Zod schemas with key-order parity and omits prompt_cache_key when toJSONSchema throws", async () => {
    const { openai, bodies } = createCaptureOpenAI();
    const model = openai("gpt-4o-mini");

    await runGenerateCompletions({
      model,
      schema: z.object({
        title: z.string().transform(v => v.trim()),
        price: z.number(),
      }),
    });
    await runGenerateCompletions({
      model,
      schema: z.object({
        price: z.number(),
        title: z.string().transform(v => v.trim()),
      }),
    });

    const throwingOnce = z.object({ title: z.string(), price: z.number() });
    const origProcess = throwingOnce._zod.processJSONSchema;
    let calls = 0;
    throwingOnce._zod.processJSONSchema = (ctx, json, params) => {
      calls += 1;
      if (calls === 1) {
        throw new Error("unconvertible schema");
      }
      return origProcess?.(ctx, json, params);
    };
    await runGenerateCompletions({ model, schema: throwingOnce });

    expect(bodies).toHaveLength(3);
    expect(bodies[0].prompt_cache_key).toMatch(/^fc-extract:[0-9a-f]{48}$/);
    expect(bodies[0].prompt_cache_key).toBe(bodies[1].prompt_cache_key);
    expect(bodies[2].prompt_cache_key).toBeUndefined();
  });

  it("emits the same prompt_cache_key in no-object mode on both primary and quota-retry requests", async () => {
    const { openai, bodies } = createCaptureOpenAI(attempt =>
      attempt === 1
        ? jsonResponse(
            {
              error: {
                message: "You exceeded your current quota",
                type: "insufficient_quota",
              },
            },
            400,
          )
        : responsesJson("Plain text answer"),
    );

    const result = await runGenerateCompletions({
      model: openai("gpt-4o-mini"),
      retryModel: openai("gpt-4.1-mini"),
      prompt: "Summarize this",
      systemPrompt: "Be brief.",
      mode: "no-object",
    });

    expect(result.extract).toBe("Plain text answer");
    expect(bodies).toHaveLength(2);
    expect(bodies[0].prompt_cache_key).toMatch(/^fc-extract:[0-9a-f]{48}$/);
    expect(bodies[1].prompt_cache_key).toBe(bodies[0].prompt_cache_key);
  });

  it("omits generated prompt_cache_key when OPENAI_BASE_URL targets a non-OpenAI gateway", async () => {
    const { openai, bodies } = createCaptureOpenAI();
    const model = openai("gpt-4o-mini");
    const schema = {
      type: "object",
      properties: { title: { type: "string" } },
    };
    const prevBaseUrl = config.OPENAI_BASE_URL;

    try {
      config.OPENAI_BASE_URL = "http://localhost:11434/v1";
      await runGenerateCompletions({ model, schema });
      config.OPENAI_BASE_URL = "https://api.openai.com/v1";
      await runGenerateCompletions({ model, schema });
    } finally {
      config.OPENAI_BASE_URL = prevBaseUrl;
    }

    expect(bodies).toHaveLength(2);
    expect(bodies[0].prompt_cache_key).toBeUndefined();
    expect(bodies[1].prompt_cache_key).toMatch(/^fc-extract:[0-9a-f]{48}$/);
  });
});
