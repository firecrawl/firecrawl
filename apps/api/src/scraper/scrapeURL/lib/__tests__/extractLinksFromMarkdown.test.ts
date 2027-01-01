import {
  extractLinksFromMarkdown,
  extractLinksWithTextFromMarkdown,
} from "../extractLinksFromMarkdown";

const baseUrl = "https://example.com/llms.txt";

describe("extractLinksFromMarkdown balanced parentheses", () => {
  it("keeps balanced parentheses in inline link destinations", () => {
    expect(
      extractLinksFromMarkdown(
        "[Mercury](https://en.wikipedia.org/wiki/Mercury_(planet))",
        baseUrl,
      ),
    ).toEqual(["https://en.wikipedia.org/wiki/Mercury_(planet)"]);
    expect(
      extractLinksFromMarkdown(
        '[Mercury](https://en.wikipedia.org/wiki/Mercury_(planet) "Planet")',
        baseUrl,
      ),
    ).toEqual(["https://en.wikipedia.org/wiki/Mercury_(planet)"]);
    expect(
      extractLinksFromMarkdown("[Mercury](/wiki/Mercury_(planet))", baseUrl),
    ).toEqual(["https://example.com/wiki/Mercury_(planet)"]);
  });

  it("keeps balanced parentheses in bare URLs", () => {
    expect(
      extractLinksFromMarkdown(
        "(see https://en.wikipedia.org/wiki/Mercury_(planet))",
        baseUrl,
      ),
    ).toEqual(["https://en.wikipedia.org/wiki/Mercury_(planet)"]);
  });

  it("still excludes the closing parenthesis of surrounding text", () => {
    expect(
      extractLinksFromMarkdown("(see https://example.com/guide)", baseUrl),
    ).toEqual(["https://example.com/guide"]);
    expect(
      extractLinksFromMarkdown(
        "[docs](https://example.com/guide) (updated)",
        baseUrl,
      ),
    ).toEqual(["https://example.com/guide"]);
  });

  it("keeps the alt text of an image-wrapped link with a parenthesised image file", () => {
    expect(
      extractLinksWithTextFromMarkdown(
        "[![Logo](img_(1).png)](https://example.com/)",
        baseUrl,
      ),
    ).toEqual([{ url: "https://example.com/", text: "Logo" }]);
  });

  it("keeps two levels of nested parentheses", () => {
    expect(
      extractLinksFromMarkdown(
        "[Mercury](https://en.wikipedia.org/wiki/Mercury_(planet_(moon)))",
        baseUrl,
      ),
    ).toEqual(["https://en.wikipedia.org/wiki/Mercury_(planet_(moon))"]);
    // The last ")" here belongs to the surrounding text, not the URL.
    expect(
      extractLinksFromMarkdown(
        "(see https://en.wikipedia.org/wiki/Mercury_(planet_(moon)))",
        baseUrl,
      ),
    ).toEqual(["https://en.wikipedia.org/wiki/Mercury_(planet_(moon))"]);
    expect(
      extractLinksWithTextFromMarkdown(
        "[![Logo](img_((1)).png)](https://example.com/)",
        baseUrl,
      ),
    ).toEqual([{ url: "https://example.com/", text: "Logo" }]);
  });

  it("accepts a quoted title that spans lines", () => {
    expect(
      extractLinksFromMarkdown(
        '[Mercury](https://en.wikipedia.org/wiki/Mercury_(planet) "line one\nline two")',
        baseUrl,
      ),
    ).toEqual(["https://en.wikipedia.org/wiki/Mercury_(planet)"]);
    // The image is consumed whole, so the URL in its alt text is not a link.
    expect(
      extractLinksFromMarkdown(
        '![https://alt.example.com](img.png "line one\nline two")',
        baseUrl,
      ),
    ).toEqual([]);
  });

  it("treats escaped parentheses as part of the destination", () => {
    expect(
      extractLinksFromMarkdown(
        String.raw`[x](https://example.com/a\(b)`,
        baseUrl,
      ),
    ).toEqual(["https://example.com/a(b"]);
    expect(
      extractLinksFromMarkdown(
        String.raw`[x](https://example.com/a\)b)`,
        baseUrl,
      ),
    ).toEqual(["https://example.com/a)b"]);
    expect(
      extractLinksFromMarkdown(
        String.raw`[x](https://example.com/a\(b\)c "ti\"tle")`,
        baseUrl,
      ),
    ).toEqual(["https://example.com/a(b)c"]);
    expect(
      extractLinksFromMarkdown(
        String.raw`[x](<https://example.com/a\(b>)`,
        baseUrl,
      ),
    ).toEqual(["https://example.com/a(b"]);
  });

  it("does not hang on an unclosed parenthesis after long text", () => {
    const longText = "a".repeat(100_000);
    const started = Date.now();
    expect(
      extractLinksFromMarkdown(`[x](/guide/${longText}(${longText}`, baseUrl),
    ).toEqual([]);
    expect(
      extractLinksFromMarkdown(`![x](/img/${longText}(${longText}`, baseUrl),
    ).toEqual([]);
    expect(
      extractLinksFromMarkdown(
        `https://example.com/guide(${longText}`,
        baseUrl,
      ),
    ).toEqual(["https://example.com/guide"]);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
