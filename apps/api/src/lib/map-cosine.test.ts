import {
  performCosineSimilarity,
  performCosineSimilarityV2,
} from "./map-cosine";

describe("performCosineSimilarity", () => {
  it("ranks links containing the query term first", () => {
    const links = [
      "https://example.com/about",
      "https://example.com/blog",
      "https://example.com/careers",
    ];
    expect(performCosineSimilarity(links, "blog")[0]).toBe(
      "https://example.com/blog",
    );
  });

  it("ranks a link matching every term above one matching a single term", () => {
    const both = "https://example.com/api/docs/xxxxx";
    const one = "https://example.com/docs/docs/docs/docs/";
    expect(performCosineSimilarity([one, both], "api docs")).toEqual([
      both,
      one,
    ]);
  });

  it.each(["api docs/", "/api docs", " api docs ", "api, docs."])(
    "ignores leading/trailing punctuation and whitespace in %j",
    query => {
      // Before the fix, the empty tokens produced by splitting these queries
      // matched every position in every URL and flipped this ordering.
      const both = "https://example.com/api/docs/xxxxx";
      const one = "https://example.com/docs/docs/docs/docs/";
      expect(performCosineSimilarity([one, both], query)).toEqual([both, one]);
    },
  );

  it("keeps the original order for links that do not match", () => {
    const links = [
      "https://example.com/zeta",
      "https://example.com/blog",
      "https://example.com/alpha-long-path",
      "https://example.com/beta",
    ];
    expect(performCosineSimilarity(links, "blog/")).toEqual([
      "https://example.com/blog",
      "https://example.com/zeta",
      "https://example.com/alpha-long-path",
      "https://example.com/beta",
    ]);
  });

  it.each(["", "   ", "///", "日本語"])(
    "leaves the order unchanged for a query with no word characters (%j)",
    query => {
      const links = [
        "https://example.com/c",
        "https://example.com/a",
        "https://example.com/b",
      ];
      expect(performCosineSimilarity(links, query)).toEqual(links);
    },
  );

  it("is case-insensitive", () => {
    const links = ["https://example.com/about", "https://example.com/Blog"];
    expect(performCosineSimilarity(links, "BLOG")[0]).toBe(
      "https://example.com/Blog",
    );
  });

  it("handles empty input", () => {
    expect(performCosineSimilarity([], "blog")).toEqual([]);
  });
});

describe("performCosineSimilarityV2", () => {
  it("ranks map documents by URL and preserves document fields", () => {
    const docs = [
      { url: "https://example.com/about", title: "About" },
      { url: "https://example.com/pricing", title: "Pricing" },
    ];
    expect(performCosineSimilarityV2(docs, "pricing/")).toEqual([
      { url: "https://example.com/pricing", title: "Pricing" },
      { url: "https://example.com/about", title: "About" },
    ]);
  });
});
