import { describe, test, expect, vi } from "vitest";
import { startCrawl } from "../../../v2/methods/crawl";

function makeHttp(data: Record<string, unknown>) {
  return {
    post: vi.fn(async () => ({ status: 200, data })),
    prepareHeaders: vi.fn(() => undefined),
  } as any;
}

const RESPONSE = {
  success: true,
  id: "job",
  url: "https://api.firecrawl.dev/v2/crawl/job",
};

describe("v2 startCrawl ignoreRobotsTxt", () => {
  test("forwards ignoreRobotsTxt: true in the request body", async () => {
    const http = makeHttp(RESPONSE);

    await startCrawl(http, {
      url: "https://example.com",
      ignoreRobotsTxt: true,
    });

    expect(http.post).toHaveBeenCalledTimes(1);
    const payload = http.post.mock.calls[0][1];
    expect(payload).toMatchObject({
      url: "https://example.com",
      ignoreRobotsTxt: true,
    });
  });

  test("forwards ignoreRobotsTxt: false when explicitly set", async () => {
    const http = makeHttp(RESPONSE);

    await startCrawl(http, {
      url: "https://example.com",
      ignoreRobotsTxt: false,
    });

    const payload = http.post.mock.calls[0][1];
    expect(payload.ignoreRobotsTxt).toBe(false);
  });

  test("omits ignoreRobotsTxt when not provided", async () => {
    const http = makeHttp(RESPONSE);

    await startCrawl(http, { url: "https://example.com" });

    const payload = http.post.mock.calls[0][1];
    expect(payload).not.toHaveProperty("ignoreRobotsTxt");
  });
});
