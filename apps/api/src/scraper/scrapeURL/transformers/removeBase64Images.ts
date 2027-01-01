import type { Meta } from "..";
import type { Document } from "../../../controllers/v2/types";

export function stripBase64Images(markdown: string): string {
  if (!markdown.includes(";base64,")) {
    return markdown;
  }

  // A link can wrap an image. Only strip the destination immediately after
  // the closing bracket of an image label, even when labels are nested.
  const imageLabels: boolean[] = [];

  // Markdown allows a single line ending around the destination and title.
  const space = /[ \t]*(?:(?:\r\n?|\n)[ \t]*)?/y;
  const payload = /data:image\/[^(),\r\n]*;base64,[\w+/=%-]*/y;
  const title =
    /"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\((?:[^()\\]|\\[\s\S])*\)/y;

  function skipSpace(index: number): number {
    space.lastIndex = index;
    space.test(markdown);
    return space.lastIndex;
  }

  let output = "";
  let start = 0;

  // Labels can span lines but not paragraphs. Count CRLF as one line break.
  const tokens = /\\[^\r\n]|!?\[|\]|(?:\n|\r(?!\n))[ \t]*[\r\n]/g;
  for (const match of markdown.matchAll(tokens)) {
    if (match.index < start) continue;
    const token = match[0];
    if (token[0] === "\n" || token[0] === "\r") {
      imageLabels.length = 0;
    } else if (token === "[" || token === "![") {
      imageLabels.push(token === "![");
    } else if (token === "]" && imageLabels.pop()) {
      if (markdown[match.index + 1] !== "(") continue;
      payload.lastIndex = skipSpace(match.index + 2);
      if (!payload.test(markdown)) continue;

      // An unfinished image must not borrow a later link's closing parenthesis.
      let end = skipSpace(payload.lastIndex);
      if (end > payload.lastIndex && markdown[end] !== ")") {
        title.lastIndex = end;
        const caption = title.exec(markdown);
        if (!caption || /(?:\n|\r(?!\n))[ \t]*[\r\n]/.test(caption[0])) {
          continue;
        }
        end = skipSpace(title.lastIndex);
      }
      if (markdown[end] === ")") {
        output +=
          markdown.slice(start, match.index + 1) + "(<Base64-Image-Removed>)";
        start = end + 1;
      }
    }
  }

  return output + markdown.slice(start);
}

export function removeBase64Images(
  meta: { options: Pick<Meta["options"], "removeBase64Images"> },
  document: Document,
): Document {
  if (meta.options.removeBase64Images && document.markdown !== undefined) {
    document.markdown = stripBase64Images(document.markdown);
  }
  return document;
}
