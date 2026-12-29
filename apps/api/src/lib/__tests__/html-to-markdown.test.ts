import {
  parseMarkdown,
  preserveWhitespaceOnlySpans,
} from "../html-to-markdown";

describe("parseMarkdown", () => {
  it("should correctly convert simple HTML to Markdown", async () => {
    const html = "<p>Hello, world!</p>";
    const expectedMarkdown = "Hello, world!";
    await expect(parseMarkdown(html)).resolves.toBe(expectedMarkdown);
  });

  it("should convert complex HTML with nested elements to Markdown", async () => {
    const html =
      "<div><p>Hello <strong>bold</strong> world!</p><ul><li>List item</li></ul></div>";
    const expectedMarkdown = "Hello **bold** world!\n\n- List item";
    await expect(parseMarkdown(html)).resolves.toBe(expectedMarkdown);
  });

  it("should keep spaces between per-word spans separated by gap spans", async () => {
    const html =
      '<p><span>Agents</span><span class="j-gap"> </span><span>interact</span>' +
      "<span> </span><span>with</span><span>\n</span><span>tools</span></p>";
    await expect(parseMarkdown(html)).resolves.toBe(
      "Agents interact with tools",
    );
  });

  it("should return empty string when input is empty", async () => {
    const html = "";
    const expectedMarkdown = "";
    await expect(parseMarkdown(html)).resolves.toBe(expectedMarkdown);
  });

  it("should handle null input gracefully", async () => {
    const html = null;
    const expectedMarkdown = "";
    await expect(parseMarkdown(html)).resolves.toBe(expectedMarkdown);
  });

  it("should handle various types of invalid HTML gracefully", async () => {
    const invalidHtmls = [
      { html: "<html><p>Unclosed tag", expected: "Unclosed tag" },
      {
        html: "<div><span>Missing closing div",
        expected: "Missing closing div",
      },
      {
        html: "<p><strong>Wrong nesting</em></strong></p>",
        expected: "**Wrong nesting**",
      },
      {
        html: '<a href="http://example.com">Link without closing tag',
        expected: "[Link without closing tag](http://example.com)",
      },
    ];

    for (const { html, expected } of invalidHtmls) {
      await expect(parseMarkdown(html)).resolves.toBe(expected);
    }
  });
});

describe("preserveWhitespaceOnlySpans", () => {
  it("turns whitespace-only spans into a plain space", () => {
    expect(
      preserveWhitespaceOnlySpans(
        '<span>Agents</span><span class="j-gap"> </span><span>interact</span>',
      ),
    ).toBe("<span>Agents</span> <span>interact</span>");
  });

  it("leaves spans with text and whitespace inside code untouched", () => {
    const html =
      "<p><span> word </span></p><pre><code><span>  </span>indented</code></pre>";
    expect(preserveWhitespaceOnlySpans(html)).toBe(html);
  });

  it("handles quoted attributes containing > or tag-shaped text", () => {
    expect(
      preserveWhitespaceOnlySpans(
        '<span>Agents</span><span data-note="a > b"> </span>' +
          "<span data-note='x > y'>\n</span><span>interact</span>",
      ),
    ).toBe("<span>Agents</span>  <span>interact</span>");
    const attr = '<div title="<span> </span>">text</div>';
    expect(preserveWhitespaceOnlySpans(attr + "<span> </span>")).toBe(
      attr + " ",
    );
  });

  it("leaves whitespace inside nested protected elements untouched", () => {
    const html =
      "<pre><code>line</code><span>  </span>tail</pre>" +
      "<pre><span> </span><code>x</code><span>\t</span></pre>" +
      "<span> </span>";
    expect(preserveWhitespaceOnlySpans(html)).toBe(
      html.slice(0, -"<span> </span>".length) + " ",
    );
  });

  it("collapses nested gap spans and keeps unclosed spans verbatim", () => {
    expect(preserveWhitespaceOnlySpans("<span><span> </span></span>word")).toBe(
      " word",
    );
    expect(preserveWhitespaceOnlySpans("<span> word")).toBe("<span> word");
  });
});
