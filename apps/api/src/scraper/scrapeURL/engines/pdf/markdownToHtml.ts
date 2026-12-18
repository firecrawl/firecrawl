import { lexer, parse, parser, type Token, type Tokens } from "marked";
import type { Logger } from "winston";

function renderTranslationWorksheet(markdown: string): string {
  const output: Token[] = [];
  let paragraphs: Tokens.Paragraph[] = [];
  const cell = (text: string, header: boolean, tokens: Token[] = []) => ({
    text,
    tokens,
    header,
    align: null,
  });
  const flush = () => {
    if (paragraphs.length === 0) return;

    const table: Tokens.Table = {
      type: "table",
      raw: paragraphs.map(paragraph => paragraph.raw).join(""),
      align: [null, null],
      header: ["Original", "Translation"].map(label =>
        cell(label, true, [{ type: "text", raw: label, text: label }]),
      ),
      rows: paragraphs.map(paragraph => [
        cell(paragraph.text, false, paragraph.tokens),
        cell("", false),
      ]),
    };
    output.push(table);
    paragraphs = [];
  };

  for (const token of lexer(markdown)) {
    if (token.type === "paragraph") {
      paragraphs.push(token as Tokens.Paragraph);
    } else if (token.type !== "space") {
      flush();
      output.push(token);
    }
  }
  flush();
  return parser(output);
}

export async function safeMarkdownToHtml(
  markdown: string,
  logger: Logger,
  scrapeId: string,
  options: { translationWorksheet?: boolean } = {},
): Promise<string> {
  try {
    if (options.translationWorksheet) {
      return renderTranslationWorksheet(markdown);
    }
    return await parse(markdown, { async: true });
  } catch (error: unknown) {
    logger.warn("marked.parse failed, falling back to <pre> wrapper", {
      error,
      scrapeId,
      markdownLength: markdown.length,
    });
    return `<pre>${markdown
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;")}</pre>`;
  }
}
