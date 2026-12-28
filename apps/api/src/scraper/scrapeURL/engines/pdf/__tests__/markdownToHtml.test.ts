import { createLogger } from "winston";
import type { MarkedOptions, parse as markedParse } from "marked";
import { safeMarkdownToHtml } from "../markdownToHtml";

type MarkedModule = {
  parse: typeof markedParse;
};

type ParseFn = (
  src: string,
  options?: MarkedOptions | null,
) => string | Promise<string>;

// Allow a single test to force marked.parse to throw. marked's ESM exports are
// read-only, so we mock the module with a passthrough that delegates to the real
// parse unless a test installs an override.
const markedOverride = vi.hoisted(() => ({
  parse: null as ParseFn | null,
}));
vi.mock("marked", async importOriginal => {
  const actual = await importOriginal<MarkedModule>();
  return {
    ...actual,
    parse: (src: string, options?: MarkedOptions | null) =>
      (markedOverride.parse ?? actual.parse)(src, options),
  };
});

const noopLogger = createLogger({ silent: true });

describe("safeMarkdownToHtml", () => {
  let warnSpy = vi.spyOn(noopLogger, "warn");

  beforeEach(() => {
    warnSpy = vi.spyOn(noopLogger, "warn");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("converts simple markdown to HTML", async () => {
    const html = await safeMarkdownToHtml("# Hello", noopLogger, "test-1");
    expect(html).toContain("<h1>");
    expect(html).toContain("Hello");
  });

  it("does not throw on pathologically deep or large markdown", async () => {
    // 50,000 nested blockquotes
    const deep = "> ".repeat(50_000) + "content";
    const htmlDeep = await safeMarkdownToHtml(deep, noopLogger, "test-deep");
    expect(typeof htmlDeep).toBe("string");
    expect(htmlDeep.length).toBeGreaterThan(0);

    // ~200KB markdown table
    const row = "| " + "cell | ".repeat(10) + "\n";
    const header = row + "| " + "--- | ".repeat(10) + "\n";
    const table = header + row.repeat(5000);
    expect(table.length).toBeGreaterThan(200_000);

    const htmlTable = await safeMarkdownToHtml(table, noopLogger, "test-table");
    expect(typeof htmlTable).toBe("string");
    expect(htmlTable.length).toBeGreaterThan(0);
  });

  it.each([
    ["short", 1],
    ["large", 200],
  ])("gives the same HTML as marked for %s blocks", async (_, repeats) => {
    const { parse } = await vi.importActual<MarkedModule>("marked");
    const texts = [
      "# A *title* with `code`",
      'See [docs](http://a.b/c_d "t"), [ref], [ref][Ref], ![i](x.png) <b>x</b>',
      String.raw`\*not em\* **bold _nested_** ***both*** a*b*c __x__ snake_case ~~gone~~ ~5`,
      "\\\u{1F600}*a* \u{1F600}**b** \\\\ `` a ` b `` www.x.com me@x.co &amp; <http://y.z>",
    ].map(text => `${text} `.repeat(repeats));
    const blocks = [
      "| a \\| b | *c* |\n| --- | :-: |\n| `x` | [y](z) |",
      "- one *two\n  three*\n  1. four  \n     five\n\n> quote **here**\n> ```js\n> a\n> ```",
      '[ref]: http://r.s "title"',
    ];
    const markdown = [...texts, ...blocks].join("\n\n");

    expect(await safeMarkdownToHtml(markdown, noopLogger, "test-same")).toBe(
      await parse(markdown, { async: true }),
    );
  });

  it("converts a megabyte of text with many tags, escapes and tildes in one block", async () => {
    const markdown = String.raw`a <b>c</b> \_d [e](f) ~5 `.repeat(50_000);
    const html = await safeMarkdownToHtml(markdown, noopLogger, "test-block");
    expect(html.match(/<b>c<\/b> _d <a href="f">e<\/a> ~5/g)).toHaveLength(
      50_000,
    );
  });

  it.each([
    ["table", "| a | b |\n| --- | --- |\n" + "| *c* | d |\n".repeat(100_000)],
    ["paragraph", "a <b>c</b> ".repeat(100_000)],
  ])("lets other work run while converting a large %s", async (_, markdown) => {
    let otherWorkRan = false;
    setImmediate(() => {
      otherWorkRan = true;
    });
    await safeMarkdownToHtml(markdown, noopLogger, "test-turns");
    expect(otherWorkRan).toBe(true);
  });

  it("falls back to escaped <pre> and logs a warning when marked.parse throws", async () => {
    markedOverride.parse = () => {
      throw new RangeError("Maximum call stack size exceeded");
    };

    try {
      const input = '<script>alert("xss")</script> & "quotes" \'apos\'';
      const html = await safeMarkdownToHtml(input, noopLogger, "test-escape");

      expect(html.startsWith("<pre>")).toBe(true);
      expect(html).toContain("&lt;script&gt;");
      expect(html).toContain("&amp;");
      expect(html).toContain("&quot;quotes&quot;");
      expect(html).toContain("&#39;apos&#39;");
      expect(html).not.toContain("<script>");

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("marked.parse failed"),
        expect.objectContaining({
          scrapeId: "test-escape",
          markdownLength: expect.any(Number),
        }),
      );
    } finally {
      markedOverride.parse = null;
    }
  });
});
