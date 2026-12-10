import { describe, expect, it } from "vitest";
import {
  performCosineSimilarity,
  performCosineSimilarityV2,
} from "./map-cosine";

const links = [
  "https://x.com/contact",
  "https://x.com/blog/hello",
  "https://x.com/pricing",
];

describe("performCosineSimilarity", () => {
  it.each(["pricing", "/pricing", "pricing?", " pricing "])(
    "ranks the matching URL first for %j",
    query => {
      expect(performCosineSimilarity(links, query)[0]).toBe(
        "https://x.com/pricing",
      );
    },
  );

  it("handles non-ASCII queries", () => {
    const urls = ["https://x.com/a", "https://x.com/日本語", "https://x.com/b"];
    expect(performCosineSimilarity(urls, "日本語")[0]).toBe(
      "https://x.com/日本語",
    );
  });
});

describe("performCosineSimilarityV2", () => {
  it.each(["pricing?", "/pricing"])(
    "does not treat non-matching URLs as matches for %j",
    query => {
      const docs = [
        { url: "https://www.x.com/contact" },
        { url: "https://docs.x.com/pricing" },
      ];
      const isExactHost = (url: string) => url.startsWith("https://www.x.com");
      expect(
        performCosineSimilarityV2(docs, query, isExactHost)[0].url,
      ).toBe("https://docs.x.com/pricing");
    },
  );
});
