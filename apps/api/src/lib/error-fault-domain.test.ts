import {
  classifyRequestOutcome,
  ERROR_CODE_FAULT_DOMAIN,
  normalizeErrorCode,
} from "./error";
import type { FaultDomain } from "./error";

describe("ERROR_CODE_FAULT_DOMAIN", () => {
  it("classifies core error codes into valid fault domains", () => {
    const valid = new Set<FaultDomain>([
      "platform_error",
      "target_blocked",
      "client_error",
    ]);
    expect(Object.isFrozen(ERROR_CODE_FAULT_DOMAIN)).toBe(true);
    expect(Object.keys(ERROR_CODE_FAULT_DOMAIN).length).toBeGreaterThan(0);
    for (const domain of Object.values(ERROR_CODE_FAULT_DOMAIN)) {
      expect(valid.has(domain)).toBe(true);
    }
  });
});

describe("classifyRequestOutcome", () => {
  it("returns ok for 2xx regardless of errorCode", () => {
    expect(classifyRequestOutcome(200)).toBe("ok");
    expect(classifyRequestOutcome(202)).toBe("ok");
    expect(classifyRequestOutcome(200, "SCRAPE_DNS_RESOLUTION_ERROR")).toBe(
      "ok",
    );
  });

  it("returns rate_limit for 429 regardless of errorCode", () => {
    expect(classifyRequestOutcome(429)).toBe("rate_limit");
    expect(classifyRequestOutcome(429, "none")).toBe("rate_limit");
    expect(classifyRequestOutcome(429, "INDEX_DAILY_LIMIT")).toBe("rate_limit");
  });

  it("uses ERROR_CODE_FAULT_DOMAIN for known error codes", () => {
    expect(classifyRequestOutcome(500, "SCRAPE_ALL_ENGINES_FAILED")).toBe(
      "target_blocked",
    );
    expect(classifyRequestOutcome(500, "SCRAPE_SITE_RESTRICTION_BLOCKED")).toBe(
      "target_blocked",
    );
    expect(classifyRequestOutcome(500, "SCRAPE_SITE_ERROR")).toBe(
      "target_blocked",
    );
    expect(classifyRequestOutcome(403, "SAFE_MODE_BLOCKED")).toBe(
      "target_blocked",
    );
    expect(classifyRequestOutcome(403, "unsafe_domain_blocked")).toBe(
      "target_blocked",
    );
    expect(classifyRequestOutcome(408, "SCRAPE_TIMEOUT")).toBe(
      "platform_error",
    );
    expect(classifyRequestOutcome(500, "SCRAPE_RETRY_LIMIT")).toBe(
      "platform_error",
    );
    expect(classifyRequestOutcome(500, "UNKNOWN_ERROR")).toBe("platform_error");
    expect(classifyRequestOutcome(400, "BAD_REQUEST")).toBe("client_error");
    expect(classifyRequestOutcome(404, "thread_not_found")).toBe(
      "client_error",
    );
  });

  it("falls back to HTTP status class for unknown, missing, or prototype keys", () => {
    expect(classifyRequestOutcome(408)).toBe("platform_error");
    expect(classifyRequestOutcome(408, "none")).toBe("platform_error");
    expect(classifyRequestOutcome(500)).toBe("platform_error");
    expect(classifyRequestOutcome(502, "other")).toBe("platform_error");
    expect(classifyRequestOutcome(500, "toString")).toBe("platform_error");
    expect(classifyRequestOutcome(500, "constructor")).toBe("platform_error");
    expect(classifyRequestOutcome(400)).toBe("client_error");
    expect(classifyRequestOutcome(401, "none")).toBe("client_error");
    expect(classifyRequestOutcome(404, "arbitrary text")).toBe("client_error");
  });

  it("supports extension fault domains via extraDomains", () => {
    const extra = { CUSTOM_TARGET_BLOCK: "target_blocked" as const };
    expect(classifyRequestOutcome(500, "CUSTOM_TARGET_BLOCK", extra)).toBe(
      "target_blocked",
    );
  });
});

describe("normalizeErrorCode", () => {
  it("returns the exact ErrorCode for known keys", () => {
    expect(normalizeErrorCode(500, "SCRAPE_ALL_ENGINES_FAILED")).toBe(
      "SCRAPE_ALL_ENGINES_FAILED",
    );
    expect(normalizeErrorCode(500, "SCRAPE_SITE_RESTRICTION_BLOCKED")).toBe(
      "SCRAPE_SITE_RESTRICTION_BLOCKED",
    );
    expect(normalizeErrorCode(408, "SCRAPE_TIMEOUT")).toBe("SCRAPE_TIMEOUT");
    expect(normalizeErrorCode(403, "SAFE_MODE_BLOCKED")).toBe(
      "SAFE_MODE_BLOCKED",
    );
    expect(normalizeErrorCode(404, "thread_not_found")).toBe(
      "thread_not_found",
    );
  });

  it("returns bounded HTTP fallbacks for unknown, missing, or arbitrary strings", () => {
    expect(normalizeErrorCode(408)).toBe("HTTP_408");
    expect(normalizeErrorCode(408, "none")).toBe("HTTP_408");
    expect(normalizeErrorCode(429)).toBe("HTTP_429");
    expect(normalizeErrorCode(429, "other")).toBe("HTTP_429");
    expect(normalizeErrorCode(500)).toBe("HTTP_5XX");
    expect(normalizeErrorCode(503, "https://example.com/secret")).toBe(
      "HTTP_5XX",
    );
    expect(normalizeErrorCode(500, "toString")).toBe("HTTP_5XX");
    expect(normalizeErrorCode(400)).toBe("HTTP_4XX");
    expect(normalizeErrorCode(401, "none")).toBe("HTTP_4XX");
    expect(normalizeErrorCode(404, "raw error message")).toBe("HTTP_4XX");
    expect(normalizeErrorCode(200)).toBe("NONE");
    expect(normalizeErrorCode(204)).toBe("NONE");
    expect(normalizeErrorCode(304)).toBe("NONE");
  });

  it("supports extension codes via extraDomains", () => {
    const extra = { CUSTOM_CODE: "client_error" as const };
    expect(normalizeErrorCode(400, "CUSTOM_CODE", extra)).toBe("CUSTOM_CODE");
  });
});
