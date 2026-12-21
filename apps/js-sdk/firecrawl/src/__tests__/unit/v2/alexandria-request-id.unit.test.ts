import { afterEach, describe, expect, test, vi } from "vitest";
import { scrapeAlexandria } from "../../../v2/methods/tools";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function makeHttp() {
  const post = vi.fn().mockResolvedValue({
    status: 200,
    data: {
      success: true,
      scrape_id: "scrape-1",
      data: { alexandria: [], creditsCost: 0 },
    },
  });
  return { http: { post } as any, post };
}

const calls = [{ provider: "particle", capability: "podcasts/episodes/search" }];

describe("scrapeAlexandria generated requestId", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("generates a UUID when the Web Crypto global is available", async () => {
    const randomUUID = vi.fn(() => "00000000-0000-4000-8000-000000000001");
    vi.stubGlobal("crypto", { randomUUID });
    const { http, post } = makeHttp();
    const result = await scrapeAlexandria(http, calls);
    expect(randomUUID).toHaveBeenCalledOnce();
    expect(result.requestId).toBe("00000000-0000-4000-8000-000000000001");
    expect(post.mock.calls[0][2].headers["x-request-id"]).toBe(result.requestId);
  });

  // Node 18 has no unflagged global `crypto`; the package supports Node >= 18.
  test("still generates a UUID when there is no global crypto", async () => {
    vi.stubGlobal("crypto", undefined);
    const { http, post } = makeHttp();
    const result = await scrapeAlexandria(http, calls);
    expect(result.requestId).toMatch(UUID);
    expect(post.mock.calls[0][2].headers["x-request-id"]).toBe(result.requestId);
  });

  test("keeps a caller-supplied requestId without touching crypto", async () => {
    vi.stubGlobal("crypto", undefined);
    const { http } = makeHttp();
    const result = await scrapeAlexandria(http, calls, { requestId: "mine-1" });
    expect(result.requestId).toBe("mine-1");
  });
});
