import {
  applyMapScope,
  getMapSubpathExactHostMode,
  prioritizeExactHost,
} from "./map-utils";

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

  it("prioritizes exact-host URLs ahead of sibling and child subdomains", () => {
    const docs = [
      { url: "https://es.example.com/changes/a" },
      { url: "https://example.com/changes/a" },
      { url: "https://ko.example.com/changes/b" },
      { url: "https://www.example.com/changes/b" },
      { url: "https://preview.docs.example.com/changes/c" },
    ];

    const result = applyMapScope(docs, "https://example.com/changes/");

    expect(result.map(d => d.url)).toEqual([
      "https://example.com/changes/a",
      "https://www.example.com/changes/b",
      "https://es.example.com/changes/a",
      "https://ko.example.com/changes/b",
      "https://preview.docs.example.com/changes/c",
    ]);
  });

  it("excludes cross-subdomain URLs on subpaths when enforceExactHostOnSubpath is true", () => {
    const docs = [
      { url: "https://es.example.com/changes/a" },
      { url: "https://example.com/changes/a" },
      { url: "https://ja.example.com/changes/b" },
      { url: "https://example.com/changes/b" },
    ];

    const result = applyMapScope(docs, "https://example.com/changes/", {
      includeSubdomains: true,
      enforceExactHostOnSubpath: true,
    });

    expect(result.map(d => d.url)).toEqual([
      "https://example.com/changes/a",
      "https://example.com/changes/b",
    ]);
  });

  it("keeps subdomains on root URLs even when enforceExactHostOnSubpath is true", () => {
    const docs = [
      { url: "https://docs.example.com/guide" },
      { url: "https://example.com/about" },
    ];

    const result = applyMapScope(docs, "https://example.com/", {
      includeSubdomains: true,
      enforceExactHostOnSubpath: true,
    });

    expect(result.map(d => d.url)).toEqual([
      "https://example.com/about",
      "https://docs.example.com/guide",
    ]);
  });

  it("keeps subdomains on subpath URLs when filterByPath is false", () => {
    const docs = [
      { url: "https://es.example.com/changes/a" },
      { url: "https://example.com/changes/a" },
    ];

    const result = applyMapScope(docs, "https://example.com/changes/", {
      includeSubdomains: true,
      filterByPath: false,
      enforceExactHostOnSubpath: true,
    });

    expect(result.map(d => d.url)).toEqual([
      "https://example.com/changes/a",
      "https://es.example.com/changes/a",
    ]);
  });

  it("rewrites only exact redirected original-host URLs to the canonical origin and deduplicates them", () => {
    const docs = [
      {
        url: "https://docs.polars.io/user-guide/transformations/",
        title: "Transformations",
      },
      { url: "https://docs.pola.rs/user-guide/transformations/" },
      { url: "docs.pola.rs/user-guide/transformations/joins" },
      { url: "https://docs.nanook.pola.rs/user-guide/transformations/other/" },
      { url: "https://docs.pola.rs/user-guide/installation/" },
    ];

    const result = applyMapScope(
      docs,
      "https://docs.polars.io/user-guide/transformations/",
      {
        hostRedirectAlias: {
          fromHostname: "docs.pola.rs",
          toOrigin: "https://docs.polars.io",
        },
      },
    );

    expect(result).toEqual([
      {
        url: "https://docs.polars.io/user-guide/transformations",
        title: "Transformations",
      },
      {
        url: "https://docs.polars.io/user-guide/transformations/joins",
      },
    ]);
  });
});

describe("prioritizeExactHost", () => {
  it("preserves order within exact-host and subdomain groups", () => {
    const docs = [
      { url: "https://v4.docs.example.com/guides/a" },
      { url: "https://docs.example.com/guides/1" },
      { url: "https://preview.docs.example.com/guides/b" },
      { url: "https://docs.example.com/guides/2" },
    ];

    expect(
      prioritizeExactHost(docs, "https://docs.example.com/guides/").map(
        d => d.url,
      ),
    ).toEqual([
      "https://docs.example.com/guides/1",
      "https://docs.example.com/guides/2",
      "https://v4.docs.example.com/guides/a",
      "https://preview.docs.example.com/guides/b",
    ]);
  });
});

describe("getMapSubpathExactHostMode", () => {
  it("defaults to shadow and parses valid values case-insensitively", () => {
    expect(getMapSubpathExactHostMode({})).toBe("shadow");
    expect(
      getMapSubpathExactHostMode({ MAP_SUBPATH_EXACT_HOST_MODE: "invalid" }),
    ).toBe("shadow");
    expect(
      getMapSubpathExactHostMode({ MAP_SUBPATH_EXACT_HOST_MODE: " OFF " }),
    ).toBe("off");
    expect(
      getMapSubpathExactHostMode({ MAP_SUBPATH_EXACT_HOST_MODE: "Shadow" }),
    ).toBe("shadow");
    expect(
      getMapSubpathExactHostMode({ MAP_SUBPATH_EXACT_HOST_MODE: "enforce" }),
    ).toBe("enforce");
  });
});
