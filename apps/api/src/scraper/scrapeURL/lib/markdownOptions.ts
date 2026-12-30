import { hasFormatOfType } from "../../../lib/format-utils";
import type {
  FormatObject,
  MarkdownSource,
} from "../../../controllers/v2/types";

const DIRECT_MARKDOWN_MEDIA_TYPES = new Set([
  "text/markdown",
  "text/x-markdown",
]);

/**
 * Returns true when the Content-Type header declares published Markdown
 * (text/markdown or text/x-markdown), ignoring parameters and casing.
 */
export function isDirectMarkdownContentType(contentType?: string): boolean {
  if (!contentType) {
    return false;
  }
  const mediaType = contentType.split(";")[0]?.trim().toLowerCase();
  return mediaType !== undefined && DIRECT_MARKDOWN_MEDIA_TYPES.has(mediaType);
}

function getMarkdownSourcePreference(
  formats: ReadonlyArray<FormatObject> | undefined,
): ReadonlyArray<MarkdownSource> | undefined {
  const markdownFormat = hasFormatOfType(formats, "markdown");
  return markdownFormat?.sourcePreference;
}

export function prefersMarkdownDirect(
  formats: ReadonlyArray<FormatObject> | undefined,
): boolean {
  const pref = getMarkdownSourcePreference(formats);
  return pref !== undefined && pref[0] === "markdown-direct";
}

export function requiresMarkdownDirectOnly(
  formats: ReadonlyArray<FormatObject> | undefined,
): boolean {
  const pref = getMarkdownSourcePreference(formats);
  return (
    pref !== undefined &&
    pref.includes("markdown-direct") &&
    !pref.includes("html-conversion")
  );
}

export function isRawBase64Only(
  formats: ReadonlyArray<{ type: string }> | undefined,
): boolean {
  return (
    formats !== undefined &&
    formats.length > 0 &&
    formats.every(f => f.type === "rawBase64")
  );
}

function hasHeaderCaseInsensitive(
  headers: Record<string, string> | undefined,
  name: string,
): boolean {
  if (!headers) {
    return false;
  }
  const target = name.toLowerCase();
  return Object.keys(headers).some(k => k.toLowerCase() === target);
}

/**
 * Adds an Accept header for Markdown content negotiation when sourcePreference
 * requests it and the caller did not already specify an Accept header.
 */
export function withMarkdownNegotiationHeaders(
  headers: Record<string, string> | undefined,
  formats: ReadonlyArray<FormatObject> | undefined,
): Record<string, string> | undefined {
  const pref = getMarkdownSourcePreference(formats);
  if (!pref || pref.length === 0) {
    return headers;
  }
  if (hasHeaderCaseInsensitive(headers, "accept")) {
    return headers;
  }

  if (pref[0] === "markdown-direct") {
    const accept = requiresMarkdownDirectOnly(formats)
      ? "text/markdown, text/x-markdown;q=0.9"
      : "text/markdown, text/x-markdown;q=0.9, text/html;q=0.8, */*;q=0.5";
    return { ...(headers ?? {}), Accept: accept };
  }

  if (pref[0] === "html-conversion") {
    const accept = pref.includes("markdown-direct")
      ? "text/html, application/xhtml+xml;q=0.9, text/markdown;q=0.8, text/x-markdown;q=0.7, */*;q=0.5"
      : "text/html, application/xhtml+xml;q=0.9, */*;q=0.8";
    return {
      ...(headers ?? {}),
      Accept: accept,
    };
  }

  return headers;
}

// --- Markdown link & image filtering (strictly O(N)) ---

const AUTOLINK_STICKY_RE =
  /<(?:(?:https?:\/\/|mailto:)[^\s<>]+|[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*)>/iy;

function normalizeRefLabel(label: string): string {
  return label.trim().replaceAll(/\s+/g, " ").toLowerCase();
}

/**
 * `split("\n")` leaves a trailing CR on CRLF lines. Drop it for classification
 * only; callers that re-emit the line must keep the original text.
 */
function stripTrailingCR(line: string): string {
  return line.endsWith("\r") ? line.slice(0, -1) : line;
}

/**
 * Parses a single-line CommonMark link reference definition:
 * `[label]: destination ("optional title")?` with no trailing junk.
 * Returns the normalized reference label or null if invalid.
 */
function parseRefDefLine(rawLine: string): string | null {
  const line = stripTrailingCR(rawLine);
  const len = line.length;
  let i = 0;
  while (i < len && i < 3 && line[i] === " ") {
    i++;
  }
  if (i >= len || line[i] !== "[") {
    return null;
  }
  i++;
  const labelStart = i;
  while (i < len && line[i] !== "]") {
    if (line[i] === "\\" && i + 1 < len) {
      i += 2;
      continue;
    }
    if (line[i] === "[") {
      return null;
    }
    i++;
  }
  if (i >= len || line[i] !== "]" || line[i + 1] !== ":") {
    return null;
  }
  const rawLabel = line.slice(labelStart, i);
  const label = normalizeRefLabel(rawLabel);
  if (!label) {
    return null;
  }
  i += 2;

  while (i < len && (line[i] === " " || line[i] === "\t")) {
    i++;
  }
  if (i >= len) {
    return null;
  }

  // Destination: either <...> or non-whitespace without unescaped control chars
  if (line[i] === "<") {
    i++;
    let closed = false;
    while (i < len) {
      if (line[i] === "\\" && i + 1 < len) {
        i += 2;
        continue;
      }
      if (line[i] === "<") {
        return null;
      }
      if (line[i] === ">") {
        i++;
        closed = true;
        break;
      }
      i++;
    }
    if (!closed) {
      return null;
    }
  } else {
    const destStart = i;
    while (i < len && line[i] !== " " && line[i] !== "\t") {
      i++;
    }
    if (i === destStart) {
      return null;
    }
  }

  const wsStart = i;
  while (i < len && (line[i] === " " || line[i] === "\t")) {
    i++;
  }
  if (i === len) {
    return label;
  }
  // Optional title requires separating whitespace after destination.
  if (i === wsStart) {
    return null;
  }
  const quote = line[i];
  if (quote !== '"' && quote !== "'" && quote !== "(") {
    return null;
  }
  const closeQuote = quote === "(" ? ")" : quote;
  i++;
  let closedTitle = false;
  while (i < len) {
    if (line[i] === "\\" && i + 1 < len) {
      i += 2;
      continue;
    }
    if (quote === "(" && line[i] === "(") {
      return null;
    }
    if (line[i] === closeQuote) {
      i++;
      closedTitle = true;
      break;
    }
    i++;
  }
  if (!closedTitle) {
    return null;
  }
  while (i < len && (line[i] === " " || line[i] === "\t")) {
    i++;
  }
  return i === len ? label : null;
}

interface FenceState {
  char: "`" | "~";
  len: number;
  bqDepth: number;
}

function stripContainerPrefix(line: string) {
  let i = 0;
  let bqDepth = 0;

  // Strip repeated blockquote `>` markers and optional list item bullets/markers.
  for (;;) {
    let spaces = 0;
    while (i + spaces < line.length && spaces < 3 && line[i + spaces] === " ") {
      spaces++;
    }
    const pos = i + spaces;
    if (pos < line.length && line[pos] === ">") {
      bqDepth++;
      i = pos + 1;
      if (i < line.length && line[i] === " ") {
        i++;
      }
      continue;
    }
    // Unordered list item marker: `- `, `* `, `+ `
    if (
      pos + 1 < line.length &&
      (line[pos] === "-" || line[pos] === "*" || line[pos] === "+") &&
      (line[pos + 1] === " " || line[pos + 1] === "\t")
    ) {
      i = pos + 2;
      continue;
    }
    // Ordered list item marker: `1. ` or `1) `
    let digits = 0;
    while (
      pos + digits < line.length &&
      digits < 9 &&
      line.charCodeAt(pos + digits) >= 48 &&
      line.charCodeAt(pos + digits) <= 57
    ) {
      digits++;
    }
    if (
      digits > 0 &&
      pos + digits + 1 < line.length &&
      (line[pos + digits] === "." || line[pos + digits] === ")") &&
      (line[pos + digits + 1] === " " || line[pos + digits + 1] === "\t")
    ) {
      i = pos + digits + 2;
      continue;
    }
    break;
  }

  return { rest: line.slice(i), bqDepth };
}

function stripBlockquotes(line: string, maxDepth: number) {
  let i = 0;
  let stripped = 0;
  while (stripped < maxDepth) {
    let spaces = 0;
    while (i + spaces < line.length && spaces < 3 && line[i + spaces] === " ") {
      spaces++;
    }
    const pos = i + spaces;
    if (pos < line.length && line[pos] === ">") {
      stripped++;
      i = pos + 1;
      if (i < line.length && line[i] === " ") {
        i++;
      }
      continue;
    }
    break;
  }
  return { rest: line.slice(i), stripped };
}

function parseFenceOpen(rawLine: string): FenceState | null {
  const line = stripTrailingCR(rawLine);
  const { rest, bqDepth } = stripContainerPrefix(line);
  let i = 0;
  while (i < rest.length && i < 3 && rest[i] === " ") {
    i++;
  }
  const ch = rest[i];
  if (ch !== "`" && ch !== "~") {
    return null;
  }
  let len = 0;
  while (i + len < rest.length && rest[i + len] === ch) {
    len++;
  }
  if (len < 3) {
    return null;
  }
  // CommonMark: backtick fence info strings cannot contain backticks
  if (ch === "`" && rest.slice(i + len).includes("`")) {
    return null;
  }
  return { char: ch, len, bqDepth };
}

function isFenceClose(rawLine: string, fence: FenceState): boolean {
  const line = stripTrailingCR(rawLine);
  const { rest } =
    fence.bqDepth > 0 ? stripBlockquotes(line, fence.bqDepth) : { rest: line };
  // Allow optional list-continuation indentation before closing fence
  let i = 0;
  while (i < rest.length && rest[i] === " ") {
    i++;
  }
  let len = 0;
  while (i + len < rest.length && rest[i + len] === fence.char) {
    len++;
  }
  if (len < fence.len) {
    return false;
  }
  return rest.slice(i + len).trim() === "";
}

interface DelimiterIndex {
  codeSpanEnds: Map<number, number>;
  rawHtmlEnds: Map<number, number>;
  bracketMatches: Map<number, number>;
  /** Prefix count of `"!["` occurrences: `imageMarkerPrefix[end] - imageMarkerPrefix[start] > 0` in O(1). */
  imageMarkerPrefix: Int32Array;
  lastCloseParen: number;
  unclosedParens: Set<number>;
  unclosedTitleQuoteUntil: Record<string, number>;
}

const RAW_HTML_BLOCK_TAGS = new Set(["script", "style", "pre"]);

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isHtmlTagNameChar(code: number): boolean {
  return (
    isAsciiLetter(code) ||
    (code >= 48 && code <= 57) ||
    code === 45 || // -
    code === 58 // :
  );
}

interface RawHtmlScanState {
  lower: string;
  failedCommentUntil: number;
  failedTagUntil: number;
  failedRawBlockUntil: Record<string, number>;
}

/**
 * Scans a raw HTML comment, `<script>`/`<style>`/`<pre>` block, or inline HTML
 * tag starting at `start` (which must be `<`). Uses failure watermarks so
 * unmatched `<` / `<!--` sequences stay O(N).
 */
function scanRawHtml(
  text: string,
  start: number,
  scanState: RawHtmlScanState,
): number {
  const len = text.length;
  if (text[start] !== "<" || start + 1 >= len) {
    return -1;
  }

  // Never mistake a Markdown autolink for a raw HTML tag.
  AUTOLINK_STICKY_RE.lastIndex = start;
  if (AUTOLINK_STICKY_RE.test(text)) {
    return -1;
  }

  // HTML comment: <!-- ... -->
  if (text.startsWith("<!--", start)) {
    if (start < scanState.failedCommentUntil) {
      return -1;
    }
    const close = text.indexOf("-->", start + 4);
    if (close === -1) {
      scanState.failedCommentUntil = len;
      return -1;
    }
    return close + 3;
  }

  let i = start + 1;
  const isClosing = text[i] === "/";
  if (isClosing) {
    i++;
  }
  if (i >= len || !isAsciiLetter(text.charCodeAt(i))) {
    return -1;
  }
  const nameStart = i;
  while (i < len && isHtmlTagNameChar(text.charCodeAt(i))) {
    i++;
  }
  const tagName = text.slice(nameStart, i).toLowerCase();

  // After tag name must be whitespace, `/`, or `>`.
  if (i >= len) {
    return -1;
  }
  const afterName = text[i];
  if (
    afterName !== ">" &&
    afterName !== "/" &&
    afterName !== " " &&
    afterName !== "\t" &&
    afterName !== "\n" &&
    afterName !== "\r"
  ) {
    return -1;
  }

  if (start < scanState.failedTagUntil) {
    return -1;
  }

  // Scan attributes to closing `>`, respecting quoted attribute values.
  let quote = "";
  let tagEnd = -1;
  while (i < len) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) {
        quote = "";
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "<") {
      return -1;
    } else if (ch === ">") {
      tagEnd = i + 1;
      break;
    }
    i++;
  }
  if (tagEnd === -1) {
    scanState.failedTagUntil = len;
    return -1;
  }

  // For opening <script>, <style>, <pre>, consume through the matching closing tag.
  const isSelfClosing = text[tagEnd - 2] === "/";
  if (!isClosing && !isSelfClosing && RAW_HTML_BLOCK_TAGS.has(tagName)) {
    const failedUntil = scanState.failedRawBlockUntil[tagName] ?? -1;
    if (tagEnd < failedUntil) {
      return tagEnd;
    }
    const closeMarker = `</${tagName}`;
    let searchPos = tagEnd;
    while (searchPos < len) {
      const closeIdx = scanState.lower.indexOf(closeMarker, searchPos);
      if (closeIdx === -1) {
        scanState.failedRawBlockUntil[tagName] = len;
        return tagEnd;
      }
      const afterMarker = closeIdx + closeMarker.length;
      const gtIdx = text.indexOf(">", afterMarker);
      if (gtIdx !== -1 && text.slice(afterMarker, gtIdx).trim() === "") {
        return gtIdx + 1;
      }
      searchPos = afterMarker;
    }
    scanState.failedRawBlockUntil[tagName] = len;
  }

  return tagEnd;
}

/**
 * Precomputes inline code span end offsets, raw HTML spans, and matching
 * `[` -> `]` bracket offsets in linear time so untrusted inputs with
 * unmatched delimiters never trigger quadratic rescanning.
 */
function buildDelimiterIndex(text: string): DelimiterIndex {
  const runsByLen = new Map<number, Array<number>>();
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const start = i;
      while (i < text.length && text[i] === "`") {
        i++;
      }
      const len = i - start;
      let list = runsByLen.get(len);
      if (!list) {
        list = [];
        runsByLen.set(len, list);
      }
      list.push(start);
      continue;
    }
    i++;
  }

  // Match code spans, raw HTML spans, and brackets left-to-right in O(N).
  const cursorByLen = new Map<number, number>();
  const codeSpanEnds = new Map<number, number>();
  const rawHtmlEnds = new Map<number, number>();
  const bracketMatches = new Map<number, number>();
  const bracketStack: Array<number> = [];
  const rawHtmlScan: RawHtmlScanState = {
    lower: text.includes("<") ? text.toLowerCase() : "",
    failedCommentUntil: -1,
    failedTagUntil: -1,
    failedRawBlockUntil: {},
  };

  i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const start = i;
      while (i < text.length && text[i] === "`") {
        i++;
      }
      const len = i - start;
      const list = runsByLen.get(len);
      if (list) {
        let cursor = cursorByLen.get(len) ?? 0;
        while (cursor < list.length && list[cursor] <= start) {
          cursor++;
        }
        cursorByLen.set(len, cursor);
        if (cursor < list.length) {
          const closeStart = list[cursor];
          const spanEnd = closeStart + len;
          codeSpanEnds.set(start, spanEnd);
          cursorByLen.set(len, cursor + 1);
          i = spanEnd;
          continue;
        }
      }
      continue;
    }
    if (ch === "<") {
      const htmlEnd = scanRawHtml(text, i, rawHtmlScan);
      if (htmlEnd !== -1) {
        rawHtmlEnds.set(i, htmlEnd);
        i = htmlEnd;
        continue;
      }
    }
    if (ch === "[") {
      bracketStack.push(i);
    } else if (ch === "]") {
      const open = bracketStack.pop();
      if (open !== undefined) {
        bracketMatches.set(open, i);
      }
    }
    i++;
  }

  const imageMarkerPrefix = new Int32Array(text.length + 1);
  for (let p = 0; p < text.length; p++) {
    imageMarkerPrefix[p + 1] =
      imageMarkerPrefix[p] +
      (text[p] === "!" && p + 1 < text.length && text[p + 1] === "[" ? 1 : 0);
  }

  return {
    codeSpanEnds,
    rawHtmlEnds,
    bracketMatches,
    imageMarkerPrefix,
    lastCloseParen: text.lastIndexOf(")"),
    unclosedParens: new Set(),
    unclosedTitleQuoteUntil: {},
  };
}

function skipWsNoBlankLine(text: string, idx: number, end: number): number {
  let i = idx;
  let sawNewline = false;
  while (i < end) {
    const ch = text[i];
    if (ch === " " || ch === "\t" || ch === "\r") {
      i++;
      continue;
    }
    if (ch === "\n") {
      if (sawNewline) {
        return -1;
      }
      sawNewline = true;
      i++;
      continue;
    }
    break;
  }
  return i;
}

/**
 * Parses a CommonMark inline link/image destination `(... "optional title")`
 * starting at `openParenIdx` (which must point to `(`), bounded by `end`.
 * Uses memoized failure watermarks so repeated unclosed delimiters stay O(N).
 */
function parseInlineDestination(
  text: string,
  openParenIdx: number,
  end: number,
  index: DelimiterIndex,
): number {
  if (
    text[openParenIdx] !== "(" ||
    openParenIdx >= index.lastCloseParen ||
    index.unclosedParens.has(openParenIdx)
  ) {
    return -1;
  }

  let i = skipWsNoBlankLine(text, openParenIdx + 1, end);
  if (i === -1 || i >= end) {
    return -1;
  }
  if (text[i] === ")") {
    return i + 1;
  }

  if (text[i] === "<") {
    i++;
    let closedAngle = false;
    while (i < end) {
      if (text[i] === "\\" && i + 1 < end) {
        i += 2;
        continue;
      }
      if (text[i] === "\n" || text[i] === "<") {
        return -1;
      }
      if (text[i] === ">") {
        i++;
        closedAngle = true;
        break;
      }
      i++;
    }
    if (!closedAngle) {
      return -1;
    }
  } else {
    const openStack: Array<number> = [openParenIdx];
    while (i < end) {
      const ch = text[i];
      if (ch === "\\" && i + 1 < end) {
        i += 2;
        continue;
      }
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
        break;
      }
      if (ch === "(") {
        openStack.push(i);
      } else if (ch === ")") {
        openStack.pop();
        if (openStack.length === 0) {
          return i + 1;
        }
      }
      i++;
    }
    if (openStack.length > 1) {
      for (const pos of openStack) {
        index.unclosedParens.add(pos);
      }
      return -1;
    }
  }

  i = skipWsNoBlankLine(text, i, end);
  if (i === -1 || i >= end) {
    return -1;
  }
  if (text[i] === ")") {
    return i + 1;
  }

  // Optional title: "...", '...', or (...)
  const quote = text[i];
  if (quote === '"' || quote === "'" || quote === "(") {
    const failedUntil = index.unclosedTitleQuoteUntil[quote];
    if (failedUntil !== undefined && i < failedUntil) {
      return -1;
    }
    const closeQuote = quote === "(" ? ")" : quote;
    i++;
    let closedTitle = false;
    let prevWasNewline = false;
    while (i < end) {
      const ch = text[i];
      if (ch === "\\" && i + 1 < end) {
        prevWasNewline = false;
        i += 2;
        continue;
      }
      // CommonMark forbids unescaped '(' inside parenthesized link titles.
      if (quote === "(" && ch === "(") {
        return -1;
      }
      if (ch === "\n") {
        if (prevWasNewline) {
          break;
        }
        prevWasNewline = true;
        i++;
        continue;
      }
      if (ch !== " " && ch !== "\t" && ch !== "\r") {
        prevWasNewline = false;
      }
      if (ch === closeQuote) {
        i++;
        closedTitle = true;
        break;
      }
      i++;
    }
    if (!closedTitle) {
      if (failedUntil === undefined || i > failedUntil) {
        index.unclosedTitleQuoteUntil[quote] = i;
      }
      return -1;
    }
    i = skipWsNoBlankLine(text, i, end);
    if (i !== -1 && i < end && text[i] === ")") {
      return i + 1;
    }
  }

  return -1;
}

interface TransformState {
  stripLinks: boolean;
  stripImages: boolean;
  definedRefs: ReadonlySet<string>;
  usedRefs: Set<string>;
  strippedRefs: Set<string>;
}

interface LinkFrame {
  resumeAt: number;
  parentEnd: number;
  parentOut: string;
  hadImageSyntax: boolean;
  stripLinks: boolean;
  suffix: string;
  refKey?: string;
}

function hasImageMarkerInRange(
  index: DelimiterIndex,
  start: number,
  end: number,
): boolean {
  if (end - start < 2) {
    return false;
  }
  // An image marker starting at `end - 1` has its `[` outside `[start, end)`.
  return index.imageMarkerPrefix[end - 1] - index.imageMarkerPrefix[start] > 0;
}

function transformInlineIterative(
  segment: string,
  index: DelimiterIndex,
  state: TransformState,
): string {
  const frames: Array<LinkFrame> = [];
  let out = "";
  let i = 0;
  let end = segment.length;

  for (;;) {
    while (i < end) {
      const ch = segment[i];

      // Escaped character
      if (ch === "\\" && i + 1 < end) {
        out += segment.slice(i, i + 2);
        i += 2;
        continue;
      }

      // Inline code span
      if (ch === "`") {
        const codeEnd = index.codeSpanEnds.get(i);
        if (codeEnd !== undefined && codeEnd <= end) {
          out += segment.slice(i, codeEnd);
          i = codeEnd;
          continue;
        }
        out += ch;
        i++;
        continue;
      }

      // Autolink: <https://...> or <mailto:...>
      if (ch === "<") {
        if (state.stripLinks) {
          AUTOLINK_STICKY_RE.lastIndex = i;
          const match = AUTOLINK_STICKY_RE.exec(segment);
          if (match && i + match[0].length <= end) {
            const inner = match[0].slice(1, -1);
            out += inner.toLowerCase().startsWith("mailto:")
              ? inner.slice("mailto:".length)
              : inner;
            i += match[0].length;
            continue;
          }
        }
        // Raw HTML comment, <script>/<style>/<pre> block, or inline HTML tag
        const htmlEnd = index.rawHtmlEnds.get(i);
        if (htmlEnd !== undefined && htmlEnd <= end) {
          out += segment.slice(i, htmlEnd);
          i = htmlEnd;
          continue;
        }
      }

      // Image: ![alt](...) or ![alt][ref] or ![alt][] or ![ref]
      if (ch === "!" && i + 1 < end && segment[i + 1] === "[") {
        const closeBracket = index.bracketMatches.get(i + 1);
        if (closeBracket !== undefined && closeBracket < end) {
          const nextIdx = closeBracket + 1;

          // Inline image: ![alt](dest)
          if (nextIdx < end && segment[nextIdx] === "(") {
            const destEnd = parseInlineDestination(
              segment,
              nextIdx,
              end,
              index,
            );
            if (destEnd !== -1) {
              if (!state.stripImages) {
                out += segment.slice(i, destEnd);
              }
              i = destEnd;
              continue;
            }
          }

          // Reference image: ![alt][ref] or ![alt][]
          if (nextIdx < end && segment[nextIdx] === "[") {
            const refClose = index.bracketMatches.get(nextIdx);
            if (refClose !== undefined && refClose < end) {
              const rawRef = segment.slice(nextIdx + 1, refClose);
              const refKey = normalizeRefLabel(
                rawRef.length > 0 ? rawRef : segment.slice(i + 2, closeBracket),
              );
              if (state.definedRefs.has(refKey)) {
                if (state.stripImages) {
                  state.strippedRefs.add(refKey);
                } else {
                  state.usedRefs.add(refKey);
                  out += segment.slice(i, refClose + 1);
                }
                i = refClose + 1;
                continue;
              }
            }
          }

          // Shortcut reference image: ![ref]
          if (
            state.definedRefs.size > 0 &&
            (nextIdx >= end ||
              (segment[nextIdx] !== "(" && segment[nextIdx] !== "["))
          ) {
            const shortcutKey = normalizeRefLabel(
              segment.slice(i + 2, closeBracket),
            );
            if (shortcutKey.length > 0 && state.definedRefs.has(shortcutKey)) {
              if (state.stripImages) {
                state.strippedRefs.add(shortcutKey);
              } else {
                state.usedRefs.add(shortcutKey);
                out += segment.slice(i, closeBracket + 1);
              }
              i = closeBracket + 1;
              continue;
            }
          }
        }

        out += ch;
        i++;
        continue;
      }

      // Link: [text](...) or [text][ref] or [text][] or [ref]
      if (ch === "[") {
        const closeBracket = index.bracketMatches.get(i);
        if (closeBracket !== undefined && closeBracket < end) {
          const nextIdx = closeBracket + 1;
          const hadImageSyntax =
            state.stripImages &&
            hasImageMarkerInRange(index, i + 1, closeBracket);

          // Inline link: [text](dest)
          if (nextIdx < end && segment[nextIdx] === "(") {
            const destEnd = parseInlineDestination(
              segment,
              nextIdx,
              end,
              index,
            );
            if (destEnd !== -1) {
              frames.push({
                resumeAt: destEnd,
                parentEnd: end,
                parentOut: out,
                hadImageSyntax,
                stripLinks: state.stripLinks,
                suffix: segment.slice(nextIdx, destEnd),
              });
              out = "";
              i = i + 1;
              end = closeBracket;
              continue;
            }
          }

          // Reference link: [text][ref] or [text][]
          if (
            state.definedRefs.size > 0 &&
            nextIdx < end &&
            segment[nextIdx] === "["
          ) {
            const refClose = index.bracketMatches.get(nextIdx);
            if (refClose !== undefined && refClose < end) {
              const rawRef = segment.slice(nextIdx + 1, refClose);
              const refKey = normalizeRefLabel(
                rawRef.length > 0 ? rawRef : segment.slice(i + 1, closeBracket),
              );
              if (state.definedRefs.has(refKey)) {
                frames.push({
                  resumeAt: refClose + 1,
                  parentEnd: end,
                  parentOut: out,
                  hadImageSyntax,
                  stripLinks: state.stripLinks,
                  suffix: segment.slice(nextIdx, refClose + 1),
                  refKey,
                });
                out = "";
                i = i + 1;
                end = closeBracket;
                continue;
              }
            }
          }

          // Shortcut reference link: [ref]
          if (
            state.definedRefs.size > 0 &&
            (nextIdx >= end ||
              (segment[nextIdx] !== "(" && segment[nextIdx] !== "["))
          ) {
            const shortcutKey = normalizeRefLabel(
              segment.slice(i + 1, closeBracket),
            );
            if (shortcutKey.length > 0 && state.definedRefs.has(shortcutKey)) {
              frames.push({
                resumeAt: closeBracket + 1,
                parentEnd: end,
                parentOut: out,
                hadImageSyntax,
                stripLinks: state.stripLinks,
                suffix: "",
                refKey: shortcutKey,
              });
              out = "";
              i = i + 1;
              end = closeBracket;
              continue;
            }
          }
        }
      }

      out += ch;
      i++;
    }

    const frame = frames.pop();
    if (!frame) {
      return out;
    }

    const label = frame.hadImageSyntax ? out.trim() : out;
    let piece = "";
    if (frame.stripLinks) {
      if (frame.refKey !== undefined) {
        state.strippedRefs.add(frame.refKey);
      }
      piece = label;
    } else if (frame.hadImageSyntax && label.length === 0) {
      if (frame.refKey !== undefined) {
        state.strippedRefs.add(frame.refKey);
      }
    } else {
      if (frame.refKey !== undefined) {
        state.usedRefs.add(frame.refKey);
      }
      piece = "[" + label + "]" + frame.suffix;
    }

    out = frame.parentOut + piece;
    i = frame.resumeAt;
    end = frame.parentEnd;
  }
}

interface MarkdownChunk {
  kind: "code" | "refdef" | "text";
  content: string;
  refKey?: string;
}

/**
 * Applies markdown format options (`includeLinks`, `includeImages`) without
 * altering fenced code blocks or inline code spans.
 */
export function applyMarkdownFormatOptions(
  markdown: string,
  options: {
    includeLinks?: boolean;
    includeImages?: boolean;
  },
): string {
  const stripLinks = options.includeLinks === false;
  const stripImages = options.includeImages === false;
  if (!stripLinks && !stripImages) {
    return markdown;
  }

  const lines = markdown.split("\n");
  const chunks: Array<MarkdownChunk> = [];
  const definedRefs = new Set<string>();

  let fence: FenceState | null = null;
  let canStartIndentedCode = true;
  let inIndentedCode = false;
  let textBuffer: Array<string> = [];

  const flushText = () => {
    if (textBuffer.length > 0) {
      chunks.push({ kind: "text", content: textBuffer.join("\n") });
      textBuffer = [];
    }
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    if (fence !== null) {
      // If a blockquoted fenced code block exits its blockquote (fewer `>` markers),
      // close the fence before processing this line normally.
      if (
        fence.bqDepth > 0 &&
        stripBlockquotes(line, fence.bqDepth).stripped < fence.bqDepth
      ) {
        fence = null;
        canStartIndentedCode = true;
      } else {
        const lastChunk = chunks.at(-1);
        if (lastChunk) {
          lastChunk.content += "\n" + line;
        }
        if (isFenceClose(line, fence)) {
          fence = null;
          canStartIndentedCode = true;
        }
        continue;
      }
    }

    const isBlankLine = line.trim() === "";
    const isIndentedCodeLine =
      !isBlankLine && (line.startsWith("    ") || line.startsWith("\t"));

    if (inIndentedCode) {
      if (isIndentedCodeLine) {
        const lastChunk = chunks.at(-1);
        if (lastChunk) {
          lastChunk.content += "\n" + line;
        }
        continue;
      }
      // CommonMark: blank lines between indented code lines remain part of
      // the indented code block.
      if (isBlankLine) {
        let nextNonBlank = lineIdx + 1;
        while (
          nextNonBlank < lines.length &&
          lines[nextNonBlank].trim() === ""
        ) {
          nextNonBlank++;
        }
        if (
          nextNonBlank < lines.length &&
          (lines[nextNonBlank].startsWith("    ") ||
            lines[nextNonBlank].startsWith("\t"))
        ) {
          const lastChunk = chunks.at(-1);
          if (lastChunk) {
            for (let b = lineIdx; b < nextNonBlank; b++) {
              lastChunk.content += "\n" + lines[b];
            }
          }
          lineIdx = nextNonBlank - 1;
          continue;
        }
      }
      inIndentedCode = false;
    } else if (canStartIndentedCode && isIndentedCodeLine) {
      flushText();
      inIndentedCode = true;
      chunks.push({ kind: "code", content: line });
      continue;
    }

    const opened = parseFenceOpen(line);
    if (opened !== null) {
      flushText();
      fence = opened;
      canStartIndentedCode = false;
      chunks.push({ kind: "code", content: line });
      continue;
    }

    const refKey = parseRefDefLine(line);
    if (refKey !== null) {
      flushText();
      definedRefs.add(refKey);
      canStartIndentedCode = false;
      chunks.push({ kind: "refdef", content: line, refKey });
      continue;
    }

    canStartIndentedCode = isBlankLine;
    textBuffer.push(line);
  }
  flushText();

  const state: TransformState = {
    stripLinks,
    stripImages,
    definedRefs,
    usedRefs: new Set(),
    strippedRefs: new Set(),
  };

  const transformedChunks: Array<MarkdownChunk> = chunks.map(chunk => {
    if (chunk.kind !== "text") {
      return chunk;
    }
    const index = buildDelimiterIndex(chunk.content);
    return {
      kind: "text",
      content: transformInlineIterative(chunk.content, index, state),
    };
  });

  // Assemble final lines directly from typed chunks so blank lines inside both
  // fenced AND indented code chunks are preserved untouched while excess blank
  // lines in surrounding text are collapsed.
  const finalLines: Array<{ text: string; isCode: boolean }> = [];
  let consecutiveBlank = 0;

  for (const chunk of transformedChunks) {
    if (chunk.kind === "refdef") {
      const refKey = chunk.refKey ?? "";
      const stillUsed = state.usedRefs.has(refKey);
      const shouldDrop =
        !stillUsed && (stripLinks || state.strippedRefs.has(refKey));
      if (!shouldDrop) {
        consecutiveBlank = 0;
        finalLines.push({ text: chunk.content, isCode: false });
      }
      continue;
    }
    if (chunk.kind === "code") {
      consecutiveBlank = 0;
      for (const codeLine of chunk.content.split("\n")) {
        finalLines.push({ text: codeLine, isCode: true });
      }
      continue;
    }
    for (const textLine of chunk.content.split("\n")) {
      if (textLine.trim() === "") {
        consecutiveBlank++;
        if (consecutiveBlank <= 1) {
          finalLines.push({ text: "", isCode: false });
        }
      } else {
        consecutiveBlank = 0;
        finalLines.push({ text: textLine, isCode: false });
      }
    }
  }

  // Strip only leading/trailing non-code blank lines so indented code blocks keep their indentation.
  let firstNonBlank = 0;
  while (
    firstNonBlank < finalLines.length &&
    !finalLines[firstNonBlank].isCode &&
    finalLines[firstNonBlank].text.trim() === ""
  ) {
    firstNonBlank++;
  }
  let lastNonBlank = finalLines.length - 1;
  while (
    lastNonBlank >= firstNonBlank &&
    !finalLines[lastNonBlank].isCode &&
    finalLines[lastNonBlank].text.trim() === ""
  ) {
    lastNonBlank--;
  }

  if (firstNonBlank > lastNonBlank) {
    return "";
  }
  const resultSlice = finalLines.slice(firstNonBlank, lastNonBlank + 1);
  const lastEntry = resultSlice.at(-1);
  if (lastEntry && !lastEntry.isCode) {
    resultSlice[resultSlice.length - 1] = {
      text: lastEntry.text.trimEnd(),
      isCode: false,
    };
  }
  return resultSlice.map(entry => entry.text).join("\n");
}
