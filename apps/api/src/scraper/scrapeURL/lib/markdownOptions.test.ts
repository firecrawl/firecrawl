import { describe, expect, it } from "vitest";
import {
  applyMarkdownFormatOptions,
  isDirectMarkdownContentType,
  prefersMarkdownDirect,
  requiresMarkdownDirectOnly,
  withMarkdownNegotiationHeaders,
} from "./markdownOptions";

describe("markdownOptions", () => {
  describe("content-type & negotiation helpers", () => {
    it("detects direct markdown content types case-insensitively", () => {
      expect(isDirectMarkdownContentType("text/markdown")).toBe(true);
      expect(isDirectMarkdownContentType("TEXT/MARKDOWN; charset=utf-8")).toBe(
        true,
      );
      expect(isDirectMarkdownContentType("text/x-markdown")).toBe(true);
      expect(isDirectMarkdownContentType("text/plain")).toBe(false);
      expect(isDirectMarkdownContentType("text/html; charset=utf-8")).toBe(
        false,
      );
      expect(isDirectMarkdownContentType(undefined)).toBe(false);
    });

    it("computes sourcePreference predicates and Accept headers", () => {
      const directOnly = [
        {
          type: "markdown" as const,
          sourcePreference: ["markdown-direct" as const],
        },
      ];
      const directFirst = [
        {
          type: "markdown" as const,
          sourcePreference: [
            "markdown-direct" as const,
            "html-conversion" as const,
          ],
        },
      ];
      const htmlFirst = [
        {
          type: "markdown" as const,
          sourcePreference: [
            "html-conversion" as const,
            "markdown-direct" as const,
          ],
        },
      ];
      const htmlOnly = [
        {
          type: "markdown" as const,
          sourcePreference: ["html-conversion" as const],
        },
      ];

      expect(prefersMarkdownDirect(directOnly)).toBe(true);
      expect(requiresMarkdownDirectOnly(directOnly)).toBe(true);
      expect(withMarkdownNegotiationHeaders(undefined, directOnly)).toEqual({
        Accept: "text/markdown, text/x-markdown;q=0.9",
      });

      expect(prefersMarkdownDirect(directFirst)).toBe(true);
      expect(requiresMarkdownDirectOnly(directFirst)).toBe(false);
      expect(withMarkdownNegotiationHeaders(undefined, directFirst)).toEqual({
        Accept:
          "text/markdown, text/x-markdown;q=0.9, text/html;q=0.8, */*;q=0.5",
      });

      expect(prefersMarkdownDirect(htmlFirst)).toBe(false);
      expect(requiresMarkdownDirectOnly(htmlFirst)).toBe(false);
      expect(withMarkdownNegotiationHeaders(undefined, htmlFirst)).toEqual({
        Accept:
          "text/html, application/xhtml+xml;q=0.9, text/markdown;q=0.8, text/x-markdown;q=0.7, */*;q=0.5",
      });

      expect(prefersMarkdownDirect(htmlOnly)).toBe(false);
      expect(requiresMarkdownDirectOnly(htmlOnly)).toBe(false);
      expect(withMarkdownNegotiationHeaders(undefined, htmlOnly)).toEqual({
        Accept: "text/html, application/xhtml+xml;q=0.9, */*;q=0.8",
      });

      // Preserves caller-provided Accept header (case-insensitive)
      expect(
        withMarkdownNegotiationHeaders(
          { accept: "application/octet-stream" },
          directOnly,
        ),
      ).toEqual({ accept: "application/octet-stream" });

      // Leaves headers untouched when sourcePreference is unset
      expect(
        withMarkdownNegotiationHeaders({ "X-Test": "1" }, [
          { type: "markdown" },
        ]),
      ).toEqual({ "X-Test": "1" });
    });
  });

  describe("applyMarkdownFormatOptions", () => {
    it("returns markdown unchanged when includeLinks and includeImages are default/true", () => {
      const md =
        "See [Docs](https://example.com) and ![Logo](https://example.com/logo.png).";
      expect(applyMarkdownFormatOptions(md, {})).toBe(md);
      expect(
        applyMarkdownFormatOptions(md, {
          includeLinks: true,
          includeImages: true,
        }),
      ).toBe(md);
    });

    it("strips inline, reference, shortcut, balanced-paren, and autolinks while keeping visible text and images", () => {
      const md = [
        'Visit [Firecrawl](https://firecrawl.dev "Homepage") and [**Bold** link](https://en.wikipedia.org/wiki/Rust_(programming_language)).',
        "Angle link: [Space](<https://example.com/a b>).",
        "Reference: [Guide][g], collapsed [Docs][], shortcut [Blog].",
        "Autolink: <https://example.com/auto>, <mailto:hi@example.com>, and <user@example.com>.",
        "Image kept: ![Logo](https://example.com/logo.png) and ![RefImg][img].",
        "Linked image keeps image: [![Badge](https://example.com/badge.svg)](https://example.com/ci).",
        "",
        "[g]: https://example.com/guide",
        "[Docs]: https://example.com/docs",
        "[Blog]: https://example.com/blog",
        "[img]: https://example.com/ref.png",
      ].join("\n");

      const out = applyMarkdownFormatOptions(md, { includeLinks: false });

      expect(out).toContain("Visit Firecrawl and **Bold** link.");
      expect(out).toContain("Angle link: Space.");
      expect(out).toContain("Reference: Guide, collapsed Docs, shortcut Blog.");
      expect(out).toContain(
        "Autolink: https://example.com/auto, hi@example.com, and user@example.com.",
      );
      expect(out).toContain(
        "Image kept: ![Logo](https://example.com/logo.png) and ![RefImg][img].",
      );
      expect(out).toContain(
        "Linked image keeps image: ![Badge](https://example.com/badge.svg).",
      );
      expect(out).not.toContain("[g]:");
      expect(out).not.toContain("[Docs]:");
      expect(out).not.toContain("[Blog]:");
      // Image reference definition is still used by ![RefImg][img]
      expect(out).toContain("[img]: https://example.com/ref.png");
    });

    it("strips inline, reference, and linked images while keeping links intact", () => {
      const md = [
        "# Title",
        "",
        '![Hero](https://example.com/hero.png "Hero")',
        "",
        "Inline ![Icon](https://example.com/icon.png) text with [a link](https://example.com/page).",
        "Linked image only: [![Badge](https://example.com/badge.svg)](https://example.com/ci)",
        "Linked image with text: [![Logo](https://example.com/logo.png) Home](https://example.com)",
        "Ref image: ![Diagram][diag] and ref link: [Spec][spec].",
        "",
        "[diag]: https://example.com/diagram.png",
        "[spec]: https://example.com/spec",
      ].join("\n");

      const out = applyMarkdownFormatOptions(md, { includeImages: false });

      expect(out).not.toContain("hero.png");
      expect(out).not.toContain("icon.png");
      expect(out).not.toContain("badge.svg");
      expect(out).not.toContain("logo.png");
      expect(out).not.toContain("diagram.png");
      expect(out).not.toContain("[diag]:");
      expect(out).toContain("[a link](https://example.com/page)");
      expect(out).toContain(
        "Linked image with text: [Home](https://example.com)",
      );
      expect(out).toContain("[Spec][spec]");
      expect(out).toContain("[spec]: https://example.com/spec");
      expect(out).not.toContain("[](https://example.com/ci)");
    });

    it("strips both links and images cleanly when both are false", () => {
      const md =
        "[![Logo](https://example.com/logo.png) Home](https://example.com) — see [Guide](https://example.com/guide) ![pic](https://example.com/p.png)";
      const out = applyMarkdownFormatOptions(md, {
        includeLinks: false,
        includeImages: false,
      });
      expect(out).toBe("Home — see Guide");
    });

    it("strips CRLF reference-style links and images", () => {
      // CRLF input is split on LF, so each line still ends with CR.
      // Reference definitions must still match, and kept lines must keep that CR.
      expect(
        applyMarkdownFormatOptions(
          "See [site][ex]\r\n\r\n[ex]: https://example.com\r\n",
          { includeLinks: false },
        ),
      ).toBe("See site");

      expect(
        applyMarkdownFormatOptions(
          'See [site][ex]\r\n\r\n[ex]: https://example.com "Title"\r\n',
          { includeLinks: false },
        ),
      ).toBe("See site");

      expect(
        applyMarkdownFormatOptions(
          "See [site][ex]\r\n\r\n[ex]: <https://example.com>\r\n",
          { includeLinks: false },
        ),
      ).toBe("See site");

      expect(
        applyMarkdownFormatOptions(
          "See [site][ex]\r\n\r\n[ex]: https://example.com \r\n",
          { includeLinks: false },
        ),
      ).toBe("See site");

      expect(
        applyMarkdownFormatOptions(
          "![alt][img]\r\n\r\n[img]: https://example.com/a.png\r\n",
          { includeImages: false },
        ),
      ).toBe("");

      expect(
        applyMarkdownFormatOptions(
          '![alt][img]\r\n\r\n[img]: https://example.com/a.png "Pic"\r\n',
          { includeImages: false },
        ),
      ).toBe("");

      expect(
        applyMarkdownFormatOptions(
          "Pic ![alt][img] here\r\n\r\n[img]: <https://example.com/a.png>\r\n",
          { includeImages: false },
        ),
      ).toBe("Pic  here");

      expect(
        applyMarkdownFormatOptions(
          "See [site][ex]\r\n\r\n[ex]: https://example.com\r\n",
          { includeImages: false },
        ),
      ).toBe("See [site][ex]\r\n\n[ex]: https://example.com");

      expect(
        applyMarkdownFormatOptions(
          "![alt][img]\r\n\r\n[img]: https://example.com/a.png\r\n",
          { includeLinks: false },
        ),
      ).toBe("![alt][img]\r\n\n[img]: https://example.com/a.png");

      // A trailing CR must not keep a closing fence open, or hide the ref def after it.
      expect(
        applyMarkdownFormatOptions(
          '```md\r\n[keep](https://example.com)\r\n```\r\n\r\nSee [site][ex]\r\n\r\n[ex]: https://example.com "Title"\r\n',
          { includeLinks: false },
        ),
      ).toBe("```md\r\n[keep](https://example.com)\r\n```\r\n\nSee site");
    });

    it("does not alter links or images inside fenced code blocks or inline code spans", () => {
      const md = [
        "Inline `[keep](https://example.com)` and `![keep](img.png)`.",
        "",
        "```markdown",
        "[code-link](https://example.com)",
        "![code-img](https://example.com/img.png)",
        "```",
        "",
        "~~~md",
        "[tilde-link](https://example.com)",
        "~~~",
        "",
        "Outside [strip](https://example.com) and ![drop](https://example.com/drop.png).",
      ].join("\n");

      const out = applyMarkdownFormatOptions(md, {
        includeLinks: false,
        includeImages: false,
      });

      expect(out).toContain("`[keep](https://example.com)`");
      expect(out).toContain("`![keep](img.png)`");
      expect(out).toContain("[code-link](https://example.com)");
      expect(out).toContain("![code-img](https://example.com/img.png)");
      expect(out).toContain("[tilde-link](https://example.com)");
      expect(out).toContain("Outside strip and .");
    });

    it("preserves indented code blocks (including internal blank lines) and raw HTML untouched", () => {
      const indented = [
        "    const link = '[literal](https://example.com)';",
        "",
        "",
        "    const img = '![pic](https://example.com/a.png)';",
        "",
        "See [docs](https://example.com).",
      ].join("\n");
      expect(
        applyMarkdownFormatOptions(indented, {
          includeLinks: false,
          includeImages: false,
        }),
      ).toBe(
        [
          "    const link = '[literal](https://example.com)';",
          "",
          "",
          "    const img = '![pic](https://example.com/a.png)';",
          "",
          "See docs.",
        ].join("\n"),
      );

      const withHtml = [
        '<div data-label="[keep](https://example.com)">See [strip](https://example.com)</div>',
        "<!-- [comment](https://example.com) ![img](https://example.com/a.png) -->",
        "<script>const s = '[script-link](https://example.com)';</script>",
      ].join("\n");
      expect(
        applyMarkdownFormatOptions(withHtml, {
          includeLinks: false,
          includeImages: false,
        }),
      ).toBe(
        [
          '<div data-label="[keep](https://example.com)">See strip</div>',
          "<!-- [comment](https://example.com) ![img](https://example.com/a.png) -->",
          "<script>const s = '[script-link](https://example.com)';</script>",
        ].join("\n"),
      );

      // Blockquote-nested fenced code blocks and non-refdef lines with trailing text stay intact
      const quotedFenceAndInvalidRef = [
        "> ```md",
        "> [quoted-code](https://example.com)",
        "> ![quoted-img](https://example.com/a.png)",
        "> ```",
        "",
        "[not-a-ref]: https://example.com trailing literal text",
      ].join("\n");
      expect(
        applyMarkdownFormatOptions(quotedFenceAndInvalidRef, {
          includeLinks: false,
          includeImages: false,
        }),
      ).toBe(quotedFenceAndInvalidRef);

      const midLine =
        "Before [![Logo](https://example.com/logo.png) Home](https://example.com) after";
      expect(
        applyMarkdownFormatOptions(midLine, {
          includeLinks: false,
          includeImages: false,
        }),
      ).toBe("Before Home after");
    });

    it("stays linear-time on pathological unmatched and deeply nested delimiters", () => {
      const mismatchedBackticks = Array.from(
        { length: 500 },
        (_, i) => "`".repeat((i % 20) + 1) + "x".repeat(200),
      ).join(" ");
      const cases = [
        "[".repeat(50_000),
        "[a](".repeat(12_500),
        "[a](".repeat(12_500) + ")",
        mismatchedBackticks,
        "<".repeat(50_000),
        '[a](x "'.repeat(5000),
        "[a](x (".repeat(10_000) + ")",
        "[".repeat(10_000) + "a" + "](u)".repeat(10_000),
        "<script></script bad>".repeat(5000),
      ];

      for (const hostile of cases) {
        const start = performance.now();
        const result = applyMarkdownFormatOptions(hostile, {
          includeLinks: false,
          includeImages: false,
        });
        const elapsedMs = performance.now() - start;
        expect(typeof result).toBe("string");
        expect(elapsedMs).toBeLessThan(2000);
      }
    });
  });
});
