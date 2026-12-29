import { expect, test, vi } from "vitest";
import { search } from "../../../v2/methods/search";
import type { SearchResultWeb } from "../../../v2/types";

test("v2 search returns the optional date on web results", async () => {
  const web: SearchResultWeb[] = [
    { url: "https://a.example", date: "2026-10-30T00:00:00Z" },
    { url: "https://b.example", date: "2 days ago" },
    { url: "https://c.example" },
  ];
  const http = {
    post: vi.fn(async () => ({
      status: 200,
      data: { success: true, data: { web } },
    })),
  } as any;

  const result = await search(http, { query: "firecrawl" });

  expect(result.web).toEqual(web);
});
