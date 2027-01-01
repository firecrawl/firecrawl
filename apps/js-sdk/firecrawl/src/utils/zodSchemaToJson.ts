import * as zod from "zod";
import { zodToJsonSchema as zodToJsonSchemaLib } from "zod-to-json-schema";

/** A Zod 3 schema, matched structurally so callers on Zod 3 still type-check. */
export type ZodV3Schema = {
  _def: unknown;
  _output: unknown;
  safeParse(data: unknown): unknown;
};

/** Any Zod schema the SDK accepts and converts to JSON Schema. */
export type AnyZodSchema = zod.ZodTypeAny | ZodV3Schema;

/** Output type of a Zod 4 or Zod 3 schema. */
export type InferZodSchema<T> = T extends zod.ZodTypeAny
  ? zod.infer<T>
  : T extends { _output: infer O }
    ? O
    : unknown;

type SchemaConverter = (schema: unknown, params?: { target?: string }) => unknown;

export function isZodSchema(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const schema = value as Record<string, unknown>;

  const hasV3Markers =
    "_def" in schema &&
    (typeof schema.safeParse === "function" ||
      typeof schema.parse === "function");

  const hasV4Markers = "_zod" in schema && typeof schema._zod === "object";

  return hasV3Markers || hasV4Markers;
}

function isZodV4Schema(schema: unknown): boolean {
  if (!schema || typeof schema !== "object") return false;
  return "_zod" in schema && typeof (schema as Record<string, unknown>)._zod === "object";
}

function tryZodV4Conversion(schema: unknown): Record<string, unknown> | null {
  if (!isZodV4Schema(schema)) return null;

  try {
    const toJSONSchema = (zod as Record<string, unknown>).toJSONSchema;
    if (typeof toJSONSchema === "function") {
      return (toJSONSchema as SchemaConverter)(schema, { target: "draft-07" }) as Record<string, unknown>;
    }
  } catch {
    // V4 conversion not available
  }

  return null;
}

export function zodSchemaToJsonSchema(schema: unknown): Record<string, unknown> | unknown {
  if (!isZodSchema(schema)) {
    return schema;
  }

  const v4Result = tryZodV4Conversion(schema);
  if (v4Result) {
    return v4Result;
  }

  try {
    return zodToJsonSchemaLib(schema as Parameters<typeof zodToJsonSchemaLib>[0]) as Record<string, unknown>;
  } catch {
    return schema;
  }
}

export function looksLikeZodShape(obj: unknown): boolean {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  const values = Object.values(obj);
  if (values.length === 0) return false;
  return values.some(
    (v) =>
      v &&
      typeof v === "object" &&
      (v as Record<string, unknown>)._def &&
      typeof (v as Record<string, unknown>).safeParse === "function"
  );
}
