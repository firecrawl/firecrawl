import { extractLinksWithTextFromMarkdown } from "./extractLinksFromMarkdown";

const baseUrl = "https://example.com/docs";

function extract(markdown: string) {
  return extractLinksWithTextFromMarkdown(markdown, baseUrl);
}

describe("Markdown shortcut reference links", () => {
  it("keeps the visible anchor text for a matching shortcut reference", () => {
    expect(extract("[Product guide]\n\n[Product guide]: /product")).toEqual([
      { url: "https://example.com/product", text: "Product guide" },
    ]);
  });

  it("emits shortcuts at their use position, not their definition", () => {
    expect(extract("[Guide]\n\n[Other](/other)\n\n[guide]: /guide")).toEqual([
      { url: "https://example.com/guide", text: "Guide" },
      { url: "https://example.com/other", text: "Other" },
    ]);
  });

  it("uses the existing formatting and reference-label normalization", () => {
    expect(
      extract("[**PRODUCT** guide]\n\n[**product** guide]: /guide"),
    ).toEqual([{ url: "https://example.com/guide", text: "PRODUCT guide" }]);
  });

  it.each(["Literal [no definition]", "Plain text without any link"])(
    "does not treat unmatched brackets as links: %s",
    markdown => {
      expect(extract(markdown)).toEqual([]);
    },
  );

  it.each(["[label][ref]", "[label][]"])(
    "preserves explicit and collapsed references: %s",
    link => {
      const definition = link.endsWith("[]")
        ? "[label]: /target"
        : "[ref]: /target";
      expect(extract(`${link}\n\n${definition}`)).toEqual([
        { url: "https://example.com/target", text: "label" },
      ]);
    },
  );

  it("keeps inline destinations ahead of shortcut definitions", () => {
    expect(extract("[ref](/inline)\n\n[ref]: /target")).toEqual([
      { url: "https://example.com/inline", text: "ref" },
      { url: "https://example.com/target", text: "" },
    ]);
  });

  it.each([
    "",
    "![ref]",
    "![image][ref]",
    "\\[ref]",
    "`[ref]`",
    "```\n[ref]\n```",
    "[ref][unknown]",
  ])("keeps definition-only URLs without inventing anchor text: %s", link => {
    expect(extract(`${link}\n\n[ref]: /target`)).toEqual([
      { url: "https://example.com/target", text: "" },
    ]);
  });

  it("recognizes an opening bracket after an escaped backslash", () => {
    expect(extract("\\\\[ref]\n\n[ref]: /target")).toEqual([
      { url: "https://example.com/target", text: "ref" },
    ]);
  });

  it("preserves first-use order and deduplicates destinations", () => {
    expect(
      extract(
        "https://example.com/guide [Other](/other) [Guide] [GUIDE]\n\n[guide]: /guide",
      ),
    ).toEqual([
      { url: "https://example.com/guide", text: "Guide" },
      { url: "https://example.com/other", text: "Other" },
    ]);
  });

  it("reuses the existing whitespace collapse and case folding", () => {
    expect(extract("[Product  guide]\n\n[product guide]: /product")).toEqual([
      { url: "https://example.com/product", text: "Product guide" },
    ]);
  });

  it("preserves first definition when duplicate labels exist", () => {
    expect(
      extract("[Guide] [Guide]\n\n[guide]: /first\n[guide]: /second"),
    ).toEqual([{ url: "https://example.com/first", text: "Guide" }]);
  });

});
