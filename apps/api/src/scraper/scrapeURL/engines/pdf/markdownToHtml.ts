import { parse } from "marked";

/** The logging calls this converter makes. */
export type MarkdownLogger = {
  warn: (message: string, ...meta: Array<unknown>) => void;
};

export async function safeMarkdownToHtml(
  markdown: string,
  logger: MarkdownLogger,
  scrapeId: string,
): Promise<string> {
  try {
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
