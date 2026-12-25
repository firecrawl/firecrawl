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

describe("Markdown shortcut reference precedence", () => {
  it("does not use brackets inside an angle autolink as shortcut text", () => {
    expect(extract("<https://example.com/[foo]>\n\n[foo]: /foo")).toEqual([
      { url: "https://example.com/[foo]", text: "" },
      { url: "https://example.com/foo", text: "" },
    ]);
  });

  it.each(['"[foo]"', "'[foo]'", "([foo])", '"escaped \\" [foo]"'])(
    "does not use brackets inside a definition title: %s",
    title => {
      expect(extract(`[foo]: /foo\n[ref]: /ref ${title}`)).toEqual([
        { url: "https://example.com/foo", text: "" },
        { url: "https://example.com/ref", text: "" },
      ]);
    },
  );

  it.each(['"[foo]"', "  '[foo]'", "([foo])"])(
    "does not use a complete next-line definition title: %s",
    title => {
      expect(extract(`[foo]: /foo\n[ref]: /ref\n${title}`)).toEqual([
        { url: "https://example.com/foo", text: "" },
        { url: "https://example.com/ref", text: "" },
      ]);
    },
  );

  it("keeps actual shortcut text on the line following a definition", () => {
    expect(extract("[foo]: /foo\n[ref]: /ref\nSee [foo]")).toEqual([
      { url: "https://example.com/ref", text: "" },
      { url: "https://example.com/foo", text: "foo" },
    ]);
  });

  it("keeps shortcut text when a title-looking next line has trailing prose", () => {
    expect(extract('[foo]: /foo\n[ref]: /ref\n"[foo]" is visible')).toEqual([
      { url: "https://example.com/ref", text: "" },
      { url: "https://example.com/foo", text: "foo" },
    ]);
  });

  it("does not use nested alt text from a reference image", () => {
    expect(
      extract("![Screenshot [v2]][image]\n\n[v2]: /target\n[image]: /logo.png"),
    ).toEqual([
      { url: "https://example.com/target", text: "" },
      { url: "https://example.com/logo.png", text: "" },
    ]);
  });

  it("does not use nested alt text from an inline image", () => {
    expect(extract("![Screenshot [v2]](/logo.png)\n\n[v2]: /target")).toEqual([
      { url: "https://example.com/target", text: "" },
    ]);
  });

  it("does not mask a following shortcut outside a balanced image", () => {
    expect(
      extract(
        "![Screenshot [v2]][image] [Visible]\n\n[v2]: /target\n[image]: /logo.png\n[visible]: /actual",
      ),
    ).toEqual([
      { url: "https://example.com/actual", text: "Visible" },
      { url: "https://example.com/target", text: "" },
      { url: "https://example.com/logo.png", text: "" },
    ]);
  });

  it.each([
    "Bracket [prefix [ref]]",
    "![unfinished [ref]",
    "![text [ref]][undefined]",
    "![text [ref]](unfinished",
  ])(
    "does not mask ordinary brackets or unresolved image-like text: %s",
    content => {
      expect(extract(`${content}\n\n[ref]: /target`)).toEqual([
        { url: "https://example.com/target", text: "ref" },
      ]);
    },
  );
});
