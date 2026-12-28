import type { Meta } from "..";
import type { Document } from "../../../controllers/v2/types";

function stripEmbeddedImages(markdown: string): string {
  if (!markdown.includes(";base64,")) {
    return markdown;
  }

  // A link can wrap an image. Only strip the destination immediately after
  // the closing bracket of an image label, even when labels are nested.
  const imageLabels: boolean[] = [];
  const destination = /\(data:image\/[^(),\r\n]*;base64,[^)\r\n]*\)/y;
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
      destination.lastIndex = match.index + 1;
      if (destination.test(markdown)) {
        output +=
          markdown.slice(start, match.index + 1) + "(<Base64-Image-Removed>)";
        start = destination.lastIndex;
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
    document.markdown = stripEmbeddedImages(document.markdown);
  }
  return document;
}
