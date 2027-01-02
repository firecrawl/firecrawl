import type { Logger } from "winston";
import { z } from "zod";
import type { GenerateCompletionsOptions } from "../transformers/llmExtract";
import {
  generateCompletions,
  generateSchemaFromPrompt,
} from "../transformers/llmExtract";
import { CostLimitExceededError } from "../../../lib/cost-tracking";
import { shouldPropagateFromExtraction } from "../../../lib/error";
import { AbortManagerThrownError } from "./abortManager";
import { jsonRecordSchema, jsonValueSchema } from "../../../lib/json-types";
import type {
  JsonObject,
  JsonValue,
  StrictJsonValue,
} from "../../../lib/json-types";
import { JsonExtractionContentTooLargeError } from "../error";
import { toRootSchema, typeIncludes } from "../../../lib/openai-strict-schema";
import { safeParseLogged } from "../../../lib/zod-log";

// ~2MB of markdown, well past typical page sizes -- caps worst-case JSON extraction cost/latency.
export const MAX_JSON_EXTRACTION_MARKDOWN_CHARS = 2_000_000;

const MAX_RESOLVE_REFS_NODES = 10_000;

const jsonOrRecordSchema = z.union([jsonValueSchema, jsonRecordSchema]);
const wrappedItemsSchema = z.object({ items: jsonValueSchema });

function isJsonArray(
  value: JsonValue | undefined,
): value is ReadonlyArray<JsonValue | undefined> {
  return Array.isArray(value);
}

function isJsonObjectRecord(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toStrictJsonValue(value: unknown): StrictJsonValue | undefined {
  const direct = jsonValueSchema.safeParse(value);
  if (direct.success) {
    return direct.data;
  }
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) {
      return undefined;
    }
    const roundTripped: unknown = JSON.parse(serialized);
    const parsed = jsonValueSchema.safeParse(roundTripped);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Resolve a local URI-fragment JSON Pointer under the root $defs only. */
function resolveDefinitionPointer(
  reference: string,
  defs: JsonObject,
): { pointer: string; target: JsonObject } | undefined {
  if (!reference.startsWith("#")) {
    return undefined;
  }

  let pointer: string;
  try {
    pointer = decodeURIComponent(reference.slice(1));
  } catch {
    return undefined;
  }
  const segments = pointer.split("/");
  if (segments[0] !== "" || segments[1] !== "$defs" || segments.length < 3) {
    return undefined;
  }

  let target: JsonValue | undefined = defs;
  for (const segment of segments.slice(2)) {
    if (/~(?:[^01]|$)/.test(segment)) {
      return undefined;
    }
    // JSON Pointer decodes ~1 before ~0; ~01 means a literal ~1.
    const key = segment.replaceAll("~1", "/").replaceAll("~0", "~");
    if (isJsonArray(target)) {
      if (!/^(?:0|[1-9]\d*)$/.test(key)) {
        return undefined;
      }
      const index = Number(key);
      if (!Number.isSafeInteger(index) || !Object.hasOwn(target, index)) {
        return undefined;
      }
      target = target[index];
    } else if (isJsonObjectRecord(target) && Object.hasOwn(target, key)) {
      target = target[key];
    } else {
      return undefined;
    }
  }
  return isJsonObjectRecord(target) ? { pointer, target } : undefined;
}

// Resolve all $defs references in the schema
const resolveRefs = (
  obj: JsonValue | undefined,
  defs: JsonObject,
  logger: Logger,
  visited = new WeakSet<object>(),
  resolvingDefs = new Set<string>(),
  budget = { remaining: MAX_RESOLVE_REFS_NODES },
  depth = 0,
): JsonValue | undefined => {
  if (!obj || typeof obj !== "object" || depth > 10 || budget.remaining <= 0) {
    return obj;
  }

  if (visited.has(obj)) {
    logger.warn(
      "resolveRefs: Detected circular reference, aborting to prevent infinite recursion",
    );
    return obj;
  }
  budget.remaining--;
  visited.add(obj);

  try {
    if (isJsonArray(obj)) {
      return obj.map(item =>
        resolveRefs(
          item,
          defs,
          logger,
          visited,
          resolvingDefs,
          budget,
          depth + 1,
        ),
      );
    }

    if (typeof obj.$ref === "string") {
      // A $ref can carry sibling constraints or annotations. Inlining only its
      // target would silently discard those; leave the original graph intact.
      if (Object.keys(obj).length !== 1) {
        return obj;
      }
      const resolved = resolveDefinitionPointer(obj.$ref, defs);
      if (!resolved) {
        return obj;
      }
      if (resolvingDefs.has(resolved.pointer)) {
        logger.warn(
          "resolveRefs: Detected circular reference, aborting to prevent infinite recursion",
        );
        return obj;
      }
      resolvingDefs.add(resolved.pointer);
      try {
        return resolveRefs(
          resolved.target,
          defs,
          logger,
          visited,
          resolvingDefs,
          budget,
          depth + 1,
        );
      } finally {
        resolvingDefs.delete(resolved.pointer);
      }
    }

    const resolved: JsonObject = {};
    for (const [key, value] of Object.entries(obj)) {
      if (key === "$defs") {
        continue;
      }
      resolved[key] = resolveRefs(
        value,
        defs,
        logger,
        visited,
        resolvingDefs,
        budget,
        depth + 1,
      );
    }
    return resolved;
  } finally {
    visited.delete(obj);
  }
};

// generateCompletions nests a root array schema under an "items" property
// (structured outputs need an object at the root); hand back the array itself.
function unwrapRootArray(
  schema: JsonObject | undefined,
  extract: StrictJsonValue | undefined,
): StrictJsonValue | undefined {
  if (typeIncludes(toRootSchema(schema)?.type, "array")) {
    const parsedExtract = wrappedItemsSchema.safeParse(extract);
    if (parsedExtract.success) {
      return parsedExtract.data.items;
    }
  }
  return extract;
}

export async function extractData({
  extractOptions,
  extractId,
  scrapeId,
  metadata,
}: {
  extractOptions: GenerateCompletionsOptions;
  extractId?: string;
  scrapeId?: string;
  metadata: { teamId: string; functionId?: string };
}): Promise<{
  extractedDataArray: Array<StrictJsonValue | undefined>;
  warning: string | undefined;
}> {
  const parsedInitialSchema = jsonOrRecordSchema.safeParse(
    extractOptions.options.schema,
  );
  let schema: JsonValue | undefined = parsedInitialSchema.success
    ? parsedInitialSchema.data
    : undefined;
  const logger = extractOptions.logger;

  if (
    extractOptions.markdown &&
    extractOptions.markdown.length > MAX_JSON_EXTRACTION_MARKDOWN_CHARS
  ) {
    throw new JsonExtractionContentTooLargeError();
  }

  // TODO: remove the "required" fields here!! it breaks o3-mini

  if (!schema && extractOptions.options.prompt) {
    const genRes = await generateSchemaFromPrompt(
      extractOptions.options.prompt,
      logger,
      extractOptions.costTrackingOptions.costTracking,
      {
        ...metadata,
        extractId,
        scrapeId,
        functionId: metadata.functionId
          ? metadata.functionId + "/extractData"
          : "extractData",
      },
      extractOptions.zeroDataRetention,
      extractOptions.teamFlags,
      extractOptions.ctx,
      extractOptions.abortSignal,
    );
    const parsedGeneratedSchema = safeParseLogged(
      jsonOrRecordSchema,
      genRes.extract,
      "json-extract.generatedSchema",
    );
    schema = parsedGeneratedSchema.success
      ? parsedGeneratedSchema.data
      : undefined;
  }

  const parsedSchema = jsonRecordSchema.safeParse(schema);
  if (parsedSchema.success) {
    const schemaObj = parsedSchema.data;
    const parsedDefs = jsonRecordSchema.safeParse(schemaObj.$defs);
    const defs: JsonObject = parsedDefs.success ? parsedDefs.data : {};
    const schemaString = JSON.stringify(schemaObj);
    const hasAnyRefs =
      Boolean(schemaObj.$defs) ||
      schemaString.includes('"$ref"') ||
      schemaString.includes("#/$defs/");

    if (hasAnyRefs) {
      logger.info(
        "Detected schema with references, attempting to resolve refs",
        {
          hasDefsProperty: Boolean(schemaObj.$defs),
          hasRefInString: schemaString.includes('"$ref"'),
          hasRefPathInString: schemaString.includes("#/$defs/"),
        },
      );

      try {
        const resolvedSchema = resolveRefs(schemaObj, defs, logger);

        const resolvedString = JSON.stringify(resolvedSchema);
        const hasRemainingRefs =
          resolvedString.includes('"$ref"') ||
          resolvedString.includes("#/$defs/");

        if (!hasRemainingRefs) {
          const parsedResolved = jsonRecordSchema.safeParse(resolvedSchema);
          if (parsedResolved.success) {
            const cleanedSchema: JsonObject = { ...parsedResolved.data };
            delete cleanedSchema.$defs;
            schema = cleanedSchema;
          } else {
            schema = resolvedSchema;
          }
          logger.info("Successfully resolved schema refs", {
            schema,
          });
        } else {
          logger.info(
            "Reference resolution was skipped or incomplete (remaining $ref detected), preserving original schema",
          );
        }
      } catch (error: unknown) {
        logger.warn(
          "Failed to resolve schema refs, preserving original schema",
          { error },
        );
      }
    } else {
      logger.info("No recursive references detected, resolving refs", {
        schema: schemaObj,
      });
      const resolvedSchema = resolveRefs(schemaObj, defs, logger);
      const parsedResolved = jsonRecordSchema.safeParse(resolvedSchema);
      if (parsedResolved.success) {
        const cleanedSchema: JsonObject = { ...parsedResolved.data };
        delete cleanedSchema.$defs;
        schema = cleanedSchema;
      } else {
        schema = resolvedSchema;
      }
      logger.info("Resolved schema refs", {
        schema,
      });
    }
  }

  const extractOptionsNewSchema: GenerateCompletionsOptions = {
    ...extractOptions,
    options: { ...extractOptions.options, schema },
  };
  logger.info("Generated schema from prompt", {
    schemaToUse: schema,
  });

  let extract: StrictJsonValue | undefined;
  let warning: string | undefined;

  try {
    const completion = await generateCompletions({
      ...extractOptionsNewSchema,
      costTrackingOptions: {
        costTracking: extractOptions.costTrackingOptions.costTracking,
        metadata: {
          module: "scrapeURL",
          method: "extractData",
        },
      },
    });
    extract = toStrictJsonValue(completion.extract);
    warning = completion.warning;
  } catch (error: unknown) {
    if (
      error instanceof CostLimitExceededError ||
      error instanceof AbortManagerThrownError ||
      shouldPropagateFromExtraction(error)
    ) {
      throw error;
    }
    if (extractOptions.abortSignal?.aborted) {
      throw extractOptions.abortSignal.reason ?? error;
    }

    logger.error("failed during jsonExtract.ts:generateCompletions", {
      error,
    });
    // Surface the failure to the caller: swallowing it here made a failed
    // extraction indistinguishable from a successful-but-empty one, so the
    // scrape returned 200 with the json field silently absent (and billed).
    // `warning` is provably undefined here (only assigned on the success
    // path of the try above), so assign directly; the caller merges any
    // pre-existing document warnings.
    const reason = error instanceof Error ? error.message : String(error);
    warning = `JSON extraction failed: ${reason.slice(0, 300)}`;
  }

  const finalSchemaObj = jsonRecordSchema.safeParse(schema);
  return {
    extractedDataArray: [
      unwrapRootArray(
        finalSchemaObj.success ? finalSchemaObj.data : undefined,
        extract,
      ),
    ],
    warning,
  };
}
