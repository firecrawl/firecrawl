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
});
