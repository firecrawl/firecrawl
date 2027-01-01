import type { Meta } from "..";
import type { Document } from "../../../controllers/v2/types";

// Every alternative consumes what it scans, so the pass stays linear on pages
// that put megabytes of markdown on one line. The last one also takes an
// unclosed data URI, up to the end of its line, so it is never rescanned.
const regex = /[\r\n]|!\[|\]\(data:image\/[^(),\r\n]*;base64,[^)\r\n]*\)?/g;

export function stripBase64Images(markdown: string): string {
  let inImage = false;
  return markdown.replaceAll(regex, match => {
    if (match === "\n" || match === "\r") {
      inImage = false;
      return match;
    }
    if (match === "![") {
      inImage = true;
      return match;
    }
    if (!inImage || !match.endsWith(")")) {
      return match;
    }
    inImage = false;
    return "](<Base64-Image-Removed>)";
  });
}

export function removeBase64Images(meta: Meta, document: Document): Document {
  if (meta.options.removeBase64Images && document.markdown !== undefined) {
    document.markdown = stripBase64Images(document.markdown);
  }
  return document;
}
