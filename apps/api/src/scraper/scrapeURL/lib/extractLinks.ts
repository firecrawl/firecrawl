// TODO: refactor
import { load } from "cheerio"; // rustified
import type { AnyNode } from "domhandler";
import { logger } from "../../../lib/logger";
import {
  extractLinks as _extractLinks,
  extractBaseHref as _extractBaseHref,
} from "@mendable/firecrawl-rs";
import {
  extractLinksFromMarkdown,
  extractLinksWithTextFromMarkdown,
  isMarkdownContentType,
} from "./extractLinksFromMarkdown";
import type { LinkWithText } from "./extractLinksFromMarkdown";

function normalizeMalformedScheme(href: string): string {
  // Match firecrawl-rs `extract_links_from_document` repair for single-slash schemes.
  // Schemes are matched case-insensitively (`HTTP:/`, `Https:/`) and rewritten
  // to lowercase `http://` / `https://`. Valid `http://` / `https://` (any case)
  // are left unchanged, including the rest of the href.
  return href.replace(
    /^(https?):\/(?!\/)/i,
    (_, scheme: string) => `${scheme.toLowerCase()}://`,
  );
}

function resolveUrlWithBaseHref(
  href: string,
  baseUrl: string,
  baseHref: string,
): string {
  const normalizedHref = normalizeMalformedScheme(href);
  let resolutionBase = baseUrl;

  if (baseHref) {
    try {
      new URL(baseHref);
      resolutionBase = baseHref;
    } catch {
      try {
        resolutionBase = new URL(baseHref, baseUrl).href;
      } catch {
        resolutionBase = baseUrl;
      }
    }
  }

  try {
    if (
      normalizedHref.startsWith("http://") ||
      normalizedHref.startsWith("https://")
    ) {
      return normalizedHref;
    } else if (normalizedHref.startsWith("mailto:")) {
      return normalizedHref;
    } else if (normalizedHref.startsWith("#")) {
      return "";
    } else {
      return new URL(normalizedHref, resolutionBase).href;
    }
  } catch (error: unknown) {
    logger.error("Failed to construct URL for href", {
      href: normalizedHref,
      base: resolutionBase,
      error,
    });
    return "";
  }
}

async function extractLinksRust(
  html: string,
  baseUrl: string,
): Promise<Array<string>> {
  const hrefs = await _extractLinks(html);
  const baseHref = await _extractBaseHref(html, baseUrl);
  const links: Array<string> = [];

  hrefs.forEach(href => {
    href = href.trim();
    const resolvedUrl = resolveUrlWithBaseHref(href, baseUrl, baseHref);
    if (resolvedUrl) {
      links.push(resolvedUrl);
    }
  });

  return [...new Set(links)];
}

export async function extractLinks(
  html: string,
  baseUrl: string,
  contentType?: string,
): Promise<Array<string>> {
  if (isMarkdownContentType(contentType)) {
    return extractLinksFromMarkdown(html, baseUrl);
  }

  try {
    return await extractLinksRust(html, baseUrl);
  } catch (error: unknown) {
    logger.warn("Failed to call html-transformer! Falling back to cheerio...", {
      error,
      module: "scrapeURL",
      method: "extractLinks",
    });
  }

  const $ = load(html);
  const baseHref = $("base[href]").first().attr("href") || "";
  const links: Array<string> = [];

  $("a").each((_, element) => {
    const href = $(element).attr("href")?.trim();
    if (href) {
      const resolvedUrl = resolveUrlWithBaseHref(href, baseUrl, baseHref);
      if (resolvedUrl) {
        links.push(resolvedUrl);
      }
    }
  });

  return [...new Set(links)];
}

export type { LinkWithText };

const ANCHOR_BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "br",
  "dd",
  "div",
  "dl",
  "dt",
  "figcaption",
  "figure",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "td",
  "th",
  "tr",
  "ul",
]);

function extractAnchorText(root: AnyNode): string {
  const parts: Array<string> = [];

  const walk = (node: AnyNode): void => {
    if (node.type === "script" || node.type === "style") {
      return;
    }
    if (node.type === "text") {
      if (node.data.length > 0) {
        parts.push(node.data);
      }
      return;
    }
    if (node.type === "tag") {
      const tagName = node.name.toLowerCase();
      if (tagName === "noscript" || tagName === "template") {
        return;
      }
      const isBlock = ANCHOR_BLOCK_TAGS.has(tagName);
      if (isBlock) {
        parts.push(" ");
      }
      for (const child of node.children) {
        walk(child);
      }
      if (isBlock) {
        parts.push(" ");
      }
      return;
    }
    if ("children" in node && Array.isArray(node.children)) {
      for (const child of node.children) {
        walk(child);
      }
    }
  };

  walk(root);
  return parts.join("").replaceAll(/\s+/g, " ").trim();
}

/**
 * Extracts deduplicated resolved absolute links paired with their normalized
 * anchor text labels. Preserves first-seen URL order and upgrades empty anchor
 * text if a later anchor for the same URL carries visible text.
 *
 * Parses HTML via Cheerio (since the native `extractLinks` binding returns raw
 * href strings without anchor text) while applying the same single-slash scheme
 * repair (`http:/` / `https:/`) as `firecrawl-rs`.
 */
export function extractLinksWithText(
  html: string,
  baseUrl: string,
  contentType?: string,
): Array<LinkWithText> {
  if (isMarkdownContentType(contentType)) {
    return extractLinksWithTextFromMarkdown(html, baseUrl);
  }

  const $ = load(html);
  const baseHref = $("base[href]").first().attr("href") || "";
  const linksByUrl = new Map<string, string>();

  $("a").each((_, element) => {
    const href = $(element).attr("href")?.trim();
    if (!href) {
      return;
    }
    const resolvedUrl = resolveUrlWithBaseHref(href, baseUrl, baseHref);
    if (!resolvedUrl) {
      return;
    }
    const text = extractAnchorText(element);
    const existing = linksByUrl.get(resolvedUrl);
    if (existing === undefined) {
      linksByUrl.set(resolvedUrl, text);
    } else if (existing === "" && text !== "") {
      linksByUrl.set(resolvedUrl, text);
    }
  });

  return Array.from(linksByUrl, ([url, text]) => ({ url, text }));
}
