// Keep the config import first: it removes an empty OPENAI_BASE_URL from the
// environment, and @ai-sdk/openai throws on one as soon as it is loaded.
import { config } from "../config";
import { createOpenAI } from "@ai-sdk/openai";
import { createOllama } from "ollama-ai-provider-v2";
import { wrapLanguageModel } from "ai";
import { withUsageTelemetry } from "./ai-usage-telemetry";
import {
  LlmNotConfiguredError,
  UsOnlyUnavailableError,
} from "../scraper/scrapeURL/error";
import { contextUsOnly } from "./request-context";
import { service } from "../service";
import { checkVendor } from "./vendors";
import type { VendorId } from "./vendors";
import type {
  LlmModel,
  LlmModelOptions,
  LlmProvider,
  LlmProviderName,
} from "../service";

function once<T>(create: () => T): () => T {
  let initialized = false;
  let value: T;
  return () => {
    if (!initialized) {
      value = create();
      initialized = true;
    }
    return value;
  };
}

const getOpenAIClient = once(() =>
  createOpenAI({
    apiKey: config.OPENAI_API_KEY,
    baseURL: config.OPENAI_BASE_URL,
  }),
);

const getOllamaClient = once(() =>
  createOllama({
    baseURL: config.OLLAMA_BASE_URL,
  }),
);

function usOnlyUnavailable(feature = "The model this request needs") {
  return new UsOnlyUnavailableError(
    `${feature} is not available for teams restricted to US-only processing.`,
  );
}

function withVendorCheck(
  model: LlmModel,
  vendor: VendorId,
  options: LlmModelOptions | undefined,
): LlmModel {
  const check = () =>
    checkVendor(options?.ctx, vendor, {
      teamId: options?.teamId,
      usOnly: options?.teamFlags?.usOnly,
    });
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      wrapGenerate: ({ doGenerate }) => {
        check();
        return doGenerate();
      },
      wrapStream: ({ doStream }) => {
        check();
        return doStream();
      },
    },
  });
}

/** Built-in LLM providers registered by `coreParts()`. */
export const coreLlmProviders: ReadonlyArray<LlmProvider> = Object.freeze([
  {
    name: "openai",
    enabled: () =>
      Boolean(config.OPENAI_API_KEY?.trim() || config.OPENAI_BASE_URL?.trim()),
    model(modelName, options) {
      if (contextUsOnly(options?.ctx, { flags: options?.teamFlags })) {
        throw usOnlyUnavailable(options?.feature);
      }
      const client = getOpenAIClient();
      const isSparkMaaS =
        config.OPENAI_BASE_URL?.replace(/\/$/, "") ===
          "https://maas-api.cn-huabei-1.xf-yun.com/v2" &&
        (modelName === "spark-x2.6" || modelName === "spark-x2.6-4b");
      return withVendorCheck(
        modelName.startsWith("o3-mini") || isSparkMaaS
          ? client.chat(modelName)
          : client(modelName),
        "openai",
        options,
      );
    },
  },
  {
    name: "ollama",
    enabled: () => Boolean(config.OLLAMA_BASE_URL?.trim()),
    model(modelName, options) {
      if (contextUsOnly(options?.ctx, { flags: options?.teamFlags })) {
        throw usOnlyUnavailable(options?.feature);
      }
      return withVendorCheck(getOllamaClient()(modelName), "ollama", options);
    },
  },
]);

type ModelOptions = LlmModelOptions & {
  ignoreModelOverride?: boolean;
};

export function getModel(
  name: string,
  provider?: LlmProviderName | (string & {}),
  options?: ModelOptions,
): LlmModel {
  const modelName = options?.ignoreModelOverride
    ? name
    : config.MODEL_NAME?.trim() || name;
  const providerName: string =
    provider ?? (config.OLLAMA_BASE_URL?.trim() ? "ollama" : "openai");
  const registered = service.llmProviders.get(providerName);
  if (!registered) {
    throw new LlmNotConfiguredError(
      `LLM provider "${providerName}" is not registered`,
    );
  }
  if (!registered.enabled()) {
    throw new LlmNotConfiguredError(
      `LLM provider "${providerName}" is not configured.`,
    );
  }
  return withUsageTelemetry(
    registered.model(modelName, {
      ctx: options?.ctx,
      teamFlags: options?.teamFlags,
      teamId: options?.teamId,
      feature: options?.feature,
    }),
  );
}
