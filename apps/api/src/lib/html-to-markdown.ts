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

/** Raised when the Go parser does not answer within its budget. */
export class GoMarkdownTimeoutError extends Error {
  constructor(public readonly timeoutMs: number) {
    super(`Go markdown parser did not answer within ${timeoutMs}ms`);
    this.name = "GoMarkdownTimeoutError";
  }
}

class GoMarkdownConverter {
  private static instance: GoMarkdownConverter;
  private convert: KoffiBoundFunction;
  private free: KoffiBoundFunction;

  private constructor() {
    const lib = koffi.load(HTML_TO_MARKDOWN_PATH);
    this.free = lib.func("FreeCString", "void", ["string"]);
    const cstn = "CString_" + crypto.randomUUID().replaceAll("-", "_");
    const freedResultString = koffi.disposable(cstn, "string", this.free);
    this.convert = lib.func("ConvertHTMLToMarkdown", freedResultString, [
      "string",
    ]);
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

  public async convertHTMLToMarkdown(html: string): Promise<string> {
    const timeoutMs = config.GO_MARKDOWN_TIMEOUT_MS;
    return new Promise<string>((resolve, reject) => {
      // koffi runs the call on the libuv thread pool and it cannot be
      // cancelled, so a conversion that outlives the budget is abandoned: its
      // result is dropped, the caller falls back to Turndown, and the thread
      // finishes on its own. Without this a pathological document held the
      // scrape open with no way out.
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        reject(new GoMarkdownTimeoutError(timeoutMs));
      }, timeoutMs);
      timer.unref?.();

      try {
        this.convert.async(html, (err: Error | null, res: string) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          if (err) {
            reject(err);
          } else {
            resolve(res);
          }
        });
      } catch (error: unknown) {
        // A binding failure throws here rather than calling back, so the
        // timer has to be cleared by hand or it stays pending.
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(error);
        }
      }
    });
  }
}

export async function parseMarkdown(
  html: string | null | undefined,
  context?: {
    logger?: Logger;
    requestId?: string;
    zeroDataRetention?: boolean;
  },
): Promise<string> {
  if (!html) {
    return "";
  }

  const contextLogger = context?.logger || logger;
  const requestId = context?.requestId;
  const zeroDataRetention = context?.zeroDataRetention === true;

  // Try HTTP service first if enabled
  if (config.HTML_TO_MARKDOWN_SERVICE_URL) {
    try {
      let markdownContent = await convertHTMLToMarkdownWithHttpService(html, {
        logger: contextLogger,
        requestId,
        zeroDataRetention,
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
      let markdownContent = await converter.convertHTMLToMarkdown(html);
      markdownContent = await postProcessMarkdown(markdownContent);
      return markdownContent;
    }
  } catch (error: unknown) {
    if (error instanceof GoMarkdownTimeoutError) {
      contextLogger.warn(
        "Go markdown parser timed out, falling back to Turndown",
        { event: "go_markdown_timeout", timeout_ms: error.timeoutMs },
      );
    } else if (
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
