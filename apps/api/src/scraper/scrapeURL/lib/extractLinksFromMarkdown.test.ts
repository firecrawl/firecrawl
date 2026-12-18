import { describe, expect, it } from "vitest";
import {
  extractLinksFromMarkdown,
  extractLinksWithTextFromMarkdown,
  stripMarkdownCode,
} from "./extractLinksFromMarkdown";

const BASE = "https://example.com/docs/page";

describe("extractLinksFromMarkdown", () => {
  it("keeps ignoring links inside top-level fences", () => {
    const markdown = [
      "```md",
      "> ```",
      "> [hidden](https://inside.example/top)",
      "- ```",
      "https://inside.example/top-bare",
      "```",
      "[after](https://after.example/top)",
    ].join("\n");

    expect(extractLinksFromMarkdown(markdown, BASE)).toEqual([
      "https://after.example/top",
    ]);
  });

  describe("fenced code inside containers", () => {
    it("drops links inside a blockquoted fence and keeps the link after it", () => {
      const markdown = [
        "> ```js",
        "> [hidden](https://inside.example/quoted)",
        "> https://inside.example/quoted-bare",
        "> ```",
        "",
        "[after](https://after.example/quoted)",
      ].join("\n");

      expect(extractLinksFromMarkdown(markdown, BASE)).toEqual([
        "https://after.example/quoted",
      ]);
    });

    it("drops links inside a nested blockquote tilde fence and keeps the link after it", () => {
      const markdown = [
        ">> ~~~",
        ">> [hidden](https://inside.example/nested)",
        ">> https://inside.example/nested-bare",
        ">> ~~~",
        "",
        "[after](https://after.example/nested)",
      ].join("\n");

      expect(extractLinksFromMarkdown(markdown, BASE)).toEqual([
        "https://after.example/nested",
      ]);
    });

    it.each(["-", "*", "+"])(
      "drops links inside a %s list fence and keeps the link after it",
      marker => {
        const markdown = [
          `${marker} \`\`\``,
          "  [hidden](https://inside.example/ul)",
          "  https://inside.example/ul-bare",
          "  ```",
          "",
          "[after](https://after.example/ul)",
        ].join("\n");

        expect(extractLinksFromMarkdown(markdown, BASE)).toEqual([
          "https://after.example/ul",
        ]);
      },
    );

    it.each(["1.", "1)"])(
      "drops links inside a %s list fence and keeps the link after it",
      marker => {
        const markdown = [
          `${marker} \`\`\``,
          "   [hidden](https://inside.example/ol)",
          "   https://inside.example/ol-bare",
          "   ```",
          "",
          "[after](https://after.example/ol)",
        ].join("\n");

        expect(extractLinksFromMarkdown(markdown, BASE)).toEqual([
          "https://after.example/ol",
        ]);
      },
    );

    it("blanks fenced code nested in blockquotes", () => {
      const quoted = [
        "> ```js",
        '> const secret = "https://hidden.example/quoted";',
        "> ```",
        "visible",
      ].join("\n");
      const nested = [
        ">> ~~~",
        ">> https://hidden.example/nested",
        ">> ~~~",
        "kept",
      ].join("\n");

      expect(stripMarkdownCode(quoted)).not.toContain("hidden.example");
      expect(stripMarkdownCode(quoted)).toContain("visible");
      expect(stripMarkdownCode(nested)).not.toContain("hidden.example");
      expect(stripMarkdownCode(nested)).toContain("kept");
    });
  });

  describe("reference definitions inside blockquotes", () => {
    it("resolves a relative reference definition in a blockquote", () => {
      const markdown = ["See the [guide][g].", "", "> [g]: /guide"].join("\n");

      expect(extractLinksWithTextFromMarkdown(markdown, BASE)).toEqual([
        { url: "https://example.com/guide", text: "guide" },
      ]);
    });

    it("resolves an absolute reference definition in a blockquote", () => {
      const markdown = [
        "See the [guide][g].",
        "",
        "> [g]: https://cdn.example/guide",
      ].join("\n");

      expect(extractLinksWithTextFromMarkdown(markdown, BASE)).toEqual([
        { url: "https://cdn.example/guide", text: "guide" },
      ]);
    });

    it("resolves a relative reference definition in a nested blockquote", () => {
      const markdown = ["See the [guide][g].", "", "> > [g]: /nested"].join(
        "\n",
      );

      expect(extractLinksWithTextFromMarkdown(markdown, BASE)).toEqual([
        { url: "https://example.com/nested", text: "guide" },
      ]);
    });

    it("resolves an absolute reference definition in a nested blockquote", () => {
      const markdown = [
        "See the [guide][g].",
        "",
        "> > [g]: https://cdn.example/nested-guide",
      ].join("\n");

      expect(extractLinksWithTextFromMarkdown(markdown, BASE)).toEqual([
        { url: "https://cdn.example/nested-guide", text: "guide" },
      ]);
    });
  });
});
