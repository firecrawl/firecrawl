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

const INLINE_CODE = /(`+)(?:(?!\1)[^\n])*\1/g;
const REFERENCE_DEFINITION =
  /^[ \t]{0,3}\[([^\]\n]+)\]:[ \t]*(<[^>\n]+>|\S+)/gm;
const REFERENCE_LINK = /\[([^\]\n]+)\]\[([^\]\n]*)\]/g;
const AUTOLINK = /<((?:https?:\/\/|mailto:)[^>\s]+)>/g;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

// A link destination may contain balanced parentheses (up to two levels of
// nesting, as in CommonMark), e.g. https://en.wikipedia.org/wiki/Mercury_(planet).
// Stopping at the first ")" truncates such URLs to ".../Mercury_(planet".
// This is scanned by hand instead of with a nested regex: a pattern such as
// (?:[^()\s]+|\(...*\))+ can partition a long run of text in exponentially
// many ways when the closing ")" is missing, so crafted Markdown could stall
// link extraction. The scanners below walk each candidate once, and quoted
// titles may span lines, as CommonMark allows.

interface ParsedBracketLink {
  start: number;
  end: number;
  label: string;
  destination: string;
}

interface ParsedBareUrl {
  start: number;
  end: number;
  url: string;
}

function isWhitespace(char: string | undefined): boolean {
  return char !== undefined && /\s/.test(char);
}

function skipWhitespace(text: string, index: number): number {
  let i = index;
  while (i < text.length && isWhitespace(text[i])) {
    i++;
  }
  return i;
}

function isAsciiPunctuation(char: string | undefined): boolean {
  return char !== undefined && /[!-/:-@\[-`{-~]/.test(char);
}

/** Length of a backslash escape at `index` ("\\("), or 0 if there is none. */
function escapeLength(text: string, index: number): number {
  return text[index] === "\\" && isAsciiPunctuation(text[index + 1]) ? 2 : 0;
}

function unescapeMarkdown(text: string): string {
  return text.replaceAll(/\\([!-/:-@\[-`{-~])/g, "$1");
}

/** Returns the index just past a quoted or parenthesised title, or null. */
function parseLinkTitle(text: string, index: number): number | null {
  const opener = text[index];
  if (opener === '"' || opener === "'") {
    let i = index + 1;
    while (i < text.length && text[i] !== opener) {
      i += escapeLength(text, i) || 1;
    }
    return i < text.length ? i + 1 : null;
  }
  if (opener === "(") {
    let i = index + 1;
    while (i < text.length && text[i] !== ")" && text[i] !== "(") {
      i += escapeLength(text, i) || 1;
    }
    return text[i] === ")" ? i + 1 : null;
  }
  return null;
}

/**
 * Parses "(destination)", "(destination \"title\")" and the angle-bracket
 * form, starting at the opening "(". Images may have an empty destination.
 */
function parseLinkDestination(
  text: string,
  openParen: number,
  allowEmpty: boolean,
): { destination: string; end: number } | null {
  let i = skipWhitespace(text, openParen + 1);

  // An image with only a title, e.g. ![alt]( "title").
  if (allowEmpty && (text[i] === '"' || text[i] === "'")) {
    const afterTitle = parseLinkTitle(text, i);
    if (afterTitle !== null) {
      const closing = skipWhitespace(text, afterTitle);
      if (text[closing] === ")") {
        return { destination: "", end: closing + 1 };
      }
    }
  }

  let destination: string;
  if (text[i] === "<") {
    let closing = i + 1;
    while (
      closing < text.length &&
      text[closing] !== ">" &&
      text[closing] !== "\n"
    ) {
      closing += escapeLength(text, closing) || 1;
    }
    if (text[closing] !== ">") {
      return null;
    }
    destination = "<" + unescapeMarkdown(text.slice(i + 1, closing)) + ">";
    i = closing + 1;
  } else {
    const start = i;
    let depth = 0;
    while (i < text.length) {
      const char = text[i];
      if (isWhitespace(char)) {
        break;
      }
      // An escaped delimiter ("\(", "\)") is part of the destination and
      // does not change the parenthesis depth.
      const escaped = escapeLength(text, i);
      if (escaped > 0) {
        i += escaped;
        continue;
      }
      if (char === "(") {
        depth++;
        if (depth > 2) {
          return null;
        }
      } else if (char === ")") {
        if (depth === 0) {
          break;
        }
        depth--;
      }
      i++;
    }
    if (depth !== 0) {
      return null;
    }
    destination = unescapeMarkdown(text.slice(start, i));
    if (destination === "" && !allowEmpty) {
      return null;
    }
  }

  const afterDestination = i;
  i = skipWhitespace(text, i);
  if (i > afterDestination && i < text.length && text[i] !== ")") {
    const afterTitle = parseLinkTitle(text, i);
    if (afterTitle === null) {
      return null;
    }
    i = skipWhitespace(text, afterTitle);
  }
  if (text[i] !== ")") {
    return null;
  }
  return { destination, end: i + 1 };
}

/** Yields inline links, or images when `isImage` is set, in source order. */
function* scanBracketLinks(
  text: string,
  isImage: boolean,
): Generator<ParsedBracketLink> {
  let pos = 0;
  let cachedCloseBracket = -1;
  while (pos < text.length) {
    const start = text.indexOf(isImage ? "![" : "[", pos);
    if (start === -1) {
      return;
    }
    const labelStart = start + (isImage ? 2 : 1);
    if (cachedCloseBracket < labelStart) {
      cachedCloseBracket = text.indexOf("]", labelStart);
    }
    const closeBracket = cachedCloseBracket;
    if (closeBracket === -1) {
      return;
    }
    const label = text.slice(labelStart, closeBracket);
    if (!isImage && label.includes("\n")) {
      // A link label stays on one line; a later "[" on the next line may
      // still start a link that ends at this same "]".
      pos = labelStart + label.lastIndexOf("\n") + 1;
      continue;
    }
    if (text[closeBracket + 1] !== "(") {
      pos = start + 1;
      continue;
    }
    const parsed = parseLinkDestination(text, closeBracket + 1, isImage);
    if (parsed === null) {
      pos = start + 1;
      continue;
    }
    yield { start, end: parsed.end, label, destination: parsed.destination };
    pos = parsed.end;
  }
}

/** Yields bare http(s) URLs, keeping balanced parentheses inside them. */
function* scanBareUrls(text: string): Generator<ParsedBareUrl> {
  let pos = 0;
  while (pos < text.length) {
    const http = text.indexOf("http://", pos);
    const https = text.indexOf("https://", pos);
    const start =
      http === -1 ? https : https === -1 ? http : Math.min(http, https);
    if (start === -1) {
      return;
    }
    if (start > 0 && !/[\s(<]/.test(text[start - 1])) {
      pos = start + 1;
      continue;
    }
    const schemeEnd = start + (text.startsWith("https://", start) ? 8 : 7);
    let i = schemeEnd;
    let depth = 0;
    let lastBalancedEnd = schemeEnd;
    while (i < text.length) {
      const char = text[i];
      if (char === "(") {
        if (depth === 2) {
          break;
        }
        depth++;
      } else if (char === ")") {
        if (depth === 0) {
          break;
        }
        depth--;
      } else if (isWhitespace(char) || "<>\"'`[]".includes(char)) {
        break;
      }
      i++;
      if (depth === 0) {
        lastBalancedEnd = i;
      }
    }
    // An unclosed "(" and everything after it is surrounding text, not URL.
    const urlEnd = depth === 0 ? i : lastBalancedEnd;
    if (urlEnd > schemeEnd) {
      yield { start, end: i, url: text.slice(start, urlEnd) };
    }
    pos = Math.max(i, start + 1);
  }
}

interface TextRange {
  start: number;
  end: number;
}

function stripFencedCode(text: string): string {
  const out: Array<string> = [];
  let fence: string | null = null;

  for (const line of text.split("\n")) {
    const match = line.match(/^[ \t]{0,3}(`{3,}|~{3,})/);

    if (fence !== null) {
      // A closing fence carries no info string, so anything trailing it means
      // the line is code rather than the end of the block.
      if (
        match &&
        match[1][0] === fence[0] &&
        match[1].length >= fence.length &&
        line.slice(match[0].length).trim() === ""
      ) {
        fence = null;
      }
      out.push("");
      continue;
    }

    if (match) {
      fence = match[1];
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
  let body = "";
  let cursor = 0;
  for (const image of scanBracketLinks(withoutFences, true)) {
    if (isInsideSortedRanges(image.start, codeRanges)) {
      continue;
    }
    markRange(consumedMask, image.start, image.end);
    body +=
      withoutFences.slice(cursor, image.start) +
      image.label +
      " ".repeat(image.end - image.start - image.label.length);
    cursor = image.end;
  }
  body += withoutFences.slice(cursor);

  const positioned: Array<PositionedLink> = [];

  for (const link of scanBracketLinks(body, false)) {
    const start = link.start;
    if (isInsideSortedRanges(start, codeRanges) || consumedMask[start] === 1) {
      continue;
    }
    const resolved = resolve(link.destination, baseUrl, false);
    if (!resolved) {
      continue;
    }
    markRange(consumedMask, start, link.end);
    positioned.push({
      index: start,
      url: resolved,
      text: cleanMarkdownLabel(link.label),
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

  for (const bareUrl of scanBareUrls(body)) {
    const urlOffset = bareUrl.start;
    if (
      isInsideSortedRanges(urlOffset, codeRanges) ||
      consumedMask[urlOffset] === 1
    ) {
      continue;
    }
    const resolved = resolve(bareUrl.url, baseUrl, true);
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
