// TODO: refactor
import { load } from "cheerio"; // rustified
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
  if (href.startsWith("http:/") && !href.startsWith("http://")) {
    return `http://${href.slice(6)}`;
  }
  if (href.startsWith("https:/") && !href.startsWith("https://")) {
    return `https://${href.slice(7)}`;
  }
  return href;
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
    logger.error(
      `Failed to construct URL for href: ${normalizedHref} with base: ${resolutionBase}`,
      { error },
    );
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
    let href = $(element).attr("href");
    if (href) {
      href = href.trim();
      const resolvedUrl = resolveUrlWithBaseHref(href, baseUrl, baseHref);
      if (resolvedUrl) {
        links.push(resolvedUrl);
      }
    }
  });

  return [...new Set(links)];
}

export type { LinkWithText };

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
    let href = $(element).attr("href");
    if (!href) {
      return;
    }
    href = href.trim();
    const resolvedUrl = resolveUrlWithBaseHref(href, baseUrl, baseHref);
    if (!resolvedUrl) {
      return;
    }
    const text = $(element).text().replaceAll(/\s+/g, " ").trim();
    const existing = linksByUrl.get(resolvedUrl);
    if (existing === undefined) {
      linksByUrl.set(resolvedUrl, text);
    } else if (existing === "" && text !== "") {
      linksByUrl.set(resolvedUrl, text);
    }
  });

  return Array.from(linksByUrl, ([url, text]) => ({ url, text }));
}
