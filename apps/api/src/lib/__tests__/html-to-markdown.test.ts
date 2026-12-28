import { config } from "../../config";
import { parseMarkdown } from "../html-to-markdown";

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

  it("should keep the indentation of code blocks after a list item with code", async () => {
    const html =
      "<div><ul><li>x<pre>- a</pre></li></ul><pre>jobs:\n  build:\n    steps: 1</pre></div>";
    await expect(parseMarkdown(html)).resolves.toBe(
      "- x\n\n```\n- a\n```\n\n\n```\njobs:\n  build:\n    steps: 1\n```",
    );
  });
});
