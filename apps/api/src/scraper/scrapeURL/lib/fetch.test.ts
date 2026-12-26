import { beforeEach, describe, expect, it, vi } from "vitest";
import { Headers as UndiciHeaders } from "undici";
import type { RequestInit } from "undici";
import { createLogger } from "winston";
import { z } from "zod";

interface MockResponse {
  status: number;
  headers: Headers;
  text: () => Promise<string>;
}

const undiciFetch = vi.hoisted(() =>
  vi.fn<(url: string, init?: RequestInit) => Promise<MockResponse>>(),
);

vi.mock("undici", async importOriginal => {
  const actual = await importOriginal<object>();
  return { ...actual, fetch: undiciFetch };
});

import { robustFetch } from "./fetch";
import { FIRE_CRAWL_AGENT_USER_AGENT } from "./user-agent";

const logger = createLogger({ silent: true });

function okResponse() {
  return {
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => JSON.stringify({ ok: true }),
  };
}

function sentHeaders() {
  const call = undiciFetch.mock.calls[0];
  const headers = call?.[1]?.headers;
  if (headers instanceof UndiciHeaders) {
    return Object.fromEntries(headers.entries());
  }
  if (Array.isArray(headers)) {
    return Object.fromEntries(headers);
  }
  if (headers !== undefined) {
    return Object.fromEntries(
      Object.entries(headers).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  }
  return {};
}

// Undici's Headers lowercases header names, and plain objects preserve the
// caller's casing, so look headers up case-insensitively.
function sentHeader(name: string): string | undefined {
  const headers = sentHeaders();
  const key = Object.keys(headers).find(
    k => k.toLowerCase() === name.toLowerCase(),
  );
  return key === undefined ? undefined : headers[key];
}

describe("robustFetch User-Agent", () => {
  beforeEach(() => {
    undiciFetch.mockReset();
    undiciFetch.mockResolvedValue(okResponse());
  });

  it("sends the identifiable User-Agent when the caller omits headers", async () => {
    await robustFetch({
      url: "https://example.com/",
      logger,
      method: "GET",
      mock: null,
      schema: z.object({ ok: z.boolean() }),
    });

    expect(sentHeader("User-Agent")).toBe(FIRE_CRAWL_AGENT_USER_AGENT);
  });

  it("keeps caller headers and still sends the default User-Agent", async () => {
    await robustFetch({
      url: "https://example.com/",
      logger,
      method: "GET",
      mock: null,
      headers: { "X-Test": "1" },
      schema: z.object({ ok: z.boolean() }),
    });

    expect(sentHeader("X-Test")).toBe("1");
    expect(sentHeader("User-Agent")).toBe(FIRE_CRAWL_AGENT_USER_AGENT);
  });

  it("lets a caller-supplied User-Agent win over the default", async () => {
    await robustFetch({
      url: "https://example.com/",
      logger,
      method: "GET",
      mock: null,
      headers: { "User-Agent": "Custom/1.0" },
      schema: z.object({ ok: z.boolean() }),
    });

    const headers = sentHeaders();
    expect(sentHeader("User-Agent")).toBe("Custom/1.0");
    expect(
      Object.keys(headers).filter(k => k.toLowerCase() === "user-agent"),
    ).toHaveLength(1);
  });
});
