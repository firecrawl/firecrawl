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

const IMAGE = /!\[[^\]]*\]\([^)]*\)/g;
const INLINE_LINK =
  /\[[^[\]]*\]\(\s*(<[^>\n]*>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;
const REFERENCE_DEFINITION =
  /^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*(<[^>]+>|\S+)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?/gm;
const AUTOLINK = /<((?:https?:\/\/|mailto:)[^>\s]+)>/g;
const BARE_URL = /(?:^|[\s(<])(https?:\/\/[^\s<>"'`)\]]+)/g;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

/** Blanks out fenced blocks and inline code spans. */
function stripCode(text: string): string {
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

    // Code spans are delimited by a run of backticks of matching length, so a
    // shorter run inside a longer span must not terminate it.
    out.push(line.replaceAll(/(`+)(?:(?!\1)[^\n])*\1/g, " "));
  }

  return out.join("\n");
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

/** Extracts links from a markdown or plaintext body, excluding images. */
export function extractLinksFromMarkdown(
  text: string,
  baseUrl: string,
): Array<string> {
  let remaining = stripCode(text).replaceAll(IMAGE, " ");
  const links: Array<string> = [];

  const push = (href: string, trimPunctuation = false) => {
    const resolved = resolve(href, baseUrl, trimPunctuation);
    if (resolved) {
      links.push(resolved);
    }
  };

  // Blank out structured link constructs after extracting them so BARE_URL
  // cannot re-match their destinations or title text.
  for (const pattern of [INLINE_LINK, REFERENCE_DEFINITION, AUTOLINK]) {
    remaining = remaining.replaceAll(pattern, (match, href: string) => {
      push(href);
      return " ".repeat(match.length);
    });
  }
  for (const match of remaining.matchAll(BARE_URL)) {
    push(match[1], true);
  }

  return [...new Set(links)];
}
