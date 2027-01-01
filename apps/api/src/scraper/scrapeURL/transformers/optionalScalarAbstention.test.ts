import { z } from "zod";
import { findStrictSchemaViolation } from "../../../lib/openai-strict-schema";
import {
  buildOptionalScalarShadowTelemetry,
  DEFAULT_JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO,
  getJsonOptionalAbstentionMode,
  getJsonOptionalAbstentionShadowSampleRatio,
  isOptionalScalarAbstentionShadowEligible,
  prepareOptionalScalarAbstentionSchema,
  stripSyntheticOptionalScalarNulls,
} from "./optionalScalarAbstention";

describe("getJsonOptionalAbstentionMode", () => {
  it("defaults to off and parses valid values case-insensitively", () => {
    expect(getJsonOptionalAbstentionMode({})).toBe("off");
    expect(
      getJsonOptionalAbstentionMode({
        JSON_OPTIONAL_ABSTENTION_MODE: "invalid",
      }),
    ).toBe("off");
    expect(
      getJsonOptionalAbstentionMode({
        JSON_OPTIONAL_ABSTENTION_MODE: "  SHADOW  ",
      }),
    ).toBe("shadow");
    expect(
      getJsonOptionalAbstentionMode({
        JSON_OPTIONAL_ABSTENTION_MODE: " Enforce ",
      }),
    ).toBe("enforce");
    expect(
      getJsonOptionalAbstentionMode({
        JSON_OPTIONAL_ABSTENTION_MODE: "off",
      }),
    ).toBe("off");
  });
});

describe("getJsonOptionalAbstentionShadowSampleRatio", () => {
  it("defaults to 0.01, clamps to [0, 1], and rejects non-finite values", () => {
    expect(getJsonOptionalAbstentionShadowSampleRatio({})).toBe(
      DEFAULT_JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO,
    );
    expect(
      getJsonOptionalAbstentionShadowSampleRatio({
        JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO: "",
      }),
    ).toBe(0.01);
    expect(
      getJsonOptionalAbstentionShadowSampleRatio({
        JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO: "not-a-number",
      }),
    ).toBe(0.01);
    expect(
      getJsonOptionalAbstentionShadowSampleRatio({
        JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO: "Infinity",
      }),
    ).toBe(0.01);
    expect(
      getJsonOptionalAbstentionShadowSampleRatio({
        JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO: "-0.5",
      }),
    ).toBe(0);
    expect(
      getJsonOptionalAbstentionShadowSampleRatio({
        JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO: "0",
      }),
    ).toBe(0);
    expect(
      getJsonOptionalAbstentionShadowSampleRatio({
        JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO: "0.25",
      }),
    ).toBe(0.25);
    expect(
      getJsonOptionalAbstentionShadowSampleRatio({
        JSON_OPTIONAL_ABSTENTION_SHADOW_SAMPLE_RATIO: "2",
      }),
    ).toBe(1);
  });
});

describe("prepareOptionalScalarAbstentionSchema", () => {
  it("records only top-level optional non-nullable scalar fields and widens them on the wire", () => {
    const input = {
      type: "object",
      properties: {
        name: { type: "string" },
        price: { type: "number", description: "Current offer price" },
        quantity: { type: "integer" },
        inStock: { type: "boolean" },
        subtitle: { type: "String" },
        mixedScalar: { type: ["string", "number"] },
        declaredNullable: { type: ["number", "null"] },
        anyOfNullable: { anyOf: [{ type: "string" }, { type: "null" }] },
        openApiNullable: { type: "string", nullable: true },
        status: { type: "string", enum: ["open", "closed"] },
        fixedTag: { type: "string", const: "v1" },
        tags: { type: "array", items: { type: "string" } },
        nested: {
          type: "object",
          properties: {
            optionalChild: { type: "number" },
          },
        },
      },
      required: ["name"],
    };

    const snapshot = structuredClone(input);
    const prepared = prepareOptionalScalarAbstentionSchema(input);

    expect(prepared).not.toBeNull();
    expect(prepared?.eligibleFields).toEqual([
      "price",
      "quantity",
      "subtitle",
      "mixedScalar",
    ]);
    expect(prepared?.wireSchema).toEqual({
      type: "object",
      properties: {
        name: { type: "string" },
        price: { type: ["number", "null"], description: "Current offer price" },
        quantity: { type: ["integer", "null"] },
        inStock: { type: "boolean" },
        subtitle: { type: ["string", "null"] },
        mixedScalar: { type: ["string", "number", "null"] },
        declaredNullable: { type: ["number", "null"] },
        anyOfNullable: { anyOf: [{ type: "string" }, { type: "null" }] },
        openApiNullable: { type: "string", nullable: true },
        status: { type: "string", enum: ["open", "closed"] },
        fixedTag: { type: "string", const: "v1" },
        tags: { type: "array", items: { type: "string" } },
        nested: {
          type: "object",
          properties: {
            optionalChild: { type: "number" },
          },
        },
      },
      required: ["name"],
    });
    // Caller schema must not be mutated.
    expect(input).toEqual(snapshot);
    // Keyword/type rules only; required-coverage is enforced by strict normalization.
    expect(findStrictSchemaViolation(prepared?.wireSchema)).toBeNull();
  });

  it("handles explicit object schemas without a required array and typeless root object schemas", () => {
    const noRequired = prepareOptionalScalarAbstentionSchema({
      type: "object",
      properties: {
        price: { type: "number" },
      },
    });
    expect(noRequired?.eligibleFields).toEqual(["price"]);

    const typelessRoot = prepareOptionalScalarAbstentionSchema({
      title: "Product",
      properties: {
        name: { type: "string" },
        price: { type: "number" },
      },
      required: ["name"],
    });
    expect(typelessRoot?.eligibleFields).toEqual(["price"]);
    expect(findStrictSchemaViolation(typelessRoot?.wireSchema)).toBeNull();
  });

  it("excludes recursive/$ref schemas, implicit maps, root arrays, Zod schemas, and 0-eligible schemas", () => {
    // $defs / $ref schema
    expect(
      prepareOptionalScalarAbstentionSchema({
        type: "object",
        properties: {
          price: { type: "number" },
          node: { $ref: "#/$defs/node" },
        },
        $defs: {
          node: { type: "object", properties: { label: { type: "string" } } },
        },
      }),
    ).toBeNull();

    // definitions keyword schema
    expect(
      prepareOptionalScalarAbstentionSchema({
        type: "object",
        properties: {
          price: { type: "number" },
        },
        definitions: {
          item: { type: "string" },
        },
      }),
    ).toBeNull();

    // Implicit bare property map
    expect(
      prepareOptionalScalarAbstentionSchema({
        name: { type: "string" },
        price: { type: "number" },
      }),
    ).toBeNull();

    // Bare map with a field literally named "properties"
    expect(
      prepareOptionalScalarAbstentionSchema({
        title: { type: "string" },
        properties: { type: "array", items: { type: "string" } },
      }),
    ).toBeNull();

    // Root array schema
    expect(
      prepareOptionalScalarAbstentionSchema({
        type: "array",
        items: { type: "object", properties: { price: { type: "number" } } },
      }),
    ).toBeNull();

    // All fields required or non-eligible
    expect(
      prepareOptionalScalarAbstentionSchema({
        type: "object",
        properties: {
          name: { type: "string" },
          notes: { type: ["string", "null"] },
          tags: { type: "array", items: { type: "string" } },
        },
        required: ["name"],
      }),
    ).toBeNull();

    // Zod schema and empty inputs
    expect(
      prepareOptionalScalarAbstentionSchema(
        z.object({ price: z.number().optional() }),
      ),
    ).toBeNull();
    expect(prepareOptionalScalarAbstentionSchema(undefined)).toBeNull();
    expect(prepareOptionalScalarAbstentionSchema(null)).toBeNull();
  });

  it("does not misclassify a user property named 'definitions' as a schema keyword", () => {
    const prepared = prepareOptionalScalarAbstentionSchema({
      type: "object",
      properties: {
        word: { type: "string" },
        pronunciation: { type: "string" },
        definitions: { type: "array", items: { type: "string" } },
      },
      required: ["word"],
    });

    expect(prepared?.eligibleFields).toEqual(["pronunciation"]);
  });

  it("returns null when the only optional scalars are booleans or mixed types containing boolean", () => {
    expect(
      prepareOptionalScalarAbstentionSchema({
        type: "object",
        properties: {
          name: { type: "string" },
          inStock: { type: "boolean" },
          flagOrText: { type: ["boolean", "string"] },
        },
        required: ["name"],
      }),
    ).toBeNull();
  });
});

describe("stripSyntheticOptionalScalarNulls", () => {
  it("strips only synthetic nulls while preserving declared nulls, 0, false, empty strings, and required fields", () => {
    const raw = {
      name: "Widget",
      price: null,
      discount: 0,
      inStock: false,
      subtitle: "",
      declaredNullable: null,
      status: "open",
      tags: ["sale"],
      nested: { child: null },
    };
    const snapshot = structuredClone(raw);

    const stripped = stripSyntheticOptionalScalarNulls(raw, [
      "price",
      "discount",
      "subtitle",
    ]);

    expect(stripped).toEqual({
      name: "Widget",
      discount: 0,
      inStock: false,
      subtitle: "",
      declaredNullable: null,
      status: "open",
      tags: ["sale"],
      nested: { child: null },
    });
    expect(stripped).not.toHaveProperty("price");
    expect(raw).toEqual(snapshot);
  });

  it("returns an empty object when all optional scalar fields are synthetic nulls", () => {
    expect(
      stripSyntheticOptionalScalarNulls({ price: null, subtitle: null }, [
        "price",
        "subtitle",
      ]),
    ).toEqual({});
  });

  it("returns non-object values unchanged", () => {
    expect(
      stripSyntheticOptionalScalarNulls(undefined, ["price"]),
    ).toBeUndefined();
    expect(stripSyntheticOptionalScalarNulls(null, ["price"])).toBeNull();
    expect(stripSyntheticOptionalScalarNulls([1, 2], ["price"])).toEqual([
      1, 2,
    ]);
  });
});

describe("buildOptionalScalarShadowTelemetry", () => {
  it("computes shape-only counts including baseline zeros that became null", () => {
    const telemetry = buildOptionalScalarShadowTelemetry({
      eligibleFields: ["price", "shipping", "subtitle"],
      baseline: {
        name: "Widget",
        price: 0,
        shipping: 0,
        subtitle: "guessed",
        inStock: false,
      },
      candidate: {
        name: "Widget",
        price: null,
        shipping: 0,
        subtitle: null,
        inStock: false,
      },
      candidateError: false,
      shadowMs: 42.5,
    });

    expect(telemetry).toEqual({
      canonicalLog: "json_optional_abstention_shadow",
      mode: "shadow",
      eligibleOptionalScalars: 3,
      baselineFilled: 3,
      candidateOmittedNulls: 2,
      baselineZerosBecameNull: 1,
      candidateError: false,
      shadowMs: 42.5,
    });
  });

  it("zeros candidate delta counts and marks candidateError on failure", () => {
    const telemetry = buildOptionalScalarShadowTelemetry({
      eligibleFields: ["price", "subtitle"],
      baseline: { price: 0, subtitle: "placeholder" },
      candidate: undefined,
      candidateError: true,
      shadowMs: 12.3,
    });

    expect(telemetry).toEqual({
      canonicalLog: "json_optional_abstention_shadow",
      mode: "shadow",
      eligibleOptionalScalars: 2,
      baselineFilled: 2,
      candidateOmittedNulls: 0,
      baselineZerosBecameNull: 0,
      candidateError: true,
      shadowMs: 12.3,
    });
  });
});

describe("isOptionalScalarAbstentionShadowEligible", () => {
  it("allows unrestricted self-hosted and resolved DB-auth requests", () => {
    expect(
      isOptionalScalarAbstentionShadowEligible(
        {
          internalOptions: {
            zeroDataRetention: false,
            orgId: null,
          },
          ctx: { teamId: "team-1", zeroDataRetention: false },
          isZeroDataRetentionActive: false,
        },
        {},
      ),
    ).toBe(true);

    expect(
      isOptionalScalarAbstentionShadowEligible(
        {
          internalOptions: {
            zeroDataRetention: false,
            orgId: "org-1",
            teamFlags: null,
          },
          ctx: { teamId: "team-1", zeroDataRetention: false },
          isZeroDataRetentionActive: false,
        },
        { USE_DB_AUTHENTICATION: "true" },
      ),
    ).toBe(true);
  });

  it("blocks direct ZDR, active ZDR context, lockdown, and safeMode signals", () => {
    const base = {
      internalOptions: {
        zeroDataRetention: false,
        orgId: null,
        teamFlags: null,
      },
      ctx: { teamId: "team-1", zeroDataRetention: false },
      isZeroDataRetentionActive: false,
    };

    expect(
      isOptionalScalarAbstentionShadowEligible({
        ...base,
        internalOptions: { ...base.internalOptions, zeroDataRetention: true },
      }),
    ).toBe(false);
    expect(
      isOptionalScalarAbstentionShadowEligible({
        ...base,
        ctx: { teamId: "team-1", zeroDataRetention: true },
      }),
    ).toBe(false);
    expect(
      isOptionalScalarAbstentionShadowEligible({
        ...base,
        isZeroDataRetentionActive: true,
      }),
    ).toBe(false);
    expect(
      isOptionalScalarAbstentionShadowEligible({
        ...base,
        ctx: { teamId: "team-1", zeroDataRetention: false, lockdown: true },
      }),
    ).toBe(false);
    expect(
      isOptionalScalarAbstentionShadowEligible({
        ...base,
        ctx: { teamId: "team-1", zeroDataRetention: false, usOnly: true },
      }),
    ).toBe(false);
    expect(
      isOptionalScalarAbstentionShadowEligible({
        ...base,
        internalOptions: {
          ...base.internalOptions,
          safeMode: { lockdown: true },
        },
      }),
    ).toBe(false);
    expect(
      isOptionalScalarAbstentionShadowEligible({
        ...base,
        options: { lockdown: true },
      }),
    ).toBe(false);
    expect(
      isOptionalScalarAbstentionShadowEligible({
        ...base,
        options: { safeMode: true },
      }),
    ).toBe(false);
  });

  it("blocks restricted teamFlags and runtime dataPolicy or contract planClass", () => {
    const restrictedFlagCases = [
      { forceZDR: true },
      { allowZDR: true },
      { scrapeZDR: "forced" as const },
      { scrapeZDR: "allowed" as const },
      { searchZDR: "forced" as const },
      { alexandriaZDR: "forced" as const },
      { zdr: "forced" },
      { zdr: "allowed" },
      { dpaRestricted: true },
      { trainingRestricted: true },
      { usOnly: true },
      { disableAiFeatures: true },
      { trainingExcluded: "partner_tenant" },
      { reservedCapacity: true },
      { safeMode: true },
      { safeModeConfig: { lockdown: true } },
      { signedContract: true },
      { enterprisePilot: { startDate: "2026-01-01" } },
      {
        organizationDataSourceAccess: {
          sourceA: { status: "enabled", termsKey: "v1" },
        },
      },
      { dataRetentionDays: 7 },
      { allowedSubprocessors: ["openai"] },
      { processingRestricted: true },
    ];

    for (const flags of restrictedFlagCases) {
      expect(
        isOptionalScalarAbstentionShadowEligible({
          internalOptions: {
            zeroDataRetention: false,
            orgId: "org-1",
            teamFlags: flags,
          },
          ctx: { teamId: "team-1", zeroDataRetention: false },
          isZeroDataRetentionActive: false,
        }),
      ).toBe(false);
    }

    expect(
      isOptionalScalarAbstentionShadowEligible({
        internalOptions: {
          zeroDataRetention: false,
          orgId: "org-1",
          teamFlags: null,
        },
        ctx: {
          teamId: "team-1",
          zeroDataRetention: false,
          dataPolicy: { region: "us" },
        },
        isZeroDataRetentionActive: false,
      }),
    ).toBe(false);

    expect(
      isOptionalScalarAbstentionShadowEligible({
        internalOptions: {
          zeroDataRetention: false,
          orgId: "org-1",
          teamFlags: null,
        },
        ctx: {
          teamId: "team-1",
          zeroDataRetention: false,
          dataPolicy: { allowedVendors: ["openai"] },
        },
        isZeroDataRetentionActive: false,
      }),
    ).toBe(false);

    const aiDisabledPolicy = {
      region: "any" as const,
      aiFeaturesDisabled: true,
    };
    expect(
      isOptionalScalarAbstentionShadowEligible({
        internalOptions: {
          zeroDataRetention: false,
          orgId: "org-1",
          teamFlags: null,
        },
        ctx: {
          teamId: "team-1",
          zeroDataRetention: false,
          dataPolicy: aiDisabledPolicy,
        },
        isZeroDataRetentionActive: false,
      }),
    ).toBe(false);

    const ctxWithContractPlan = {
      teamId: "team-1",
      zeroDataRetention: false,
      policy: { planClass: "contract", safeMode: null },
    };
    expect(
      isOptionalScalarAbstentionShadowEligible({
        internalOptions: {
          zeroDataRetention: false,
          orgId: "org-1",
          teamFlags: null,
        },
        ctx: ctxWithContractPlan,
        isZeroDataRetentionActive: false,
      }),
    ).toBe(false);

    const ctxWithSelfServePlan = {
      teamId: "team-1",
      zeroDataRetention: false,
      policy: { planClass: "self_serve", safeMode: null },
    };
    expect(
      isOptionalScalarAbstentionShadowEligible({
        internalOptions: {
          zeroDataRetention: false,
          orgId: "org-1",
          teamFlags: null,
        },
        ctx: ctxWithSelfServePlan,
        isZeroDataRetentionActive: false,
      }),
    ).toBe(true);

    expect(
      isOptionalScalarAbstentionShadowEligible({
        internalOptions: {
          zeroDataRetention: false,
          orgId: "org-1",
          teamFlags: { organizationDataSourceAccess: {} },
        },
        ctx: { teamId: "team-1", zeroDataRetention: false },
        isZeroDataRetentionActive: false,
      }),
    ).toBe(true);

    const ctxWithSnakePlanClass = {
      teamId: "team-1",
      zeroDataRetention: false,
      plan_class: "contract",
    };
    expect(
      isOptionalScalarAbstentionShadowEligible({
        internalOptions: {
          zeroDataRetention: false,
          orgId: "org-1",
          teamFlags: null,
        },
        ctx: ctxWithSnakePlanClass,
        isZeroDataRetentionActive: false,
      }),
    ).toBe(false);

    const internalOptionsWithSnakePlanClass = {
      zeroDataRetention: false,
      orgId: "org-1",
      teamFlags: null,
      plan_class: "contract",
    };
    expect(
      isOptionalScalarAbstentionShadowEligible({
        internalOptions: internalOptionsWithSnakePlanClass,
        ctx: { teamId: "team-1", zeroDataRetention: false },
        isZeroDataRetentionActive: false,
      }),
    ).toBe(false);
  });

  it("fails closed when teamFlags is unsnapshotted for an org or DB-authenticated request", () => {
    expect(
      isOptionalScalarAbstentionShadowEligible(
        {
          internalOptions: {
            zeroDataRetention: false,
            orgId: "org-1",
          },
          ctx: { teamId: "team-1", zeroDataRetention: false },
          isZeroDataRetentionActive: false,
        },
        {},
      ),
    ).toBe(false);

    expect(
      isOptionalScalarAbstentionShadowEligible(
        {
          internalOptions: {
            zeroDataRetention: false,
            orgId: null,
          },
          ctx: { teamId: "team-1", zeroDataRetention: false },
          isZeroDataRetentionActive: false,
        },
        { USE_DB_AUTHENTICATION: "true" },
      ),
    ).toBe(false);
  });
});
