import koffi from "koffi";
import type { IKoffiLib } from "koffi";
import { z } from "zod";
import { config } from "../config";
import { logger } from "./logger";
import type { Logger } from "winston";
import { stat } from "node:fs/promises";
import { HTML_TO_MARKDOWN_PATH } from "../natives";
import { convertHTMLToMarkdownWithHttpService } from "./html-to-markdown-client";
import { postProcessMarkdown } from "@mendable/firecrawl-rs";
export { getInnerJson } from "@mendable/firecrawl-rs";

type KoffiBoundFunction = ReturnType<IKoffiLib["func"]>;

interface TurndownNode {
  nodeName: string;
  title?: string;
  getAttribute(name: string): string | null;
}

interface TurndownOptions {
  linkStyle?: string;
}

interface TurndownRule {
  filter: (node: TurndownNode, options: TurndownOptions) => boolean;
  replacement: (content: string, node: TurndownNode) => string;
}

type TurndownPlugin = (service: TurndownInstance) => void;

interface TurndownInstance {
  addRule(key: string, rule: TurndownRule): this;
  use(plugin: TurndownPlugin): this;
  turndown(html: string): string;
}

type TurndownConstructor = new () => TurndownInstance;

const turndownConstructorSchema = z.custom<TurndownConstructor>(
  value => typeof value === "function",
);

const turndownModuleSchema = z.union([
  turndownConstructorSchema,
  z.object({ default: turndownConstructorSchema }).transform(m => m.default),
]);

const turndownPluginSchema = z.custom<TurndownPlugin>(
  value => typeof value === "function",
);

const gfmPluginModuleSchema = z.union([
  z.object({ gfm: turndownPluginSchema }).transform(m => m.gfm),
  z
    .object({ default: z.object({ gfm: turndownPluginSchema }) })
    .transform(m => m.default.gfm),
]);

// Some pages split prose into per-word spans separated by whitespace-only
// "gap" spans. The markdown converters drop those spans, running the words
// together, so turn them into a plain space before converting. Whitespace
// inside pre/code/script/style/textarea is significant and left alone.
//
// A regex can't do this safely: quoted attribute values may contain ">" or
// tag-shaped text, and protected elements nest (pre > code). So scan tags
// quote-aware, track the protected-element stack, and buffer open spans so
// nested gap spans collapse too.
const PROTECTED_TAGS = new Set(["pre", "code", "script", "style", "textarea"]);
const WHITESPACE_ONLY = /^[ \t\r\n\f]+$/;

interface HtmlTag {
  end: number; // index just past ">"
  name: string; // lowercased, "" for comments/declarations
  closing: boolean;
  selfClosing: boolean;
}

// Parse the tag starting at html[start] === "<", respecting quoted
// attribute values. Returns null when "<" doesn't start a tag.
function parseHtmlTag(html: string, start: number): HtmlTag | null {
  if (html.startsWith("<!--", start)) {
    const close = html.indexOf("-->", start + 4);
    return {
      end: close === -1 ? html.length : close + 3,
      name: "",
      closing: false,
      selfClosing: true,
    };
  }
  let i = start + 1;
  let closing = false;
  if (html[i] === "/") {
    closing = true;
    i++;
  } else if (html[i] === "!" || html[i] === "?") {
    // Declaration / processing instruction: skip to ">", quote-aware.
    i++;
    let quote = "";
    while (i < html.length) {
      const c = html[i];
      if (quote) {
        if (c === quote) {
          quote = "";
        }
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === ">") {
        return { end: i + 1, name: "", closing: false, selfClosing: true };
      }
      i++;
    }
    // Unterminated: consume the rest verbatim in one step. Returning null
    // would make the caller advance one char and rescan the remainder at
    // every "<", which is quadratic on malformed input.
    return { end: html.length, name: "", closing: false, selfClosing: true };
  }
  const nameStart = i;
  while (i < html.length && /[A-Za-z0-9:-]/.test(html[i])) {
    i++;
  }
  if (i === nameStart || !/[A-Za-z]/.test(html[nameStart])) {
    return null;
  }
  const name = html.slice(nameStart, i).toLowerCase();
  let quote = "";
  let lastNonSpace = "";
  while (i < html.length) {
    const c = html[i];
    if (quote) {
      if (c === quote) {
        quote = "";
      }
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === ">") {
      return {
        end: i + 1,
        name,
        closing,
        selfClosing: closing || lastNonSpace === "/",
      };
    } else if (!/\s/.test(c)) {
      lastNonSpace = c;
    }
    i++;
  }
  // Unterminated tag: consume the rest verbatim in one step, as above.
  return { end: html.length, name: "", closing: false, selfClosing: true };
}

export function preserveWhitespaceOnlySpans(html: string): string {
  if (!/<span[\s/>]/i.test(html)) {
    return html;
  }
  // Output is built into a stack of buffers; each open (unprotected) span
  // gets its own buffer so its content can be checked on close.
  const buffers: Array<string> = [""];
  const spanOpens: Array<string> = []; // opening tag text per span buffer
  const protectedStack: Array<string> = [];
  const append = (text: string) => {
    buffers[buffers.length - 1] += text;
  };

  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      append(html.slice(i));
      break;
    }
    if (lt > i) {
      append(html.slice(i, lt));
    }
    const tag = parseHtmlTag(html, lt);
    if (!tag) {
      append("<");
      i = lt + 1;
      continue;
    }
    const raw = html.slice(lt, tag.end);
    i = tag.end;

    if (PROTECTED_TAGS.has(tag.name)) {
      if (tag.closing) {
        const depth = protectedStack.lastIndexOf(tag.name);
        if (depth !== -1) {
          protectedStack.length = depth;
        }
      } else if (!tag.selfClosing) {
        protectedStack.push(tag.name);
      }
      append(raw);
    } else if (tag.name === "span" && protectedStack.length === 0) {
      if (tag.closing) {
        if (spanOpens.length === 0) {
          append(raw); // stray close
        } else {
          const content = buffers.pop() ?? "";
          const open = spanOpens.pop() ?? "";
          append(WHITESPACE_ONLY.test(content) ? " " : open + content + raw);
        }
      } else if (tag.selfClosing) {
        append(raw);
      } else {
        spanOpens.push(raw);
        buffers.push("");
      }
    } else {
      append(raw);
    }
  }
  // Flush any unclosed spans verbatim.
  while (spanOpens.length > 0) {
    const content = buffers.pop() ?? "";
    const open = spanOpens.pop() ?? "";
    append(open + content);
  }
  return buffers[0];
}

// TODO: add a timeout to the Go parser

class GoMarkdownConverter {
  private static instance: GoMarkdownConverter;
  private convertWithOptions: KoffiBoundFunction;
  private free: KoffiBoundFunction;

  private constructor() {
    const lib = koffi.load(HTML_TO_MARKDOWN_PATH);
    this.free = lib.func("FreeCString", "void", ["string"]);
    const cstn = "CString_" + crypto.randomUUID().replaceAll("-", "_");
    const freedResultString = koffi.disposable(cstn, "string", this.free);
    this.convertWithOptions = lib.func(
      "ConvertHTMLToMarkdownWithOptions",
      freedResultString,
      ["string", "int"],
    );
  }

  public static async getInstance(): Promise<GoMarkdownConverter> {
    if (!GoMarkdownConverter.instance) {
      try {
        await stat(HTML_TO_MARKDOWN_PATH);
      } catch {
        throw Error("Go shared library not found");
      }
      GoMarkdownConverter.instance = new GoMarkdownConverter();
    }
    return GoMarkdownConverter.instance;
  }

  public async convertHTMLToMarkdown(
    html: string,
    layoutSpacing = false,
  ): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      this.convertWithOptions.async(
        html,
        layoutSpacing ? 1 : 0,
        (err: Error | null, res: string) => {
          if (err) {
            reject(err);
          } else {
            resolve(res);
          }
        },
      );
    });
  }
}

export async function parseMarkdown(
  html: string | null | undefined,
  context?: {
    logger?: Logger;
    requestId?: string;
    zeroDataRetention?: boolean;
    layoutSpacing?: boolean;
  },
): Promise<string> {
  if (!html) {
    return "";
  }

  html = preserveWhitespaceOnlySpans(html);

  const contextLogger = context?.logger || logger;
  const requestId = context?.requestId;
  const zeroDataRetention = context?.zeroDataRetention === true;
  const resolvedLayoutSpacing =
    context?.layoutSpacing ?? config.HTML_TO_MARKDOWN_LAYOUT_SPACING;

  // Try HTTP service first if enabled
  if (config.HTML_TO_MARKDOWN_SERVICE_URL) {
    try {
      let markdownContent = await convertHTMLToMarkdownWithHttpService(html, {
        logger: contextLogger,
        requestId,
        zeroDataRetention,
        layoutSpacing: resolvedLayoutSpacing,
      });
      markdownContent = await postProcessMarkdown(markdownContent);
      return markdownContent;
    } catch (error: unknown) {
      contextLogger.error(
        "Error converting HTML to Markdown with HTTP service, falling back to original parser",
        { error },
      );
    }
  }

  try {
    if (config.USE_GO_MARKDOWN_PARSER) {
      const converter = await GoMarkdownConverter.getInstance();
      let markdownContent = await converter.convertHTMLToMarkdown(
        html,
        resolvedLayoutSpacing === true,
      );
      markdownContent = await postProcessMarkdown(markdownContent);
      return markdownContent;
    }
  } catch (error: unknown) {
    if (
      !(error instanceof Error) ||
      error.message !== "Go shared library not found"
    ) {
      contextLogger.error("Error converting HTML to Markdown with Go parser", {
        error,
      });
    } else {
      contextLogger.warn(
        "Tried to use Go parser, but it doesn't exist in the file system.",
        { HTML_TO_MARKDOWN_PATH },
      );
    }
  }

  // Fallback to TurndownService if Go parser fails or is not enabled
  const turndownModule: unknown = await import("turndown");
  const turndownPluginGfmModule: unknown =
    await import("joplin-turndown-plugin-gfm");
  const parsedTurndown = turndownModuleSchema.safeParse(turndownModule);
  const parsedGfm = gfmPluginModuleSchema.safeParse(turndownPluginGfmModule);
  if (!parsedTurndown.success || !parsedGfm.success) {
    contextLogger.error(
      "Error loading Turndown fallback for HTML to Markdown conversion",
    );
    return "";
  }
  const TurndownService = parsedTurndown.data;
  const gfm = parsedGfm.data;

  const turndownService = new TurndownService();
  turndownService.addRule("inlineLink", {
    filter(node, options) {
      return (
        options.linkStyle === "inlined" &&
        node.nodeName === "A" &&
        Boolean(node.getAttribute("href"))
      );
    },
    replacement(content, node) {
      const href = (node.getAttribute("href") ?? "").trim();
      const title = node.title ? ' "' + node.title + '"' : "";
      return "[" + content.trim() + "](" + href + title + ")\n";
    },
  });
  turndownService.use(gfm);

  try {
    let markdownContent = turndownService.turndown(html);
    markdownContent = await postProcessMarkdown(markdownContent);

    return markdownContent;
  } catch (error: unknown) {
    contextLogger.error("Error converting HTML to Markdown", { error });
    return ""; // Optionally return an empty string or handle the error as needed
  }
}
