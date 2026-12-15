import { describe, expect, it } from "vitest";
import { extractLinksFromMarkdown } from "./extractLinksFromMarkdown";

const base = "https://example.com/llms.txt";

describe("extractLinksFromMarkdown", () => {
  it("extracts inline, reference, autolink, and bare links while ignoring images and code", () => {
    const markdown = [
      "# Docs",
      "",
      "- [Guide](/docs/guide)",
      "- ![Logo](https://example.com/logo.png)",
      "[ref]: https://example.com/ref",
      "<https://example.com/auto>",
      "See https://example.com/bare.",
      "Inline `https://example.com/in-code` should be ignored.",
      "```",
      "https://example.com/in-fence",
      "```",
    ].join("\n");

    expect(extractLinksFromMarkdown(markdown, base)).toEqual([
      "https://example.com/docs/guide",
      "https://example.com/ref",
      "https://example.com/auto",
      "https://example.com/bare",
    ]);
  });

  it("does not re-match inline links as bare URLs when they end with punctuation", () => {
    expect(
      extractLinksFromMarkdown("[docs](https://example.com/v1.)", base),
    ).toEqual(["https://example.com/v1."]);
  });

  it("does not extract URLs from inline link title text", () => {
    expect(
      extractLinksFromMarkdown(
        '[docs](https://example.com/guide "See https://other.example.com")',
        base,
      ),
    ).toEqual(["https://example.com/guide"]);
  });

  it("does not re-match autolinks or reference definitions as bare URLs", () => {
    const markdown = [
      "<https://example.com/a?>",
      "[ref]: https://example.com/foo.",
    ].join("\n");

    expect(extractLinksFromMarkdown(markdown, base)).toEqual([
      "https://example.com/foo.",
      "https://example.com/a?",
    ]);
  });

  it("extracts a bare URL next to an inline link and a genuine bare URL alone", () => {
    expect(
      extractLinksFromMarkdown(
        "see https://a.com and [x](https://b.com)",
        base,
      ),
    ).toEqual(["https://b.com/", "https://a.com/"]);

    expect(extractLinksFromMarkdown("Visit https://a.com/docs.", base)).toEqual(
      ["https://a.com/docs"],
    );
  });

  it("does not extract URLs from reference definition titles", () => {
    expect(
      extractLinksFromMarkdown(
        '[ref]: https://example.com/guide "See https://other.example.com"',
        base,
      ),
    ).toEqual(["https://example.com/guide"]);
  });

  it("preserves bare URLs after an unclosed '[' before a later inline link", () => {
    const markdown = [
      "[unclosed bracket",
      "See https://a.com",
      "[docs](https://b.com)",
    ].join("\n");

    expect(extractLinksFromMarkdown(markdown, base)).toEqual([
      "https://b.com/",
      "https://a.com/",
    ]);
  });

  it("does not extract URLs from parenthesized inline link titles", () => {
    expect(
      extractLinksFromMarkdown(
        "[docs](https://example.com/guide (See https://other.example.com))",
        base,
      ),
    ).toEqual(["https://example.com/guide"]);
  });

  it("preserves bare URLs after an unclosed '[' line before a reference definition", () => {
    const markdown = [
      "[prose note",
      "See https://a.com",
      "[ref]: https://b.com",
    ].join("\n");

    expect(extractLinksFromMarkdown(markdown, base)).toEqual([
      "https://b.com/",
      "https://a.com/",
    ]);
  });
});
