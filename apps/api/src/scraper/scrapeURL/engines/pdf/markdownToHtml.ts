import { setImmediate as nextEventLoopTurn } from "node:timers/promises";
import { getDefaults, Hooks, Lexer, parse, Tokenizer } from "marked";
import type { Token, TokensList } from "marked";
import type { Logger } from "winston";

/**
 * Replaces every match of `pattern` in one pass. When a replacement is shorter
 * than its match, the search resumes that much further on, as it does in
 * marked's own loop.
 */
function maskMatches(
  text: string,
  pattern: RegExp,
  mask: (match: string) => string | undefined,
): string {
  const parts: Array<string> = [];
  let end = 0;
  pattern.lastIndex = 0;
  for (
    let match = pattern.exec(text);
    match !== null;
    match = pattern.exec(text)
  ) {
    const masked = mask(match[0]);
    if (masked === undefined) {
      continue;
    }
    parts.push(text.slice(end, match.index), masked);
    end = match.index + match[0].length;
    pattern.lastIndex = end + match[0].length - masked.length;
  }
  parts.push(text.slice(end));
  return parts.join("");
}

/** How long to parse a large document before letting other requests run. */
const MAX_PAUSE_MS = 50;

/** Shorter blocks go through marked's own code, which is faster for them. */
const LARGE_BLOCK_CHARS = 10_000;

const maskBrackets = (match: string) => `[${"a".repeat(match.length - 2)}]`;

/**
 * marked's lexer with the same output, made safe for large documents. marked
 * copies the whole block for each link, tag and escape in it, which takes
 * minutes on a block of several megabytes. Here that is a single pass.
 */
class LargeDocumentLexer extends Lexer {
  private deferred: Array<{ src: string; tokens: Array<Token> }> | undefined;

  constructor() {
    super(getDefaults());
  }

  /** Like `lex`, but lets the event loop run between the tokens in a block. */
  async lexInTurns(markdown: string): Promise<TokensList> {
    const blocks: NonNullable<typeof this.deferred> = [];
    this.deferred = blocks;
    const tokens = this.lex(markdown);
    this.deferred = undefined;

    let turnStartedAt = performance.now();
    for (const block of blocks) {
      const steps = this.inlineSteps(block.src, block.tokens);
      while (!steps.next().done) {
        if (performance.now() - turnStartedAt > MAX_PAUSE_MS) {
          await nextEventLoopTurn();
          turnStartedAt = performance.now();
        }
      }
    }
    return tokens;
  }

  override inlineTokens(src: string, tokens: Array<Token> = []): Array<Token> {
    if (this.deferred) {
      this.deferred.push({ src, tokens });
      return tokens;
    }
    const steps = this.inlineSteps(src, tokens);
    while (!steps.next().done) {
      continue;
    }
    return tokens;
  }

  /** Adds the inline tokens of `src` to `tokens`, in short steps. */
  private *inlineSteps(src: string, tokens: Array<Token>): Generator<void> {
    if (src.length < LARGE_BLOCK_CHARS) {
      super.inlineTokens(src, tokens);
      yield;
      return;
    }

    const tokenizer = (this.options.tokenizer ??= new Tokenizer());
    const { links } = this.tokens;
    const { reflinkSearch, blockSkip, anyPunctuation } = tokenizer.rules.inline;

    let maskedSrc = src;
    const linkNames = new Set(Object.keys(links));
    if (linkNames.size > 0) {
      maskedSrc = maskMatches(maskedSrc, reflinkSearch, match =>
        linkNames.has(match.slice(match.lastIndexOf("[") + 1, -1))
          ? maskBrackets(match)
          : undefined,
      );
    }
    maskedSrc = maskMatches(maskedSrc, blockSkip, maskBrackets);
    maskedSrc = maskMatches(maskedSrc, anyPunctuation, () => "++");

    // marked searches the rest of the block for each "~" that is never closed.
    let lastClosingTilde = -1;
    for (const match of src.matchAll(/(?<=\\.|[^\s~])~/g)) {
      lastClosingTilde = match.index;
    }

    let rest = src;
    let prevChar = "";
    while (rest) {
      let token: Token | undefined =
        tokenizer.escape(rest) ??
        tokenizer.tag(rest) ??
        tokenizer.link(rest) ??
        tokenizer.reflink(rest, links) ??
        tokenizer.emStrong(rest, maskedSrc, prevChar) ??
        tokenizer.codespan(rest) ??
        tokenizer.br(rest) ??
        (src.length - rest.length < lastClosingTilde
          ? tokenizer.del(rest)
          : undefined) ??
        tokenizer.autolink(rest) ??
        (this.state.inLink ? undefined : tokenizer.url(rest));
      if (token) {
        prevChar = "";
      } else {
        token = tokenizer.inlineText(rest);
        if (!token) {
          throw new Error(`Infinite loop on byte: ${rest.charCodeAt(0)}`);
        }
        if (!token.raw.endsWith("_")) {
          prevChar = token.raw.slice(-1);
        }
      }

      rest = rest.slice(token.raw.length);
      const lastToken = tokens.at(-1);
      if (token.type === "text" && lastToken?.type === "text") {
        lastToken.raw += token.raw;
        lastToken.text += token.text;
      } else {
        tokens.push(token);
      }
      yield;
    }
  }
}

/** Gives `parse` a document that has already been lexed. */
class LexedHooks extends Hooks {
  constructor(private readonly tokens: TokensList) {
    super();
  }

  override provideLexer(): typeof Lexer.lex {
    return () => this.tokens;
  }
}

export async function safeMarkdownToHtml(
  markdown: string,
  logger: Logger,
  scrapeId: string,
): Promise<string> {
  try {
    const tokens = await new LargeDocumentLexer().lexInTurns(markdown);
    return await parse(markdown, {
      async: true,
      hooks: new LexedHooks(tokens),
    });
  } catch (error: unknown) {
    logger.warn("marked.parse failed, falling back to <pre> wrapper", {
      error,
      scrapeId,
      markdownLength: markdown.length,
    });
    return `<pre>${markdown
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;")}</pre>`;
  }
}
