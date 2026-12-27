import { describe, expect, test, vi } from "vitest";
import { search } from "../../../v2/methods/search";

const okHttp = () =>
  ({
    post: vi.fn(async () => ({ status: 200, data: { success: true, data: { web: [] } } })),
  }) as any;

describe("v2 search domain filters", () => {
  test("sends includeDomains and excludeDomains together", async () => {
    const http = okHttp();

    await search(http, {
      query: "firecrawl",
      includeDomains: ["firecrawl.dev"],
      excludeDomains: ["docs.firecrawl.dev"],
    });

    expect(http.post).toHaveBeenCalledWith(
      "/v2/search",
      {
        query: "firecrawl",
        includeDomains: ["firecrawl.dev"],
        excludeDomains: ["docs.firecrawl.dev"],
      },
      {},
    );
  });

  test("rejects a domain in both lists, compared trimmed and lowercased", async () => {
    const http = okHttp();

    await expect(
      search(http, {
        query: "firecrawl",
        includeDomains: ["Firecrawl.dev"],
        excludeDomains: [" firecrawl.dev "],
      }),
    ).rejects.toThrow("includeDomains and excludeDomains cannot contain the same domain");
    expect(http.post).not.toHaveBeenCalled();
  });
});
