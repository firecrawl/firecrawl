import { describe, expect, it, vi } from "vitest";
import { map } from "../../../v2/methods/map";

function httpFor(body: object) {
  return {
    getOrigin: () => "js-sdk@test",
    post: vi.fn<any>().mockResolvedValue({ status: 200, data: body }),
  } as any;
}

describe("map sitemapFound", () => {
  it.each([true, false])("returns sitemapFound %s from the API", async (value) => {
    const result = await map(
      httpFor({ success: true, links: [], sitemapFound: value }),
      "https://example.com",
    );
    expect(result.sitemapFound).toBe(value);
  });

  it("omits sitemapFound when the API does not send it", async () => {
    const result = await map(
      httpFor({ success: true, links: [] }),
      "https://example.com",
    );
    expect(result).not.toHaveProperty("sitemapFound");
  });
});
