import { type AxiosAdapter } from "axios";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { FirecrawlClient } from "../../../v2/client";

function makeClient() {
  const client = new FirecrawlClient({ apiKey: "fc-test" });
  const sent: unknown[] = [];
  const adapter: AxiosAdapter = async config => {
    const body = JSON.parse(config.data instanceof FormData ? config.data.get("options") : config.data);
    sent.push((body.scrapeOptions ?? body).formats);
    return {
      data: { success: true, id: "job", data: {} },
      status: 200, statusText: "OK", headers: {}, config,
    };
  };
  (client as any).http.instance.defaults.adapter = adapter;
  return { client, sent };
}

describe("Zod schemas in request formats", () => {
  const url = "https://example.com";
  const schema = z.object({ title: z.string() });
  const jsonSchema = expect.objectContaining({ properties: { title: { type: "string" } } });

  test("scrape converts both schemas without replacing the caller's Zod objects", async () => {
    const { client, sent } = makeClient();
    const json = { type: "json" as const, schema };
    const changes = { type: "changeTracking" as const, modes: ["json" as const], schema };

    await client.scrape(url, { formats: [json, changes] });

    expect(sent).toEqual([[
      { type: "json", schema: jsonSchema },
      { type: "changeTracking", modes: ["json"], schema: jsonSchema },
    ]]);
    expect(json.schema).toBe(schema);
    expect(changes.schema).toBe(schema);
  });

  test("a frozen JSON format can be reused across request types", async () => {
    const { client, sent } = makeClient();
    const options = { formats: [Object.freeze({ type: "json" as const, schema })] };

    await client.search("test", { scrapeOptions: options });
    await client.startCrawl(url, { scrapeOptions: options });
    await client.startBatchScrape([url], { options });
    await client.startExtract({ urls: [url], scrapeOptions: options });
    await client.parse({ data: "test", filename: "test.txt" }, options);

    expect(sent).toHaveLength(5);
    for (const formats of sent) {
      expect(formats).toEqual([{ type: "json", schema: jsonSchema }]);
    }
  });
});
