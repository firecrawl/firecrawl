// The HTML pipeline rewrites <iframe> elements to <div data-original-tag="iframe">
// before includeTags / excludeTags run, so a selector that names the iframe type
// has to name that div instead.
//
// A quoted string, or the text argument of :contains() (quoted or not, so a `)`
// inside quotes does not end it early), is matched first and left alone, so
// [title="the iframe"] or :contains(an iframe) is not mistaken for a type
// selector. The iframe type can follow whitespace or a combinator (`>`,
// `+`, `~`, `,`) with or without spaces around it, or open a selector list inside
// :not(), :is(), :where(), :has() and :matches(). It must be followed by the end
// of the compound selector, so `iframe-wrapper` and `.iframe` are untouched.
const IFRAME_TYPE_SELECTOR =
  /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|:(?:-soup-)?i?contains(?:-own)?\((?:\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*|[^)]*)\))|(^|[\s,>+~]|(?<=:(?:not|is|where|has|matches)\())iframe(?=$|[\s.#[:,>+~)])/gi;

export function transformIframeSelector(selector: string): string {
  return selector.replaceAll(
    IFRAME_TYPE_SELECTOR,
    (match, quoted: string | undefined, prefix: string | undefined) =>
      quoted === undefined
        ? `${prefix ?? ""}div[data-original-tag="iframe"]`
        : match,
  );
}
