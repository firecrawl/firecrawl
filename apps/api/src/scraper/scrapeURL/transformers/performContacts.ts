import type { Document } from "../../../controllers/v2/types";
import type { Meta } from "..";
import { hasFormatOfType } from "../../../lib/format-utils";
import { extractEmails, extractPhoneNumbers } from "../lib/extractContacts";
import { isMarkdownContentType } from "../lib/extractLinksFromMarkdown";

const HTML_DOC_PREFIX_RE = /^\s*(?:<!doctype\s+html|<html\b)/i;

/**
 * Transformer to deterministically extract deduplicated email addresses and
 * international/E.164 phone numbers from filtered page content.
 */
export function performContacts(meta: Meta, document: Document): Document {
  const wantsEmails = !!hasFormatOfType(meta.options.formats, "emails");
  const wantsPhoneNumbers = !!hasFormatOfType(
    meta.options.formats,
    "phoneNumbers",
  );

  if (!wantsEmails && !wantsPhoneNumbers) {
    return document;
  }

  const isMarkdown = isMarkdownContentType(document.metadata.contentType);
  let source: string;

  if (isMarkdown) {
    // For raw text/markdown HTTP responses, prefer rawHtml so HTML-to-markdown
    // conversion does not escape `_` (e.g. `john_doe@example.com`) or drop
    // `<email>` autolinks. For engines that deliver markdown natively alongside
    // a synthetic HTML wrapper in rawHtml, fall back to document.markdown.
    const rawHtml = document.rawHtml;
    source =
      rawHtml !== undefined && !HTML_DOC_PREFIX_RE.test(rawHtml)
        ? rawHtml
        : (document.markdown ?? rawHtml ?? "");
  } else if (document.html === undefined) {
    throw new Error(
      "html is undefined -- this transformer is being called out of order",
    );
  } else {
    source = document.html;
  }

  if (wantsEmails) {
    document.emails = extractEmails(source, document.metadata.contentType);
  }

  if (wantsPhoneNumbers) {
    document.phoneNumbers = extractPhoneNumbers(
      source,
      document.metadata.contentType,
    );
  }

  return document;
}
