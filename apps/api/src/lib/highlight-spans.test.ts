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

  it("stays fast on megabytes of text on a single line, without losing any", () => {
    const line = "Use `code` and \\_escapes\\_ in {json: [1, 2]} here. ".repeat(
      20_000,
    );
    const start = performance.now();
    const s = parseMarkdownToSentences(`Intro.\n\n${line}`);
    expect(performance.now() - start).toBeLessThan(10_000);
    expect(s).toHaveLength(20_001);
    expect(new Set(s.slice(1).map(x => x.text))).toEqual(
      new Set(["Use code and _escapes_ in {json: [1, 2]} here."]),
    );
    expect(new Set(s.slice(1).map(x => x.blockId))).toEqual(new Set([1]));
  });

  it("keeps code spans whole when a long line is lexed in pieces", () => {
    const line = "Run `npm install some package with spaces` now ".repeat(2000);
    const text = parseMarkdownToSentences(line)
      .map(x => x.text)
      .join(" ");
    expect(text).not.toContain("`");
    expect(text.match(/npm install some package with spaces/g)).toHaveLength(
      2000,
    );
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
