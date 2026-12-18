const MARKDOWN_CONTENT_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/x-markdown",
]);

/** Bodies served as text but authored as markdown, e.g. llms.txt. */
export function isMarkdownContentType(contentType?: string): boolean {
  if (!contentType) {
    return false;
  }
  // Media types are case-insensitive and may carry parameters ("; charset=").
  const mediaType = contentType.split(";")[0].trim().toLowerCase();
  return MARKDOWN_CONTENT_TYPES.has(mediaType);
}

const IMAGE = /!\[([^\]]*)\]\([^)]*\)/g;
const INLINE_CODE = /(`+)(?:(?!\1)[^\n])*\1/g;
const INLINE_LINK =
  /\[([^\]\n]*)\]\(\s*(<[^>\n]*>|[^)\s]+)(?:\s+["'][^"'\n]*["'])?\s*\)/g;
// Blockquote markers are container syntax, so `> [g]: /guide` and
// `> > [g]: https://example.com` are still reference definitions.
const REFERENCE_DEFINITION =
  /^(?:>[ \t]?)*[ \t]{0,3}\[([^\]\n]+)\]:[ \t]*(<[^>\n]+>|\S+)/gm;
const REFERENCE_LINK = /\[([^\]\n]+)\]\[([^\]\n]*)\]/g;
const AUTOLINK = /<((?:https?:\/\/|mailto:)[^>\s]+)>/g;
const BARE_URL = /(?:^|[\s(<])(https?:\/\/[^\s<>"'`)\]]+)/g;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;
const FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const BLOCKQUOTE_MARKER_RE = /^[ \t]{0,3}>[ \t]?/;
const LIST_MARKER_RE = /^(?:[-*+]|\d{1,9}[.)])[ \t]+/;

interface TextRange {
  start: number;
  end: number;
}

/**
 * Drops leading blockquote markers and one list-item marker so a fence can be
 * recognized inside those containers. `> ``` `, `>> ~~~`, `- ``` `, and
 * `1. ``` ` all reduce to the fence line. List markers are only recognized at
 * the start of the remaining line; an indented nested marker is left alone so
 * a fence we cannot close does not swallow the rest of the document.
 */
function stripContainerPrefix(line: string): string {
  let rest = line;

  for (;;) {
    const quote = BLOCKQUOTE_MARKER_RE.exec(rest);
    if (!quote) {
      break;
    }
    rest = rest.slice(quote[0].length);
  }

  const list = LIST_MARKER_RE.exec(rest);
  if (list) {
    rest = rest.slice(list[0].length);
  }

  return rest;
}

function stripFencedCode(text: string): string {
  const out: Array<string> = [];
  let fence: string | null = null;
  // Closing lines are prefix-stripped only when the opener was inside a
  // container. A top-level fence keeps the raw line, so a sample that itself
  // contains `> ``` ` or `- ``` ` is not closed early.
  let inContainer = false;

  for (const line of text.split("\n")) {
    let content = line;
    if (fence === null || inContainer) {
      content = stripContainerPrefix(line);
    }
    const match = content.match(FENCE_RE);

    if (fence !== null) {
      // A closing fence carries no info string, so anything trailing it means
      // the line is code rather than the end of the block.
      if (
        match &&
        match[1][0] === fence[0] &&
        match[1].length >= fence.length &&
        content.slice(match[0].length).trim() === ""
      ) {
        fence = null;
        inContainer = false;
      }
      out.push("");
      continue;
    }

    if (match) {
      fence = match[1];
      inContainer = content !== line;
      out.push("");
      continue;
    }

    out.push(line);
  }

  return out.join("\n");
}

/** Blanks out fenced blocks and inline code spans. */
export function stripMarkdownCode(text: string): string {
  return stripFencedCode(text)
    .split("\n")
    .map(line =>
      // Code spans are delimited by a run of backticks of matching length, so a
      // shorter run inside a longer span must not terminate it.
      line.replaceAll(INLINE_CODE, " "),
    )
    .join("\n");
}

function isInsideSortedRanges(
  offset: number,
  ranges: ReadonlyArray<TextRange>,
): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const range = ranges[mid];
    if (offset < range.start) {
      hi = mid - 1;
    } else if (offset >= range.end) {
      lo = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

function markRange(mask: Uint8Array, start: number, end: number): void {
  const clampedStart = Math.max(0, start);
  const clampedEnd = Math.min(mask.length, end);
  mask.fill(1, clampedStart, clampedEnd);
}

function normalizeRefKey(label: string): string {
  return label.replaceAll(/\s+/g, " ").trim().toLowerCase();
}

/** Converts a Markdown link label into clean visible plain text. */
function cleanMarkdownLabel(rawLabel: string): string {
  let text = rawLabel;
  // Keep inline code span contents while dropping surrounding backticks.
  text = text.replaceAll(/(`+)((?:(?!\1)[^\n])*)\1/g, "$2");
  // Unwrap nested formatting markers (bold, italic, strikethrough).
  let prev = "";
  while (prev !== text) {
    prev = text;
    text = text
      .replaceAll(/\*\*([^*\n]+)\*\*/g, "$1")
      .replaceAll(/__([^_\n]+)__/g, "$1")
      .replaceAll(/~~([^~\n]+)~~/g, "$1")
      .replaceAll(/(^|[^\w*])\*([^*\n]+)\*(?!\*)/g, "$1$2")
      .replaceAll(/(^|[^\w_])_([^_\n]+)_(?!_)/g, "$1$2");
  }
  // Unescape common Markdown backslash escapes.
  text = text.replaceAll(/\\([\\`*_{}[\]()#+\-.!~])/g, "$1");
  return text.replaceAll(/\s+/g, " ").trim();
}

function resolve(
  href: string,
  baseUrl: string,
  trimPunctuation: boolean,
): string | null {
  let candidate = href.trim();

  if (candidate.startsWith("<") && candidate.endsWith(">")) {
    candidate = candidate.slice(1, -1).trim();
  }
  // Only bare URLs pick up sentence punctuation; delimited destinations mean
  // every character the author wrote.
  if (trimPunctuation) {
    candidate = candidate.replace(TRAILING_PUNCTUATION, "");
  }

  if (candidate === "" || candidate.startsWith("#")) {
    return null;
  }

  try {
    return new URL(candidate, baseUrl).href;
  } catch {
    return null;
  }
}

export type LinkWithText = {
  url: string;
  text: string;
};

interface PositionedLink {
  index: number;
  url: string;
  text: string;
}

/** Extracts links with anchor text from a markdown or plaintext body, excluding images. */
export function extractLinksWithTextFromMarkdown(
  text: string,
  baseUrl: string,
): Array<LinkWithText> {
  const withoutFences = stripFencedCode(text);

  // Locate inline code spans on the fence-stripped body so we can ignore links
  // inside code spans while keeping code-span text inside link labels such as
  // "[`fetch()`](https://example.com)".
  const codeRanges: Array<TextRange> = [];
  for (const match of withoutFences.matchAll(INLINE_CODE)) {
    const start = match.index ?? 0;
    codeRanges.push({ start, end: start + match[0].length });
  }

  // O(1) offset mask tracking spans already consumed by images and
  // higher-precedence Markdown constructs so large documents stay strictly O(N)
  // and URLs inside image alt text are never extracted as standalone links.
  const consumedMask = new Uint8Array(withoutFences.length);

  // Blank image URLs outside code spans while preserving character offsets and
  // alt text so `[![Logo](img.png)](https://example.com)` keeps `"Logo"`, while
  // marking the image range in `consumedMask` so `![https://a.com](img.png)`
  // never emits `https://a.com` as a link.
  const body = withoutFences.replaceAll(
    IMAGE,
    (full: string, alt: string, offset: number) => {
      if (isInsideSortedRanges(offset, codeRanges)) {
        return full;
      }
      markRange(consumedMask, offset, offset + full.length);
      return alt + " ".repeat(full.length - alt.length);
    },
  );

  const positioned: Array<PositionedLink> = [];

  for (const match of body.matchAll(INLINE_LINK)) {
    const start = match.index ?? 0;
    if (isInsideSortedRanges(start, codeRanges) || consumedMask[start] === 1) {
      continue;
    }
    const resolved = resolve(match[2], baseUrl, false);
    if (!resolved) {
      continue;
    }
    markRange(consumedMask, start, start + match[0].length);
    positioned.push({
      index: start,
      url: resolved,
      text: cleanMarkdownLabel(match[1]),
    });
  }

  const refDefs = new Map<string, { url: string; index: number }>();
  for (const match of body.matchAll(REFERENCE_DEFINITION)) {
    const start = match.index ?? 0;
    if (isInsideSortedRanges(start, codeRanges) || consumedMask[start] === 1) {
      continue;
    }
    const resolved = resolve(match[2], baseUrl, false);
    if (!resolved) {
      continue;
    }
    markRange(consumedMask, start, start + match[0].length);
    const key = normalizeRefKey(match[1]);
    if (!refDefs.has(key)) {
      refDefs.set(key, { url: resolved, index: start });
    }
  }

  const referencedKeys = new Set<string>();
  for (const match of body.matchAll(REFERENCE_LINK)) {
    const start = match.index ?? 0;
    if (isInsideSortedRanges(start, codeRanges) || consumedMask[start] === 1) {
      continue;
    }
    if (start > 0 && body[start - 1] === "!") {
      continue;
    }
    const rawLabel = match[1];
    const rawRef = match[2].trim();
    const key = normalizeRefKey(rawRef.length > 0 ? rawRef : rawLabel);
    const def = refDefs.get(key);
    if (!def) {
      continue;
    }
    referencedKeys.add(key);
    markRange(consumedMask, start, start + match[0].length);
    positioned.push({
      index: start,
      url: def.url,
      text: cleanMarkdownLabel(rawLabel),
    });
  }

  // Keep unreferenced definitions too so reference-only documents still emit
  // their URLs at the definition's source position.
  for (const [key, def] of refDefs) {
    if (!referencedKeys.has(key)) {
      positioned.push({ index: def.index, url: def.url, text: "" });
    }
  }

  for (const match of body.matchAll(AUTOLINK)) {
    const start = match.index ?? 0;
    if (isInsideSortedRanges(start, codeRanges) || consumedMask[start] === 1) {
      continue;
    }
    const resolved = resolve(match[1], baseUrl, false);
    if (!resolved) {
      continue;
    }
    markRange(consumedMask, start, start + match[0].length);
    positioned.push({ index: start, url: resolved, text: "" });
  }

  for (const match of body.matchAll(BARE_URL)) {
    const fullStart = match.index ?? 0;
    const urlOffset = fullStart + (match[0].length - match[1].length);
    if (
      isInsideSortedRanges(urlOffset, codeRanges) ||
      consumedMask[urlOffset] === 1
    ) {
      continue;
    }
    const resolved = resolve(match[1], baseUrl, true);
    if (!resolved) {
      continue;
    }
    positioned.push({ index: urlOffset, url: resolved, text: "" });
  }

  positioned.sort((a, b) => a.index - b.index);

  const linksByUrl = new Map<string, string>();
  for (const item of positioned) {
    const existing = linksByUrl.get(item.url);
    if (existing === undefined) {
      linksByUrl.set(item.url, item.text);
    } else if (existing === "" && item.text !== "") {
      linksByUrl.set(item.url, item.text);
    }
  }

  return Array.from(linksByUrl, ([url, linkText]) => ({ url, text: linkText }));
}

/** Extracts links from a markdown or plaintext body, excluding images. */
export function extractLinksFromMarkdown(
  text: string,
  baseUrl: string,
): Array<string> {
  return extractLinksWithTextFromMarkdown(text, baseUrl).map(link => link.url);
}
