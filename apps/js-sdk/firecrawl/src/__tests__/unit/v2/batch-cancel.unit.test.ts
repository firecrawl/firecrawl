import { describe, test, expect } from "vitest";
import axios, { type AxiosAdapter } from "axios";
import { FirecrawlClient } from "../../../v2/client";
import { SdkError } from "../../../v2/types";

const API_URL = "https://api.firecrawl.dev";
const JOB_ID = "batch-job-123";

type Sent = { method: string; path: string };
type Reply = { status: number; data: unknown };

function withAdapter<T extends { defaults: any }>(
  instance: T,
  route: (req: Sent) => Reply,
): Sent[] {
  const sent: Sent[] = [];
  const adapter: AxiosAdapter = async (config) => {
    const req = {
      method: (config.method || "get").toLowerCase(),
      path: new URL(axios.getUri(config)).pathname,
    };
    sent.push(req);
    const { status, data } = route(req);
    const response = {
      data,
      status,
      statusText: String(status),
      headers: {},
      config,
    };
    const validate = config.validateStatus;
    if (validate && !validate(status)) {
      throw new axios.AxiosError(
        `Request failed with status code ${status}`,
        undefined,
        config,
        null,
        response,
      );
    }
    return response;
  };
  instance.defaults.adapter = adapter;
  return sent;
}

function makeClient(route: (req: Sent) => Reply) {
  const client = new FirecrawlClient({ apiKey: "fc-test", apiUrl: API_URL });
  const sent = withAdapter((client as any).http.instance, route);
  return { client, sent };
}

describe("v2 cancelBatchScrape", () => {
  test("returns false when the batch scrape is already completed (409)", async () => {
    const { client, sent } = makeClient(() => ({
      status: 409,
      data: { error: "Crawl is already completed" },
    }));
    await expect(client.cancelBatchScrape(JOB_ID)).resolves.toBe(false);
    expect(sent).toEqual([
      { method: "delete", path: `/v2/batch/scrape/${JOB_ID}` },
    ]);
  });

  test("returns false on 409 when the transport does not throw for 4xx", async () => {
    const { client } = makeClient(() => ({
      status: 409,
      data: { error: "Crawl is already completed" },
    }));
    (client as any).http.instance.defaults.validateStatus = () => true;
    await expect(client.cancelBatchScrape(JOB_ID)).resolves.toBe(false);
  });

  test("returns true when the batch scrape is cancelled", async () => {
    const { client } = makeClient(() => ({
      status: 200,
      data: { status: "cancelled" },
    }));
    await expect(client.cancelBatchScrape(JOB_ID)).resolves.toBe(true);
  });

  test("still throws SdkError for other errors", async () => {
    const { client } = makeClient(() => ({
      status: 404,
      data: { error: "Job not found" },
    }));
    await expect(client.cancelBatchScrape(JOB_ID)).rejects.toThrow(SdkError);
  });

  test("still throws SdkError on 500", async () => {
    const { client } = makeClient(() => ({
      status: 500,
      data: { error: "Internal server error" },
    }));
    await expect(client.cancelBatchScrape(JOB_ID)).rejects.toThrow(SdkError);
  });
});
