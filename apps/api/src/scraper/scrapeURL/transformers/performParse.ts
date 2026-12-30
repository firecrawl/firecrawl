import type { Document } from "../../../controllers/v2/types";
import type { Meta } from "..";
import { hasFormatOfType } from "../../../lib/format-utils";
import { executeParseRules } from "../lib/parseRules";

const PARSE_BUDGET_WARNING =
  "Parse rule evaluation reached the maximum node budget; results were truncated.";

/**
 * Transformer to deterministically extract structured data from filtered HTML
 * using declarative CSS rules.
 */
export function performParse(meta: Meta, document: Document): Document {
  const parseFormat = hasFormatOfType(meta.options.formats, "parse");

  if (!parseFormat) {
    return document;
  }

  if (document.html === undefined) {
    throw new Error(
      "html is undefined -- this transformer is being called out of order",
    );
  }

  const { parsed, truncated } = executeParseRules(
    document.html,
    parseFormat.rules,
  );
  document.parsed = parsed;

  if (truncated) {
    document.warning = document.warning
      ? `${document.warning} ${PARSE_BUDGET_WARNING}`
      : PARSE_BUDGET_WARNING;
  }

  meta.logger.debug("Extracted structured data with parse rules", {
    fieldsCount: Object.keys(document.parsed).length,
    truncated,
  });

  return document;
}
