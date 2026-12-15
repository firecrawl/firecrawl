import type { Document } from "../../../controllers/v2/types";
import type { Meta } from "..";
import { hasFormatOfType } from "../../../lib/format-utils";
import { extractEmails, extractPhoneNumbers } from "../lib/extractContacts";
import { isMarkdownContentType } from "../lib/extractLinksFromMarkdown";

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
    source = document.markdown ?? document.rawHtml ?? "";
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
