import { z } from "zod";
import type { TeamFlags } from "../../../controllers/v2/types";
import type { RequestContext } from "../../../service/request-context";
import { jsonRecordSchema } from "../../../lib/json-types";
import type {
  JsonObject,
  JsonValue,
  StrictJsonValue,
} from "../../../lib/json-types";

export type JsonOptionalAbstentionMode = "off" | "shadow" | "enforce";

export const DEFAULT_JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO = 0.01;

export const OPTIONAL_SCALAR_ABSTENTION_INSTRUCTION =
  "For nullable optional fields, if the requested fact is not stated in the source content or the page is an access-denied or error page, return null rather than guessing 0, an empty string, or a value from a different item. Preserve genuine 0, false, and explicitly stated values.";

const ELIGIBLE_SCALAR_TYPES = new Set([
  "string",
  "number",
  "integer",
  "boolean",
]);

export interface PreparedOptionalScalarSchema {
  wireSchema: JsonObject;
  eligibleFields: ReadonlyArray<string>;
}

export interface OptionalScalarShadowTelemetry {
  canonicalLog: "json_optional_abstention_shadow";
  mode: "shadow";
  eligibleOptionalScalars: number;
  baselineFilled: number;
  candidateOmittedNulls: number;
  baselineZerosBecameNull: number;
  candidateError: boolean;
  shadowMs: number;
}

export interface OptionalScalarShadowEligibilityInput {
  options?: unknown;
  internalOptions: {
    zeroDataRetention?: boolean;
    safeMode?: unknown;
    teamFlags?: TeamFlags | null;
    orgId: string | null;
  };
  ctx?: RequestContext;
  isZeroDataRetentionActive: boolean;
}

const runtimeRetentionSchema = z.object({
  lockdown: z.boolean().optional(),
  scrape: z.string().optional(),
  search: z.string().optional(),
  alexandria: z.string().optional(),
});

const runtimeDataPolicySchema = z.object({
  region: z.string().optional(),
  allowedVendors: z.unknown().optional(),
  allowedSubprocessors: z.unknown().optional(),
  dpaRestricted: z.boolean().optional(),
  trainingRestricted: z.boolean().optional(),
  processingRestricted: z.boolean().optional(),
  reservedCapacity: z.boolean().optional(),
  safeMode: z.boolean().optional(),
  dataRetentionDays: z.unknown().optional(),
  retention: runtimeRetentionSchema.nullable().optional(),
});

const runtimeTeamFlagsSchema = z.object({
  forceZDR: z.boolean().optional(),
  allowZDR: z.boolean().optional(),
  scrapeZDR: z.string().optional(),
  searchZDR: z.string().optional(),
  alexandriaZDR: z.string().optional(),
  dpaRestricted: z.boolean().optional(),
  trainingRestricted: z.boolean().optional(),
  processingRestricted: z.boolean().optional(),
  usOnly: z.boolean().optional(),
  reservedCapacity: z.boolean().optional(),
  safeMode: z.boolean().optional(),
  safeModeConfig: z
    .object({
      lockdown: z.boolean().optional(),
    })
    .nullable()
    .optional(),
  signedContract: z.boolean().optional(),
  enterprisePilot: z.unknown().optional(),
  organizationDataSourceAccess: z.unknown().optional(),
  dataRetentionDays: z.unknown().optional(),
  allowedSubprocessors: z.unknown().optional(),
});

const runtimeOptionsSchema = z.object({
  lockdown: z.boolean().optional(),
  safeMode: z.unknown().optional(),
});

const runtimePlanClassContainerSchema = z.object({
  plan_class: z.unknown().optional(),
});

// Reads runtime fields added by declaration-merged RequestContext extensions (see service/request-context.ts).
const runtimeCtxSchema = z.object({
  zeroDataRetention: z.boolean().optional(),
  lockdown: z.boolean().optional(),
  usOnly: z.boolean().optional(),
  dataPolicy: z.unknown().optional(),
  flags: z.unknown().optional(),
  plan_class: z.unknown().optional(),
  policy: z
    .object({
      safeMode: z.unknown().optional(),
      flags: z.unknown().optional(),
      planClass: z.unknown().optional(),
    })
    .nullable()
    .optional(),
});

function hasNonNullValue(value: unknown): boolean {
  return value !== undefined && value !== null;
}

function isDisallowedPlanClass(value: unknown): boolean {
  return hasNonNullValue(value) && value !== "free" && value !== "self_serve";
}

function hasDataSourceAccessTerms(value: unknown): boolean {
  if (value === undefined || value === null) {
    return false;
  }
  if (typeof value === "object" && !Array.isArray(value)) {
    return Object.keys(value).length > 0;
  }
  return true;
}

function isRestrictedDataPolicy(dataPolicy: unknown): boolean {
  if (!hasNonNullValue(dataPolicy)) {
    return false;
  }
  const parsed = runtimeDataPolicySchema.safeParse(dataPolicy);
  if (!parsed.success) {
    return true;
  }
  const policy = parsed.data;
  if (
    policy.dpaRestricted === true ||
    policy.trainingRestricted === true ||
    policy.processingRestricted === true ||
    policy.reservedCapacity === true ||
    policy.safeMode === true ||
    hasNonNullValue(policy.dataRetentionDays) ||
    hasNonNullValue(policy.allowedVendors) ||
    hasNonNullValue(policy.allowedSubprocessors) ||
    (policy.region !== undefined && policy.region !== "any")
  ) {
    return true;
  }
  const retention = policy.retention;
  if (retention !== undefined && retention !== null) {
    if (
      retention.lockdown === true ||
      (retention.scrape !== undefined && retention.scrape !== "disabled") ||
      (retention.search !== undefined && retention.search !== "disabled") ||
      (retention.alexandria !== undefined &&
        retention.alexandria !== "disabled")
    ) {
      return true;
    }
  }
  return false;
}

function isRestrictedTeamFlags(flags: unknown): boolean {
  if (!hasNonNullValue(flags)) {
    return false;
  }
  const parsed = runtimeTeamFlagsSchema.safeParse(flags);
  if (!parsed.success) {
    return true;
  }
  const f = parsed.data;
  return (
    f.forceZDR === true ||
    f.allowZDR === true ||
    (f.scrapeZDR !== undefined && f.scrapeZDR !== "disabled") ||
    (f.searchZDR !== undefined && f.searchZDR !== "disabled") ||
    (f.alexandriaZDR !== undefined && f.alexandriaZDR !== "disabled") ||
    f.dpaRestricted === true ||
    f.trainingRestricted === true ||
    f.processingRestricted === true ||
    f.usOnly === true ||
    f.reservedCapacity === true ||
    f.safeMode === true ||
    f.safeModeConfig?.lockdown === true ||
    f.signedContract === true ||
    hasNonNullValue(f.enterprisePilot) ||
    hasDataSourceAccessTerms(f.organizationDataSourceAccess) ||
    hasNonNullValue(f.dataRetentionDays) ||
    hasNonNullValue(f.allowedSubprocessors)
  );
}

/**
 * Fail-closed eligibility gate for detached optional-scalar shadow calls.
 * Blocks ZDR, Safe Mode/lockdown, restricted data policies, negotiated terms,
 * and unresolved org/DB-authenticated requests where team flags were omitted.
 */
export function isOptionalScalarAbstentionShadowEligible(
  input: OptionalScalarShadowEligibilityInput,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const { options, internalOptions, ctx, isZeroDataRetentionActive } = input;
  if (
    isZeroDataRetentionActive ||
    internalOptions.zeroDataRetention === true ||
    ctx?.zeroDataRetention === true ||
    ctx?.lockdown === true ||
    ctx?.usOnly === true ||
    (internalOptions.safeMode !== undefined &&
      internalOptions.safeMode !== null &&
      internalOptions.safeMode !== false)
  ) {
    return false;
  }

  if (hasNonNullValue(options)) {
    const parsedOptions = runtimeOptionsSchema.safeParse(options);
    if (!parsedOptions.success) {
      return false;
    }
    if (
      parsedOptions.data.lockdown === true ||
      (parsedOptions.data.safeMode !== undefined &&
        parsedOptions.data.safeMode !== null &&
        parsedOptions.data.safeMode !== false)
    ) {
      return false;
    }
  }

  const parsedInternalPlanClass =
    runtimePlanClassContainerSchema.safeParse(internalOptions);
  if (
    parsedInternalPlanClass.success &&
    isDisallowedPlanClass(parsedInternalPlanClass.data.plan_class)
  ) {
    return false;
  }

  let runtimeCtxFlags: unknown = undefined;
  let runtimePolicyFlags: unknown = undefined;
  if (hasNonNullValue(ctx)) {
    const parsedCtx = runtimeCtxSchema.safeParse(ctx);
    if (!parsedCtx.success) {
      return false;
    }
    const parsed = parsedCtx.data;
    if (
      parsed.zeroDataRetention === true ||
      parsed.lockdown === true ||
      parsed.usOnly === true ||
      isDisallowedPlanClass(parsed.plan_class) ||
      isRestrictedDataPolicy(parsed.dataPolicy)
    ) {
      return false;
    }
    if (parsed.policy !== undefined && parsed.policy !== null) {
      if (
        hasNonNullValue(parsed.policy.safeMode) ||
        isDisallowedPlanClass(parsed.policy.planClass)
      ) {
        return false;
      }
      runtimePolicyFlags = parsed.policy.flags;
    }
    runtimeCtxFlags = parsed.flags;
  }

  const flagSources = [
    internalOptions.teamFlags,
    runtimeCtxFlags,
    runtimePolicyFlags,
  ];
  if (
    flagSources.every(source => source === undefined) &&
    (internalOptions.orgId !== null || env.USE_DB_AUTHENTICATION === "true")
  ) {
    return false;
  }

  for (const flags of flagSources) {
    if (isRestrictedTeamFlags(flags)) {
      return false;
    }
  }

  return true;
}

export function getJsonOptionalAbstentionMode(
  env: Record<string, string | undefined> = process.env,
): JsonOptionalAbstentionMode {
  const raw = env.JSON_OPTIONAL_ABSTENTION_MODE?.trim().toLowerCase();
  if (raw === "off" || raw === "shadow" || raw === "enforce") {
    return raw;
  }
  return "off";
}

export function getJsonOptionalAbstentionShadowSampleRatio(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO?.trim();
  if (!raw) {
    return DEFAULT_JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO;
  }
  if (parsed <= 0) {
    return 0;
  }
  if (parsed >= 1) {
    return 1;
  }
  return parsed;
}

function isJsonArray(
  value: JsonValue | undefined,
): value is ReadonlyArray<JsonValue | undefined> {
  return Array.isArray(value);
}

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type StrictJsonObject = Record<string, StrictJsonValue>;

function isStrictJsonObject(
  value: StrictJsonValue | undefined,
): value is StrictJsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isExplicitTypelessRootObject(node: JsonObject): boolean {
  const properties = node.properties;
  if (!isJsonObject(properties)) {
    return false;
  }
  if (typeof properties.type === "string") {
    return false;
  }
  return Object.entries(node).every(([key, value]) => {
    switch (key) {
      case "$schema":
      case "$id":
      case "$comment":
      case "title":
      case "description":
        return typeof value === "string";
      case "required":
        return Array.isArray(value);
      case "additionalProperties":
        return typeof value === "boolean";
      case "properties":
        return isJsonObject(value);
      default:
        return false;
    }
  });
}

function hasSchemaReferences(
  node: JsonValue | undefined,
  seen: WeakSet<object> = new WeakSet(),
): boolean {
  if (!isJsonObject(node)) {
    return false;
  }
  if (seen.has(node)) {
    return false;
  }
  seen.add(node);

  if (
    node.$ref !== undefined ||
    node.$defs !== undefined ||
    node.definitions !== undefined
  ) {
    return true;
  }

  if (isJsonObject(node.properties)) {
    for (const propSchema of Object.values(node.properties)) {
      if (hasSchemaReferences(propSchema, seen)) {
        return true;
      }
    }
  }

  if (isJsonArray(node.items)) {
    for (const item of node.items) {
      if (hasSchemaReferences(item, seen)) {
        return true;
      }
    }
  } else if (hasSchemaReferences(node.items, seen)) {
    return true;
  }

  for (const key of ["anyOf", "oneOf", "allOf"] as const) {
    const branches = node[key];
    if (isJsonArray(branches)) {
      for (const branch of branches) {
        if (hasSchemaReferences(branch, seen)) {
          return true;
        }
      }
    }
  }

  if (
    hasSchemaReferences(node.not, seen) ||
    hasSchemaReferences(node.additionalProperties, seen)
  ) {
    return true;
  }

  return false;
}

function getEligibleWireScalarType(
  propSchema: JsonValue | undefined,
): Array<string> | null {
  if (!isJsonObject(propSchema)) {
    return null;
  }

  if (
    propSchema.$ref !== undefined ||
    propSchema.enum !== undefined ||
    propSchema.const !== undefined ||
    propSchema.anyOf !== undefined ||
    propSchema.oneOf !== undefined ||
    propSchema.allOf !== undefined ||
    propSchema.not !== undefined ||
    propSchema.properties !== undefined ||
    propSchema.items !== undefined ||
    propSchema.nullable === true
  ) {
    return null;
  }

  const rawType = propSchema.type;
  if (typeof rawType === "string") {
    const lower = rawType.toLowerCase();
    return ELIGIBLE_SCALAR_TYPES.has(lower) ? [lower, "null"] : null;
  }

  if (Array.isArray(rawType) && rawType.length > 0) {
    const normalizedTypes: Array<string> = [];
    for (const entry of rawType) {
      if (typeof entry !== "string") {
        return null;
      }
      const lower = entry.toLowerCase();
      if (!ELIGIBLE_SCALAR_TYPES.has(lower)) {
        return null;
      }
      if (!normalizedTypes.includes(lower)) {
        normalizedTypes.push(lower);
      }
    }
    return [...normalizedTypes, "null"];
  }

  return null;
}

/**
 * Identifies explicit top-level optional non-nullable scalar fields before
 * strict structured-output normalization forces every property into required,
 * and returns a cloned wire schema that allows null for only those fields.
 */
export function prepareOptionalScalarAbstentionSchema(
  schema: unknown,
): PreparedOptionalScalarSchema | null {
  if (schema === undefined || schema === null || schema instanceof z.ZodType) {
    return null;
  }

  const parsed = jsonRecordSchema.safeParse(schema);
  if (!parsed.success) {
    return null;
  }
  const root = parsed.data;

  if (
    root.anyOf !== undefined ||
    root.oneOf !== undefined ||
    root.allOf !== undefined ||
    root.not !== undefined ||
    hasSchemaReferences(root)
  ) {
    return null;
  }

  const isExplicitObject =
    typeof root.type === "string"
      ? root.type.toLowerCase() === "object" && isJsonObject(root.properties)
      : root.type === undefined && isExplicitTypelessRootObject(root);

  if (!isExplicitObject || !isJsonObject(root.properties)) {
    return null;
  }

  const requiredSet = new Set<string>(
    Array.isArray(root.required)
      ? root.required.filter(
          (entry): entry is string => typeof entry === "string",
        )
      : [],
  );

  const eligibleFields: Array<string> = [];
  const wirePropertyEntries: Array<[string, JsonValue | undefined]> = [];

  for (const [key, propValue] of Object.entries(root.properties)) {
    if (requiredSet.has(key)) {
      wirePropertyEntries.push([key, propValue]);
      continue;
    }

    const wireType = getEligibleWireScalarType(propValue);
    if (wireType !== null && isJsonObject(propValue)) {
      eligibleFields.push(key);
      wirePropertyEntries.push([
        key,
        {
          ...propValue,
          type: wireType,
        },
      ]);
    } else {
      wirePropertyEntries.push([key, propValue]);
    }
  }

  if (eligibleFields.length === 0) {
    return null;
  }

  return {
    wireSchema: {
      ...root,
      properties: Object.fromEntries(wirePropertyEntries),
    },
    eligibleFields,
  };
}

export function withAbstentionSystemPrompt(
  existingSystemPrompt: string | undefined,
): string {
  if (existingSystemPrompt && existingSystemPrompt.trim().length > 0) {
    return `${existingSystemPrompt}\n\n${OPTIONAL_SCALAR_ABSTENTION_INSTRUCTION}`;
  }
  return OPTIONAL_SCALAR_ABSTENTION_INSTRUCTION;
}

/**
 * Strips top-level null values only for fields that were synthetically made
 * nullable on the wire, preserving caller-declared nulls, 0, false, and
 * required fields untouched.
 */
export function stripSyntheticOptionalScalarNulls(
  data: StrictJsonValue | undefined,
  eligibleFields: ReadonlyArray<string>,
): StrictJsonValue | undefined {
  if (eligibleFields.length === 0 || !isStrictJsonObject(data)) {
    return data;
  }

  const eligibleSet = new Set(eligibleFields);
  const keptEntries: Array<[string, StrictJsonValue]> = [];
  for (const [key, value] of Object.entries(data)) {
    if (eligibleSet.has(key) && value === null) {
      continue;
    }
    keptEntries.push([key, value]);
  }
  return Object.fromEntries(keptEntries);
}

export function buildOptionalScalarShadowTelemetry(params: {
  eligibleFields: ReadonlyArray<string>;
  baseline: StrictJsonValue | undefined;
  candidate: StrictJsonValue | undefined;
  candidateError: boolean;
  shadowMs: number;
}): OptionalScalarShadowTelemetry {
  const baselineObj = isStrictJsonObject(params.baseline)
    ? params.baseline
    : null;
  const candidateObj =
    !params.candidateError && isStrictJsonObject(params.candidate)
      ? params.candidate
      : null;
  const effectiveCandidateError =
    params.candidateError || candidateObj === null;

  let baselineFilled = 0;
  let candidateOmittedNulls = 0;
  let baselineZerosBecameNull = 0;

  for (const key of params.eligibleFields) {
    const baselineHasKey =
      baselineObj !== null && Object.hasOwn(baselineObj, key);
    const baselineVal = baselineHasKey ? baselineObj[key] : undefined;
    if (baselineVal !== null && baselineVal !== undefined) {
      baselineFilled += 1;
    }

    if (
      candidateObj !== null &&
      Object.hasOwn(candidateObj, key) &&
      candidateObj[key] === null
    ) {
      candidateOmittedNulls += 1;
      if (baselineVal === 0) {
        baselineZerosBecameNull += 1;
      }
    }
  }

  return {
    canonicalLog: "json_optional_abstention_shadow",
    mode: "shadow",
    eligibleOptionalScalars: params.eligibleFields.length,
    baselineFilled,
    candidateOmittedNulls,
    baselineZerosBecameNull,
    candidateError: effectiveCandidateError,
    shadowMs: params.shadowMs,
  };
}
