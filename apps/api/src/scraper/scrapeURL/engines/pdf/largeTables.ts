import { getDefaults, Lexer, Renderer, Tokenizer } from "marked";
import type { MarkedOptions, Token, Tokens, TokensList } from "marked";

/** Tables with more Markdown than this in their rows are rendered in batches. */
const LARGE_TABLE_CHARS = 100_000;
const ROWS_PER_BATCH = 500;

/**
 * Raw HTML that changes how marked reads the text after it, across cells. Rows
 * of such a document can only be read in order.
 */
const STATEFUL_RAW_TAG = /<\/?(?:a|pre|code|kbd|script)[\s>]/i;

interface LargeTable extends Tokens.Table {
  /** Header and delimiter lines, which every batch needs to be a table. */
  head: string;
  /** Lines of the table body, with their line breaks. */
  pendingRows: Array<string>;
  links: TokensList["links"];
}

function isTable(token: Token | undefined): token is Tokens.Table {
  return token?.type === "table";
}

function isLargeTable(token: Tokens.Table): token is LargeTable {
  return "pendingRows" in token;
}

class LargeTableTokenizer extends Tokenizer {
  override table(src: string): Tokens.Table | undefined {
    const match = this.rules.block.table.exec(src);
    const body = match?.[3];
    if (!match || !body || body.length < LARGE_TABLE_CHARS) {
      return super.table(src);
    }
    const pendingRows = body.match(/[^\n]+\n?/g) ?? [];
    if (pendingRows.some(row => !row.trim())) {
      return super.table(src);
    }
    const head = `${match[0].slice(0, match[0].indexOf("\n"))}\n${match[2]}\n`;
    const table = super.table(head);
    if (!table) {
      return undefined;
    }
    const largeTable: LargeTable = {
      ...table,
      raw: match[0],
      head,
      pendingRows,
      links: this.lexer.tokens.links,
    };
    return largeTable;
  }
}

class LargeTableRenderer extends Renderer {
  override table(token: Tokens.Table): string {
    const html = super.table(token);
    if (!isLargeTable(token)) {
      return html;
    }

    const batches: Array<string> = [];
    for (let i = 0; i < token.pendingRows.length; i += ROWS_PER_BATCH) {
      const lexer = new Lexer(getDefaults());
      lexer.tokens.links = token.links;
      const batch = token.pendingRows.slice(i, i + ROWS_PER_BATCH);
      const [table] = lexer.lex(`${token.head}${batch.join("")}`);
      if (!isTable(table) || table.rows.length !== batch.length) {
        throw new Error("Large table was not read as a table");
      }
      batches.push(
        table.rows
          .map(row =>
            this.tablerow({ text: row.map(x => this.tablecell(x)).join("") }),
          )
          .join(""),
      );
    }

    const end = "</table>\n";
    return `${html.slice(0, -end.length)}<tbody>${batches.join("")}</tbody>${end}`;
  }
}

/**
 * marked options that render a large table a few rows at a time, with the same
 * HTML. By default marked holds several objects for every cell of the document
 * at once, which is hundreds of megabytes for a spreadsheet.
 */
export function largeTableOptions(markdown: string): MarkedOptions {
  return STATEFUL_RAW_TAG.test(markdown)
    ? {}
    : {
        tokenizer: new LargeTableTokenizer(),
        renderer: new LargeTableRenderer(),
      };
}
