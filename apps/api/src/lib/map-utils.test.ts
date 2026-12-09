import { applyMapScope } from "./map-utils";

describe("applyMapScope", () => {
  it("keeps the canonical seed URL when baseUrl has a trailing slash", () => {
    const docs = [
      { url: "https://example.com/advanced/" },
      { url: "https://example.com/advanced/datetime/" },
      { url: "https://example.com/other/" },
    ];

    const result = applyMapScope(docs, "https://example.com/advanced/");

    expect(result.map(d => d.url)).toEqual([
      "https://example.com/advanced",
      "https://example.com/advanced/datetime",
    ]);
  });

  it("enforces path-segment boundaries when filtering by path", () => {
    const docs = [
      { url: "https://example.com/advanced" },
      { url: "https://example.com/advanced/guide" },
      { url: "https://example.com/advanced-guide" },
    ];

    const result = applyMapScope(docs, "https://example.com/advanced");

    expect(result.map(d => d.url)).toEqual([
      "https://example.com/advanced",
      "https://example.com/advanced/guide",
    ]);
  });

  it("strips fragments and deduplicates fragment variants", () => {
    const docs = [
      { url: "https://example.com/advanced/datetime/" },
      { url: "https://example.com/advanced/datetime/#section-1" },
    ];

    const result = applyMapScope(docs, "https://example.com/advanced/");

    expect(result.map(d => d.url)).toEqual([
      "https://example.com/advanced/datetime",
    ]);
  });
});
