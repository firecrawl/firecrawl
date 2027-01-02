import { describe, expect, test, vi } from "vitest";
import { search } from "../../../v2/methods/search";
import { searchFeedback } from "../../../v2/methods/feedback";

describe("v2 search id", () => {
  test("returns the search job id from the response", async () => {
    const http = {
      post: vi.fn(async () => ({
        status: 200,
        data: {
          success: true,
          id: "0193f5a8-6c2e-7b6f-9b1a-1f2e3d4c5b6a",
          data: { web: [{ url: "https://example.com", title: "Example" }] },
        },
      })),
    } as any;

    const result = await search(http, { query: "firecrawl" });

    expect(result.id).toBe("0193f5a8-6c2e-7b6f-9b1a-1f2e3d4c5b6a");
    expect(result.web).toHaveLength(1);
  });

  test("the returned id is the one searchFeedback posts to", async () => {
    const http = {
      post: vi.fn(async (endpoint: string) =>
        endpoint === "/v2/search"
          ? {
              status: 200,
              data: { success: true, id: "search-job-1", data: { web: [] } },
            }
          : {
              status: 200,
              data: { success: true, feedbackId: "fb-1", creditsRefunded: 0 },
            },
      ),
    } as any;

    const result = await search(http, { query: "firecrawl" });
    await searchFeedback(http, result.id!, { rating: "good" });

    expect(http.post).toHaveBeenLastCalledWith(
      "/v2/search/search-job-1/feedback",
      { rating: "good" },
    );
  });

  test("leaves id unset when the response has none", async () => {
    const http = {
      post: vi.fn(async () => ({
        status: 200,
        data: { success: true, data: { web: [] } },
      })),
    } as any;

    const result = await search(http, { query: "firecrawl" });

    expect(result.id).toBeUndefined();
    expect(Object.keys(result)).not.toContain("id");
  });
});
