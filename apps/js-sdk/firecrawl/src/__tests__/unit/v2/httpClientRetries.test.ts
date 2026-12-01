import { describe, test, expect } from "vitest";
import type { AxiosAdapter } from "axios";
import { FirecrawlClient } from "../../../v2/client";

const API_URL = "https://api.firecrawl.dev";

function makeClient(maxRetries: number, statuses: number[]) {
  let calls = 0;
  const client = new FirecrawlClient({
    apiKey: "fc-test",
    apiUrl: API_URL,
    maxRetries,
    backoffFactor: 0,
  });
  const adapter: AxiosAdapter = async config => {
    const status = statuses[Math.min(calls, statuses.length - 1)]!;
    calls++;
    if (status === 200) {
      return {
        data: { success: true, data: { markdown: "# ok" } },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    }
    return {
      data: { success: false, error: "Bad Gateway" },
      status,
      statusText: "Bad Gateway",
      headers: {},
      config,
    };
  };
  (client as any).http.instance.defaults.adapter = adapter;
  return { client, getCalls: () => calls };
}

const cases: Array<{
  name: string;
  maxRetries: number;
  statuses: number[];
  expectedMarkdown?: string;
  expectedCalls: number;
}> = [
  {
    name: "maxRetries: 0 with 200 succeeds and calls adapter 1 time",
    maxRetries: 0,
    statuses: [200],
    expectedMarkdown: "# ok",
    expectedCalls: 1,
  },
  {
    name: "maxRetries: 0 with always 502 rejects and calls adapter 1 time",
    maxRetries: 0,
    statuses: [502],
    expectedCalls: 1,
  },
  {
    name: "maxRetries: 1 with 502 then 200 succeeds and calls adapter 2 times",
    maxRetries: 1,
    statuses: [502, 200],
    expectedMarkdown: "# ok",
    expectedCalls: 2,
  },
  {
    name: "maxRetries: 3 with always 502 rejects and calls adapter 4 times",
    maxRetries: 3,
    statuses: [502],
    expectedCalls: 4,
  },
  {
    name: "maxRetries: -1 with always 502 rejects and calls adapter 1 time",
    maxRetries: -1,
    statuses: [502],
    expectedCalls: 1,
  },
];

describe("v2 HttpClient maxRetries", () => {
  test.each(cases)(
    "$name",
    async ({ maxRetries, statuses, expectedMarkdown, expectedCalls }) => {
      const { client, getCalls } = makeClient(maxRetries, statuses);
      if (expectedMarkdown !== undefined) {
        const doc = await client.scrape("https://example.com");
        expect(doc.markdown).toBe(expectedMarkdown);
      } else {
        await expect(client.scrape("https://example.com")).rejects.toThrow();
      }
      expect(getCalls()).toBe(expectedCalls);
    },
  );
});
