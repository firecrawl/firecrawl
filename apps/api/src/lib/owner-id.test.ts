import { describe, expect, it } from "vitest";

import { isValidUuid, normalizeOwnerId } from "./owner-id";

const LOWERCASE_UUID = "550e8400-e29b-41d4-a716-446655440000";
const MIXED_CASE_UUID = "550E8400-e29b-41D4-A716-446655440000";
const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const MAX_UUID = "ffffffff-ffff-ffff-ffff-ffffffffffff";
const MAX_UUID_UPPER = "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF";

// uuidv5("bypass", normalizedUUIDNamespace) from owner-id.ts
const BYPASS_UUIDV5 = "90f29390-a369-5587-9f58-c0fb95961c17";

describe("normalizeOwnerId", () => {
  it("returns a lowercase UUID unchanged", () => {
    expect(normalizeOwnerId(LOWERCASE_UUID)).toBe(LOWERCASE_UUID);
  });

  it("lowercases uppercase and mixed-case UUIDs", () => {
    const upper = normalizeOwnerId(LOWERCASE_UUID.toUpperCase());
    const mixed = normalizeOwnerId(MIXED_CASE_UUID);

    expect(upper).toBe(LOWERCASE_UUID);
    expect(mixed).toBe(LOWERCASE_UUID);
    expect(upper === LOWERCASE_UUID).toBe(true);
    expect(mixed === LOWERCASE_UUID).toBe(true);
  });

  it("lowercases nil and max special UUIDs", () => {
    const nil = normalizeOwnerId(NIL_UUID.toUpperCase());
    const max = normalizeOwnerId(MAX_UUID_UPPER);
    const maxMixed = normalizeOwnerId("FfFfFfFf-FfFf-FfFf-FfFf-FfFfFfFfFfFf");

    expect(nil).toBe(NIL_UUID);
    expect(max).toBe(MAX_UUID);
    expect(maxMixed).toBe(MAX_UUID);
    expect(nil === NIL_UUID).toBe(true);
    expect(max === MAX_UUID).toBe(true);
    expect(maxMixed === MAX_UUID).toBe(true);
  });

  it("hashes non-UUID strings to a deterministic lowercase UUIDv5", () => {
    const first = normalizeOwnerId("bypass");
    const second = normalizeOwnerId("bypass");

    expect(first).toBe(BYPASS_UUIDV5);
    expect(second).toBe(first);
    expect(first === second).toBe(true);
    expect(first).toBe(first?.toLowerCase());
    expect(first).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(normalizeOwnerId("not-a-uuid")).toBe(
      "f95bc12d-f8af-559d-be76-0279556406ae",
    );
  });

  it("returns null for null and undefined", () => {
    expect(normalizeOwnerId(null)).toBeNull();
    expect(normalizeOwnerId(undefined)).toBeNull();
  });
});

describe("isValidUuid", () => {
  it("accepts UUIDs in any case, including nil and max, and rejects other strings", () => {
    expect(isValidUuid(LOWERCASE_UUID)).toBe(true);
    expect(isValidUuid(LOWERCASE_UUID.toUpperCase())).toBe(true);
    expect(isValidUuid(MIXED_CASE_UUID)).toBe(true);
    expect(isValidUuid(NIL_UUID)).toBe(true);
    expect(isValidUuid(NIL_UUID.toUpperCase())).toBe(true);
    expect(isValidUuid(MAX_UUID)).toBe(true);
    expect(isValidUuid(MAX_UUID_UPPER)).toBe(true);
    expect(isValidUuid("bypass")).toBe(false);
    expect(isValidUuid("")).toBe(false);
    expect(isValidUuid("550e8400-e29b-41d4-a716-44665544000")).toBe(false);
  });
});
