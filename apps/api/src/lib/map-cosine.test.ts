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

  it("matches accented words in either Unicode form", () => {
    const urls = ["https://x.com/a", "https://x.com/caf\u00e9"];
    expect(performCosineSimilarity(urls, "cafe\u0301")[0]).toBe(urls[1]);
  });

  it("keeps combining marks when lowercasing", () => {
    // "\u0130" lowercases to "i" plus a combining dot, which must not match a bare "i"
    const urls = ["https://x.com/iiii", "https://x.com/i\u0307"];
    expect(performCosineSimilarity(urls, "\u0130")[0]).toBe(urls[1]);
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
