import { vi } from "vitest";
import { createLogger } from "winston";
import { config } from "../../../config";
import { CostTracking } from "../../../lib/cost-tracking";
import { coreLlmProviders } from "../../../lib/generic-ai";
import { createService, replaceService } from "../../../service/service";
import { generateCompletions } from "./llmExtract";
import type { GenerateCompletionsOptions } from "./llmExtract";

const schema = {
  type: "object",
  properties: { answer: { type: "string" } },
  required: ["answer"],
  additionalProperties: false,
};
const logger = createLogger({ silent: true });
const fetchMock = vi.fn<typeof fetch>();
const originalConfig = {
  OPENAI_API_KEY: config.OPENAI_API_KEY,
  OPENAI_BASE_URL: config.OPENAI_BASE_URL,
  MODEL_NAME: config.MODEL_NAME,
};

function respondWith(model: string, text = '{"answer":"ok"}') {
  return Response.json({
    id: "resp_test",
    object: "response",
    created_at: 1_700_000_000,
    model,
    status: "completed",
    output: [
      {
        type: "message",
        id: "msg_test",
        role: "assistant",
        content: [{ type: "output_text", text, annotations: [] }],
      },
    ],
    usage: {
      input_tokens: 1000,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: 100,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 1100,
    },
  });
}

function rateLimit() {
  return Response.json(
    { error: { message: "rate limit exceeded", type: "rate_limit_error" } },
    { status: 429, headers: { "retry-after-ms": "1" } },
  );
}

function extract(
  extractSchema?: GenerateCompletionsOptions["options"]["schema"],
) {
  return generateCompletions({
    logger,
    markdown: "The answer is ok.",
    options: { schema: extractSchema },
    costTrackingOptions: { costTracking: new CostTracking(), metadata: {} },
    metadata: { teamId: "test-team" },
  });
}

function requests(): Array<unknown> {
  return fetchMock.mock.calls.map(([url, init]) => {
    expect(String(url)).toBe("https://openai.test/v1/responses");
    expect(init?.method).toBe("POST");
    if (typeof init?.body !== "string") {
      throw new Error("Expected a JSON request body");
    }
    const body: unknown = JSON.parse(init.body);
    return body;
  });
}

beforeAll(() => {
  Object.assign(config, {
    OPENAI_API_KEY: "test-key",
    OPENAI_BASE_URL: "https://openai.test/v1",
    MODEL_NAME: undefined,
  });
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

beforeEach(() => {
  config.MODEL_NAME = undefined;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  Object.assign(config, originalConfig);
  replaceService(undefined);
});

it.each([
  { name: "schema-free JSON", extractSchema: undefined, type: "json_object" },
  {
    name: "strict structured output",
    extractSchema: schema,
    type: "json_schema",
  },
])("sends $name through the OpenAI SDK", async ({ extractSchema, type }) => {
  fetchMock.mockImplementationOnce(async () => respondWith("gpt-6-luna"));

  const result = await extract(extractSchema);

  expect(result.extract).toEqual({ answer: "ok" });
  expect(result.totalUsage).toEqual({
    promptTokens: 1000,
    completionTokens: 100,
    totalTokens: 1100,
  });
  const format =
    type === "json_schema" ? { type, schema, strict: true } : { type };
  expect(requests()).toEqual([
    expect.objectContaining({
      model: "gpt-6-luna",
      text: { format: expect.objectContaining(format) },
    }),
  ]);
});

it.each([
  { override: undefined, primary: "gpt-6-luna", fallback: "gpt-6.1-terra" },
  { override: "gpt-4.1", primary: "gpt-4.1", fallback: "gpt-4.1" },
])(
  "retries exhausted rate limits with $fallback",
  async ({ override, primary, fallback }) => {
    config.MODEL_NAME = override;
    fetchMock
      .mockImplementationOnce(async () => rateLimit())
      .mockImplementationOnce(async () => rateLimit())
      .mockImplementationOnce(async () => rateLimit())
      .mockImplementationOnce(async () => respondWith(fallback));

    const result = await extract(schema);

    expect(result.extract).toEqual({ answer: "ok" });
    expect(result.model).toBe(fallback);
    expect(requests()).toMatchObject([
      { model: primary },
      { model: primary },
      { model: primary },
      { model: fallback },
    ]);
  },
);

it("preserves recursive references in the strict request schema", async () => {
  const recursiveSchema = {
    ...schema,
    properties: {
      ...schema.properties,
      children: { type: "array", items: { $ref: "#" } },
    },
    required: ["answer", "children"],
  };
  fetchMock.mockResolvedValueOnce(
    respondWith("gpt-6-luna", '{"answer":"ok","children":[]}'),
  );

  const result = await extract(recursiveSchema);

  expect(result.extract).toEqual({ answer: "ok", children: [] });
  expect(requests()).toEqual([
    expect.objectContaining({
      model: "gpt-6-luna",
      text: {
        format: expect.objectContaining({
          type: "json_schema",
          schema: recursiveSchema,
          strict: true,
        }),
      },
    }),
  ]);
});

it("surfaces a rejected schema without switching models", async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json(
      {
        error: {
          message: "invalid response schema",
          type: "invalid_request_error",
        },
      },
      { status: 400 },
    ),
  );

  await expect(extract(schema)).rejects.toThrow("invalid response schema");

  expect(requests()).toEqual([
    expect.objectContaining({ model: "gpt-6-luna" }),
  ]);
});
