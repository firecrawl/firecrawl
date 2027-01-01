import { config } from "../../config";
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
    await expect(parseMarkdown(html, { layoutSpacing: true })).resolves.toBe(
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

  it("keeps legacy converter output when layoutSpacing is off", async () => {
    const off = { layoutSpacing: false };

    await expect(
      parseMarkdown(
        '<div><span>Version 4.2.3</span> <time datetime="2026-10-24">Oct 24</time></div>',
        off,
      ),
    ).resolves.toBe("Version 4.2.3Oct 24");

    await expect(
      parseMarkdown("<dl><dt>Seller</dt><dd>Bret Hardman</dd></dl>", off),
    ).resolves.toBe("SellerBret Hardman");

    await expect(parseMarkdown("<p>$319<sup>34</sup></p>", off)).resolves.toBe(
      "$31934",
    );

    if (config.HTML_TO_MARKDOWN_LAYOUT_SPACING !== true) {
      await expect(parseMarkdown("<p>$319<sup>34</sup></p>")).resolves.toBe(
        "$31934",
      );
    }
  });

  it("preserves HTML whitespace between inline elements and definition lists when layoutSpacing is enabled", async () => {
    const opt = { layoutSpacing: true };

    await expect(
      parseMarkdown(
        '<div><span>Version 4.2.3</span> <time datetime="2026-10-24">Oct 24</time></div>',
        opt,
      ),
    ).resolves.toBe("Version 4.2.3 Oct 24");

    await expect(
      parseMarkdown(
        "<dl><dt>Seller</dt><dd>Bret Hardman</dd><dt>Category</dt><dd>Productivity</dd></dl>",
        opt,
      ),
    ).resolves.toBe("Seller\nBret Hardman\n\nCategory\nProductivity");

    await expect(
      parseMarkdown(
        "<h1><span>hermit-abi</span> <small>v0.6.0</small></h1><div><span>44</span> <span>Versions published</span></div>",
        opt,
      ),
    ).resolves.toBe("# hermit-abi v0.6.0\n\n44 Versions published");

    await expect(
      parseMarkdown(
        "<span>License:</span><!--]--> <!--[-1--><span>cc-by-4.0</span>",
        opt,
      ),
    ).resolves.toBe("License: cc-by-4.0");

    await expect(
      parseMarkdown(
        "<bdi><strong>News Desk</strong></bdi> <span>@news@example.social</span>",
        opt,
      ),
    ).resolves.toBe("**News Desk** @news@example.social");
  });

  it("separates superscript price cents without altering exponents or footnotes when layoutSpacing is enabled", async () => {
    const opt = { layoutSpacing: true };

    await expect(parseMarkdown("<p>$319<sup>34</sup></p>", opt)).resolves.toBe(
      "$319.34",
    );
    await expect(
      parseMarkdown("<p><span>$</span><span>319</span><sup>34</sup></p>", opt),
    ).resolves.toBe("$319.34");
    await expect(
      parseMarkdown("<p>$319<span><sup>34</sup></span></p>", opt),
    ).resolves.toBe("$319.34");
    await expect(
      parseMarkdown(
        '<p>x<sup>2</sup>, 10<sup>6</sup>, 1<sup>st</sup>, $50<sup>1</sup>, $50<sup role="doc-noteref">12</sup>, $50<sup><a href="#fn12">12</a></sup>, $50<a href="#fn12"><sup>12</sup></a></p>',
        opt,
      ),
    ).resolves.toBe(
      "x2, 106, 1st, $501, $5012, $50[12](#fn12), $50 [12](#fn12)",
    );
  });

  it("preserves mid-word spans and punctuation attachment when layoutSpacing is enabled", async () => {
    await expect(
      parseMarkdown(
        '<p><span>un</span>believable <code>foo</code>.bar <a href="https://example.com">link</a>, <em>word</em>!</p>',
        { layoutSpacing: true },
      ),
    ).resolves.toBe(
      "unbelievable `foo`.bar [link](https://example.com), _word_!",
    );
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

  it("keeps an unterminated trailing tag verbatim", () => {
    expect(preserveWhitespaceOnlySpans("<span> </span>word <div <span")).toBe(
      " word <div <span",
    );
    expect(
      preserveWhitespaceOnlySpans('<span> </span>word <a title="unterminated'),
    ).toBe(' word <a title="unterminated');
  });
});
