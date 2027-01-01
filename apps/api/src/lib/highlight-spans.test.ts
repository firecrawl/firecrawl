import { lexer } from "marked";
import { parseMarkdownToSentences, assembleAnswer } from "./highlight-spans";

describe("parseMarkdownToSentences", () => {
  it("splits paragraphs into sentence spans and tags source", () => {
    const s = parseMarkdownToSentences("# Title\n\nFirst. Second.");
    expect(s).toEqual([
      { text: "Title", source: "heading", blockId: 0 },
      { text: "First.", source: "text", blockId: 1 },
      { text: "Second.", source: "text", blockId: 1 },
    ]);
  });

  it("emits a header span plus one span per table row, sharing a blockId", () => {
    const md =
      "| Size | Price |\n| --- | --- |\n| 128GB | $799 |\n| 256GB | $899 |";
    const s = parseMarkdownToSentences(md);
    expect(s).toEqual([
      { text: "Size | Price", source: "table", blockId: 0, isHeader: true },
      { text: "128GB | $799", source: "table", blockId: 0 },
      { text: "256GB | $899", source: "table", blockId: 0 },
    ]);
  });
});

describe("assembleAnswer", () => {
  it("rebuilds a table and auto-includes its header when only a row is selected", () => {
    const md =
      "| Size | Price |\n| --- | --- |\n| 128GB | $799 |\n| 256GB | $899 |";
    const sentences = parseMarkdownToSentences(md);
    // Select only the "256GB" row (index 2) — header (index 0) must be pulled in.
    const out = assembleAnswer(sentences, [2]);
    expect(out).toBe("| Size | Price |\n| --- | --- |\n| 256GB | $899 |");
  });

  it("merges same-block text spans back into one paragraph", () => {
    const sentences = parseMarkdownToSentences("Alpha. Beta. Gamma.");
    const out = assembleAnswer(sentences, [0, 2]);
    expect(out).toBe("Alpha. Gamma.");
  });

  it("rebuilds a fenced code block from consecutive code spans", () => {
    const md = "```js\nconst a = 1;\nconst b = 2;\n```";
    const sentences = parseMarkdownToSentences(md);
    const out = assembleAnswer(sentences, [0, 1]);
    expect(out).toBe("```js\nconst a = 1;\nconst b = 2;\n```");
  });

  it("returns empty string when nothing is selected", () => {
    const sentences = parseMarkdownToSentences("Alpha. Beta.");
    expect(assembleAnswer(sentences, [])).toBe("");
  });

  it("ignores out-of-range indices", () => {
    const sentences = parseMarkdownToSentences("Alpha.");
    expect(assembleAnswer(sentences, [5, -1])).toBe("");
  });
});

describe("parseMarkdownToSentences on pages marked cannot parse", () => {
  it("falls back to plain lines when a block overflows marked's stack", () => {
    const url = String.raw`https://example.com/a\_b2026-11-30`;
    const text = `First one. Second &amp; third.\n${url.repeat(300_000)}`;
    expect(() => lexer(text)).toThrow(RangeError);

    const s = parseMarkdownToSentences(text);
    expect(s).toHaveLength(3);
    expect(s[0]).toEqual({ text: "First one.", source: "text", blockId: 0 });
    expect(s[1]).toEqual({
      text: "Second & third.",
      source: "text",
      blockId: 0,
    });
    expect(s[2].blockId).toBe(1);
    expect(s[2].text === url.replace("\\", "").repeat(300_000)).toBe(true);
  });

  it("falls back to plain lines when blocks are nested too deep", () => {
    const s = parseMarkdownToSentences(`Intro.\n\n${">".repeat(20_000)} deep`);
    expect(s[0].text).toBe("Intro.");
    expect(s.at(-1)?.text).toContain("deep");
  });
});
