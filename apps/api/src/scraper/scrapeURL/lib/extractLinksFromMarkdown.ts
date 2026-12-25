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
const REFERENCE_DEFINITION =
  /^[ \t]{0,3}\[([^\]\n]+)\]:[ \t]*(<[^>\n]+>|\S+)/gm;
const REFERENCE_LINK = /\[([^\]\n]+)\]\[([^\]\n]*)\]/g;
const REFERENCE_TITLE =
  /^[ \t]+(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\((?:\\.|[^()\\\r\n])*\))[ \t]*\r?$/;
const IMAGE_REFERENCE_SUFFIX = /\[([^[\]\n]*)\]/y;
const SHORTCUT_REFERENCE = /\[([^[\]\n]+)\](?!\[)/g;
const AUTOLINK = /<((?:https?:\/\/|mailto:)[^>\s]+)>/g;
const BARE_URL = /(?:^|[\s(<])(https?:\/\/[^\s<>"'`)\]]+)/g;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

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

function isEscapedAt(text: string, offset: number): boolean {
  let backslashes = 0;
  for (let i = offset - 1; i >= 0 && text[i] === "\\"; i--) {
    backslashes++;
  }
  return backslashes % 2 !== 0;
}

/** Mask balanced image alt text for the shortcut pass without changing the
 * earlier extraction passes. Merge nested spans before filling the mask so
 * even deeply nested images are scanned and marked only once. */
function markShortcutImageAltRanges(
  text: string,
  codeRanges: ReadonlyArray<TextRange>,
  refDefs: ReadonlyMap<string, unknown>,
  mask: Uint8Array,
): void {
  const openings: Array<number> = [];
  const images: Array<TextRange> = [];
  let codeIndex = 0;
  let nextInlineClose: number | null = null;
  for (let i = 0; i < text.length; i++) {
    while (codeIndex < codeRanges.length && codeRanges[codeIndex].end <= i) {
      codeIndex++;
    }
    const code = codeRanges[codeIndex];
    if (code && code.start <= i) {
      i = code.end - 1;
      continue;
    }
    if (text[i] === "\\") {
      i++;
      continue;
    }
    if (text[i] === "[") {
      openings.push(i);
      continue;
    }
    if (text[i] !== "]") {
      continue;
    }
    const opening = openings.pop();
    if (
      opening === undefined ||
      opening === 0 ||
      text[opening - 1] !== "!" ||
      isEscapedAt(text, opening - 1)
    ) {
      continue;
    }
    const end = i + 1;
    // Reuse the existing image parser's closing-parenthesis convention.
    // Cache the next close: increasing offsets never rescan the same suffix.
    if (
      text[end] === "(" &&
      (nextInlineClose === null ||
        (nextInlineClose >= 0 && nextInlineClose < end))
    ) {
      nextInlineClose = text.indexOf(")", end + 1);
    }
    const inline =
      text[end] === "(" && nextInlineClose !== null && nextInlineClose >= 0;
    IMAGE_REFERENCE_SUFFIX.lastIndex = end;
    const reference = IMAGE_REFERENCE_SUFFIX.exec(text);
    if (
      !inline &&
      (!reference?.[1] || !refDefs.has(normalizeRefKey(reference[1])))
    ) {
      continue;
    }
    while (images.length > 0 && images[images.length - 1].start >= opening) {
      images.pop();
    }
    images.push({ start: opening, end });
  }
  for (const image of images) {
    markRange(mask, image.start, image.end);
  }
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

  let shortcutMask: Uint8Array | undefined;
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
    // The definition matcher accepts the destination prefix. Its optional
    // single-line title is metadata, not visible shortcut-link text.
    const titleStart = start + match[0].length;
    const nextLine = body.indexOf("\n", titleStart);
    const lineEnd = nextLine === -1 ? body.length : nextLine;
    const remainder = body.slice(titleStart, lineEnd);
    if (REFERENCE_TITLE.test(remainder)) {
      shortcutMask ??= new Uint8Array(body.length);
      markRange(shortcutMask, titleStart, lineEnd);
    } else if (nextLine !== -1 && /^[ \t]*\r?$/.test(remainder)) {
      // A title can also be a complete quoted/parenthesized next line.
      // Do not consume following prose or span arbitrary multiline titles.
      const nextStart = nextLine + 1;
      const nextEnd = body.indexOf("\n", nextStart);
      const titleEnd = nextEnd === -1 ? body.length : nextEnd;
      if (REFERENCE_TITLE.test(" " + body.slice(nextStart, titleEnd))) {
        shortcutMask ??= new Uint8Array(body.length);
        markRange(shortcutMask, nextStart, titleEnd);
      }
    }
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

  if (refDefs.size > 0 && withoutFences.includes("![")) {
    shortcutMask ??= new Uint8Array(body.length);
    markShortcutImageAltRanges(withoutFences, codeRanges, refDefs, shortcutMask);
  }

  // Shortcut references have lower precedence than inline, full, and collapsed
  // reference links. Only match labels that are not already consumed.
  for (const match of body.matchAll(SHORTCUT_REFERENCE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (
      isInsideSortedRanges(start, codeRanges) ||
      consumedMask[start] === 1 ||
      shortcutMask?.[start] === 1
    ) {
      continue;
    }
    // Ignore images, escaped brackets, and immediately adjacent opening
    // brackets. An unused image-reference label must not become a shortcut.
    if (
      isEscapedAt(body, start) ||
      (start > 0 &&
        ((body[start - 1] === "!" && !isEscapedAt(body, start - 1)) ||
          body[start - 1] === "[" ||
          (body[start - 1] === "]" && consumedMask[start - 1] === 0)))
    ) {
      continue;
    }
    if (body[end] === "(") {
      continue;
    }
    const key = normalizeRefKey(match[1]);
    const def = refDefs.get(key);
    if (!def) {
      continue;
    }
    referencedKeys.add(key);
    markRange(consumedMask, start, end);
    positioned.push({
      index: start,
      url: def.url,
      text: cleanMarkdownLabel(match[1]),
    });
  }

  // Keep unreferenced definitions too so reference-only documents still emit
  // their URLs at the definition's source position.
  for (const [key, def] of refDefs) {
    if (!referencedKeys.has(key)) {
      positioned.push({ index: def.index, url: def.url, text: "" });
    }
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
