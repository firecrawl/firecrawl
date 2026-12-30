import { load } from "cheerio";
import type { Cheerio, CheerioAPI } from "cheerio";
import type { AnyNode } from "domhandler";
import { logger } from "../../../lib/logger";
import { extractImages as _extractImages } from "@mendable/firecrawl-rs";

export type ImageCandidateSource =
  | "img"
  | "picture"
  | "meta"
  | "link-icon"
  | "background"
  | "video-poster";

export interface ImageContextHints {
  className?: string;
  id?: string;
  role?: string;
  ariaLabel?: string;
  inHeaderOrNav?: boolean;
  inFooter?: boolean;
  inLinkToHome?: boolean;
  isSvg?: boolean;
  isInlineDataUri?: boolean;
}

export interface ExtractedImageCandidate {
  url: string;
  alt: string | null;
  htmlWidth?: number;
  htmlHeight?: number;
  source: ImageCandidateSource;
  contextHints: ImageContextHints;
}

function parsePositiveInt(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }
  const trimmed = value.trim();
  const match = /^(\d+)(?:\.\d+)?(?:px)?$/i.exec(trimmed);
  if (!match) {
    return undefined;
  }
  const num = Number.parseInt(match[1], 10);
  return Number.isFinite(num) && num > 0 && num <= 65_536 ? num : undefined;
}

interface OptionalDimensions {
  width?: number;
  height?: number;
}

function parseStyleDimensions(style: string | undefined): OptionalDimensions {
  if (!style) {
    return {};
  }
  const widthMatch = /(?:^|;)\s*width\s*:\s*(\d+(?:\.\d+)?)px\b/i.exec(style);
  const heightMatch = /(?:^|;)\s*height\s*:\s*(\d+(?:\.\d+)?)px\b/i.exec(style);
  return {
    width: parsePositiveInt(widthMatch?.[1]),
    height: parsePositiveInt(heightMatch?.[1]),
  };
}

function parseLinkSizes(sizes: string | undefined): OptionalDimensions {
  if (!sizes) {
    return {};
  }
  let bestArea = 0;
  let best: OptionalDimensions = {};
  for (const token of sizes.trim().split(/\s+/)) {
    const match = /^(\d+)x(\d+)$/i.exec(token);
    if (!match) {
      continue;
    }
    const width = parsePositiveInt(match[1]);
    const height = parsePositiveInt(match[2]);
    if (width && height && width * height > bestArea) {
      bestArea = width * height;
      best = { width, height };
    }
  }
  return best;
}

function parseSrcsetUrls(srcset: string): Array<string> {
  const urls: Array<string> = [];
  const trimmed = srcset.trim();
  if (!trimmed) {
    return urls;
  }

  let i = 0;
  const len = trimmed.length;
  while (i < len) {
    // Skip leading whitespace and stray commas
    while (i < len && (trimmed[i] === "," || /\s/.test(trimmed[i]))) {
      i++;
    }
    if (i >= len) {
      break;
    }

    // Data URIs contain a comma right after `;base64` (e.g. data:image/png;base64,AAA 1x)
    const start = i;
    if (trimmed.slice(i, i + 5).toLowerCase() === "data:") {
      while (i < len && !/\s/.test(trimmed[i])) {
        i++;
      }
      const candidate = trimmed.slice(start, i).replace(/,+$/, "");
      if (candidate) {
        urls.push(candidate);
      }
    } else {
      // Scan URL until whitespace, or a comma followed by whitespace/end (handles CDN paths like w_800,q_auto)
      while (i < len && !/\s/.test(trimmed[i])) {
        if (trimmed[i] === "," && (i + 1 >= len || /\s/.test(trimmed[i + 1]))) {
          break;
        }
        i++;
      }
      const candidate = trimmed.slice(start, i);
      if (candidate) {
        urls.push(candidate);
      }
    }

    // Advance past optional descriptor until next comma
    while (i < len && trimmed[i] !== ",") {
      i++;
    }
    if (i < len && trimmed[i] === ",") {
      i++;
    }
  }

  return urls;
}

function normalizeAlt(raw: string | undefined): string | null {
  if (raw === undefined) {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isLinkToHome($el: Cheerio<AnyNode>, baseUrl: string): boolean {
  const anchor = $el.closest("a[href]");
  if (anchor.length === 0) {
    return false;
  }
  const href = anchor.attr("href")?.trim();
  if (!href) {
    return false;
  }
  if (href === "/") {
    return true;
  }
  try {
    const resolved = new URL(href, baseUrl);
    const base = new URL(baseUrl);
    return (
      resolved.origin === base.origin &&
      (resolved.pathname === "/" || resolved.pathname === "")
    );
  } catch {
    return false;
  }
}

function isSvgUrl(url: string): boolean {
  if (url.toLowerCase().startsWith("data:image/svg+xml")) {
    return true;
  }
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    return pathname.endsWith(".svg") || pathname.endsWith(".svgz");
  } catch {
    return false;
  }
}

function buildUrlContextHints(url: string): ImageContextHints {
  const hints: ImageContextHints = {};
  if (isSvgUrl(url)) {
    hints.isSvg = true;
  }
  if (url.startsWith("data:")) {
    hints.isInlineDataUri = true;
  }
  return hints;
}

function buildContextHints(
  $: CheerioAPI,
  element: AnyNode,
  url: string,
  baseUrl: string,
): ImageContextHints {
  const $el = $(element);
  const hints = buildUrlContextHints(url);
  const className = $el.attr("class")?.trim();
  const id = $el.attr("id")?.trim();
  const role = $el.attr("role")?.trim();
  const ariaLabel = $el.attr("aria-label")?.trim();
  if (className) {
    hints.className = className;
  }
  if (id) {
    hints.id = id;
  }
  if (role) {
    hints.role = role;
  }
  if (ariaLabel) {
    hints.ariaLabel = ariaLabel;
  }
  if (
    $el.closest("header, nav, [role='banner'], [role='navigation']").length > 0
  ) {
    hints.inHeaderOrNav = true;
  }
  if ($el.closest("footer, [role='contentinfo']").length > 0) {
    hints.inFooter = true;
  }
  if (isLinkToHome($el, baseUrl)) {
    hints.inLinkToHome = true;
  }
  return hints;
}

function isValidImageUrl(url: string): boolean {
  if (!url) {
    return false;
  }
  if (url.toLowerCase().startsWith("javascript:")) {
    return false;
  }
  try {
    new URL(url);
    return true;
  } catch {
    return false;
  }
}

function resolveImageUrl(
  src: string,
  baseUrl: string,
  baseHref: string = "",
): string {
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
    // Skip data URIs and blob URLs
    if (src.startsWith("data:") || src.startsWith("blob:")) {
      return src;
    }

    // Handle absolute URLs
    if (src.startsWith("http://") || src.startsWith("https://")) {
      return src;
    }

    // Handle protocol-relative URLs. Use resolutionBase so <base href>
    // supplies the scheme, and fall back to the page URL if it cannot be parsed.
    if (src.startsWith("//")) {
      try {
        return new URL(src, resolutionBase).href;
      } catch {
        return new URL(src, baseUrl).href;
      }
    }

    // Handle relative URLs
    return new URL(src, resolutionBase).href;
  } catch (error: unknown) {
    logger.debug("Failed to resolve image URL", {
      src,
      baseUrl,
      error,
      module: "scrapeURL",
      method: "extractImages",
    });
    return "";
  }
}

async function extractImagesCheerio(
  html: string,
  baseUrl: string,
): Promise<Array<string>> {
  const $ = load(html);
  const baseHref = $("base[href]").first().attr("href") || "";
  const images: Set<string> = new Set();

  // Extract from <img> tags
  $("img").each((_, element) => {
    const src = $(element).attr("src");
    if (src) {
      const resolvedUrl = resolveImageUrl(src.trim(), baseUrl, baseHref);
      if (resolvedUrl) {
        images.add(resolvedUrl);
      }
    }

    // Also check data-src for lazy-loaded images
    const dataSrc = $(element).attr("data-src");
    if (dataSrc) {
      const resolvedUrl = resolveImageUrl(dataSrc.trim(), baseUrl, baseHref);
      if (resolvedUrl) {
        images.add(resolvedUrl);
      }
    }

    // Check srcset for responsive images
    const srcset = $(element).attr("srcset");
    if (srcset) {
      // Parse srcset: "url1 1x, url2 2x, ..."
      const urls = srcset.split(",").map(s => s.trim().split(/\s+/)[0]);
      urls.forEach(url => {
        if (url) {
          const resolvedUrl = resolveImageUrl(url, baseUrl, baseHref);
          if (resolvedUrl) {
            images.add(resolvedUrl);
          }
        }
      });
    }
  });

  // Extract from <picture> elements
  $("picture source").each((_, element) => {
    const srcset = $(element).attr("srcset");
    if (srcset) {
      const urls = srcset.split(",").map(s => s.trim().split(/\s+/)[0]);
      urls.forEach(url => {
        if (url) {
          const resolvedUrl = resolveImageUrl(url, baseUrl, baseHref);
          if (resolvedUrl) {
            images.add(resolvedUrl);
          }
        }
      });
    }
  });

  // Extract from meta tags (Open Graph, Twitter Cards)
  const metaImages = [
    $('meta[property="og:image"]').attr("content"),
    $('meta[property="og:image:url"]').attr("content"),
    $('meta[property="og:image:secure_url"]').attr("content"),
    $('meta[name="twitter:image"]').attr("content"),
    $('meta[name="twitter:image:src"]').attr("content"),
    $('meta[itemprop="image"]').attr("content"),
  ];

  metaImages.forEach(src => {
    if (src) {
      const resolvedUrl = resolveImageUrl(src.trim(), baseUrl, baseHref);
      if (resolvedUrl) {
        images.add(resolvedUrl);
      }
    }
  });

  // Extract from link tags (apple-touch-icon, etc.)
  $(
    'link[rel*="icon"], link[rel*="apple-touch-icon"], link[rel*="image_src"]',
  ).each((_, element) => {
    const href = $(element).attr("href");
    if (href) {
      const resolvedUrl = resolveImageUrl(href.trim(), baseUrl, baseHref);
      if (resolvedUrl) {
        images.add(resolvedUrl);
      }
    }
  });

  // Extract background images from inline styles
  $("[style*='background-image' i]").each((_, element) => {
    const style = $(element).attr("style") || "";
    const matches = style.match(
      /background-image:\s*url\(['"]?([^'")]+)['"]?\)/gi,
    );
    if (matches) {
      matches.forEach(match => {
        const urlMatch = match.match(/url\(['"]?([^'")]+)['"]?\)/i);
        if (urlMatch && urlMatch[1]) {
          const resolvedUrl = resolveImageUrl(
            urlMatch[1].trim(),
            baseUrl,
            baseHref,
          );
          if (resolvedUrl) {
            images.add(resolvedUrl);
          }
        }
      });
    }
  });

  // Extract from video poster attributes
  $("video[poster]").each((_, element) => {
    const poster = $(element).attr("poster");
    if (poster) {
      const resolvedUrl = resolveImageUrl(poster.trim(), baseUrl, baseHref);
      if (resolvedUrl) {
        images.add(resolvedUrl);
      }
    }
  });

  // Filter out invalid URLs and convert Set to Array
  return Array.from(images).filter(url => {
    try {
      // Skip javascript: URLs for security
      if (url.toLowerCase().startsWith("javascript:")) {
        return false;
      }
      new URL(url);
      return true;
    } catch {
      return false;
    }
  });
}

export async function extractImages(
  html: string,
  baseUrl: string,
): Promise<Array<string>> {
  try {
    return await _extractImages(html, baseUrl);
  } catch (error: unknown) {
    logger.warn("Failed to call html-transformer! Falling back to cheerio...", {
      error,
      module: "scrapeURL",
      method: "extractImages",
    });

    // Fallback to Cheerio implementation
    return await extractImagesCheerio(html, baseUrl);
  }
}

export function extractImageCandidates(
  html: string,
  baseUrl: string,
): Array<ExtractedImageCandidate> {
  const $ = load(html);
  const baseHref = $("base[href]").first().attr("href") || "";
  const byUrl = new Map<string, ExtractedImageCandidate>();

  const upsert = (candidate: ExtractedImageCandidate) => {
    if (!isValidImageUrl(candidate.url)) {
      return;
    }
    const existing = byUrl.get(candidate.url);
    if (!existing) {
      byUrl.set(candidate.url, candidate);
      return;
    }
    if (existing.alt === null && candidate.alt !== null) {
      existing.alt = candidate.alt;
    }
    if (candidate.source === "link-icon" && existing.source !== "link-icon") {
      existing.source = "link-icon";
    }
    if (existing.htmlWidth === undefined && candidate.htmlWidth !== undefined) {
      existing.htmlWidth = candidate.htmlWidth;
    }
    if (
      existing.htmlHeight === undefined &&
      candidate.htmlHeight !== undefined
    ) {
      existing.htmlHeight = candidate.htmlHeight;
    }
    existing.contextHints = {
      ...candidate.contextHints,
      ...existing.contextHints,
      inHeaderOrNav:
        existing.contextHints.inHeaderOrNav ||
        candidate.contextHints.inHeaderOrNav ||
        undefined,
      inFooter:
        existing.contextHints.inFooter ||
        candidate.contextHints.inFooter ||
        undefined,
      inLinkToHome:
        existing.contextHints.inLinkToHome ||
        candidate.contextHints.inLinkToHome ||
        undefined,
      isSvg:
        existing.contextHints.isSvg ||
        candidate.contextHints.isSvg ||
        undefined,
      isInlineDataUri:
        existing.contextHints.isInlineDataUri ||
        candidate.contextHints.isInlineDataUri ||
        undefined,
    };
  };

  // Extract from <img> tags
  $("img").each((_, element) => {
    const $el = $(element);
    const alt = normalizeAlt($el.attr("alt"));
    const styleDims = parseStyleDimensions($el.attr("style"));
    const htmlWidth = parsePositiveInt($el.attr("width")) ?? styleDims.width;
    const htmlHeight = parsePositiveInt($el.attr("height")) ?? styleDims.height;

    const addImgUrl = (raw: string | undefined, includeHtmlDims: boolean) => {
      const trimmed = raw?.trim();
      if (!trimmed) {
        return;
      }
      const resolvedUrl = resolveImageUrl(trimmed, baseUrl, baseHref);
      if (!resolvedUrl) {
        return;
      }
      const candidate: ExtractedImageCandidate = {
        url: resolvedUrl,
        alt,
        source: "img",
        contextHints: buildContextHints($, element, resolvedUrl, baseUrl),
      };
      if (includeHtmlDims) {
        if (htmlWidth !== undefined) {
          candidate.htmlWidth = htmlWidth;
        }
        if (htmlHeight !== undefined) {
          candidate.htmlHeight = htmlHeight;
        }
      }
      upsert(candidate);
    };

    addImgUrl($el.attr("src"), true);
    addImgUrl($el.attr("data-src"), true);
    addImgUrl($el.attr("data-lazy-src"), true);

    // Do not copy <img> display width/height onto responsive srcset variants, whose natural sizes differ.
    const srcset = $el.attr("srcset");
    if (srcset) {
      for (const rawUrl of parseSrcsetUrls(srcset)) {
        addImgUrl(rawUrl, false);
      }
    }
  });

  // Extract from <picture> elements (inheriting alt/context from sibling <img>, not display dimensions)
  $("picture source").each((_, element) => {
    const $source = $(element);
    const srcset = $source.attr("srcset");
    if (!srcset) {
      return;
    }
    const $img = $source.parent("picture").find("img").first();
    const alt = $img.length > 0 ? normalizeAlt($img.attr("alt")) : null;
    const contextElement = $img.length > 0 ? $img[0] : element;

    for (const rawUrl of parseSrcsetUrls(srcset)) {
      const trimmed = rawUrl.trim();
      if (!trimmed) {
        continue;
      }
      const resolvedUrl = resolveImageUrl(trimmed, baseUrl, baseHref);
      if (!resolvedUrl) {
        continue;
      }
      upsert({
        url: resolvedUrl,
        alt,
        source: "picture",
        contextHints: buildContextHints(
          $,
          contextElement,
          resolvedUrl,
          baseUrl,
        ),
      });
    }
  });

  // Extract from meta tags (Open Graph, Twitter Cards) — iterate every matching tag
  const ogAlts = $('meta[property="og:image:alt"]')
    .toArray()
    .map(el => normalizeAlt($(el).attr("content")));
  const ogWidths = $('meta[property="og:image:width"]')
    .toArray()
    .map(el => parsePositiveInt($(el).attr("content")));
  const ogHeights = $('meta[property="og:image:height"]')
    .toArray()
    .map(el => parsePositiveInt($(el).attr("content")));
  const twitterAlts = $('meta[name="twitter:image:alt"]')
    .toArray()
    .map(el => normalizeAlt($(el).attr("content")));

  const addMetaSelector = (
    selector: string,
    getMeta: (index: number) => {
      alt: string | null;
      width?: number;
      height?: number;
    },
  ) => {
    $(selector).each((index, element) => {
      const trimmed = $(element).attr("content")?.trim();
      if (!trimmed) {
        return;
      }
      const resolvedUrl = resolveImageUrl(trimmed, baseUrl, baseHref);
      if (!resolvedUrl) {
        return;
      }
      const meta = getMeta(index);
      upsert({
        url: resolvedUrl,
        alt: meta.alt,
        htmlWidth: meta.width,
        htmlHeight: meta.height,
        source: "meta",
        contextHints: buildUrlContextHints(resolvedUrl),
      });
    });
  };

  addMetaSelector('meta[property="og:image"]', idx => ({
    alt: ogAlts[idx] ?? ogAlts[0] ?? null,
    width: ogWidths[idx] ?? ogWidths[0],
    height: ogHeights[idx] ?? ogHeights[0],
  }));
  addMetaSelector('meta[property="og:image:url"]', idx => ({
    alt: ogAlts[idx] ?? ogAlts[0] ?? null,
    width: ogWidths[idx] ?? ogWidths[0],
    height: ogHeights[idx] ?? ogHeights[0],
  }));
  addMetaSelector('meta[property="og:image:secure_url"]', idx => ({
    alt: ogAlts[idx] ?? ogAlts[0] ?? null,
    width: ogWidths[idx] ?? ogWidths[0],
    height: ogHeights[idx] ?? ogHeights[0],
  }));
  addMetaSelector('meta[name="twitter:image"]', idx => ({
    alt: twitterAlts[idx] ?? twitterAlts[0] ?? ogAlts[0] ?? null,
  }));
  addMetaSelector('meta[name="twitter:image:src"]', idx => ({
    alt: twitterAlts[idx] ?? twitterAlts[0] ?? ogAlts[0] ?? null,
  }));
  addMetaSelector('meta[itemprop="image"]', () => ({
    alt: null,
  }));

  // Extract from link tags (apple-touch-icon, favicon, image_src)
  $(
    'link[rel*="icon"], link[rel*="apple-touch-icon"], link[rel*="image_src"]',
  ).each((_, element) => {
    const $el = $(element);
    const href = $el.attr("href")?.trim();
    if (!href) {
      return;
    }
    const resolvedUrl = resolveImageUrl(href, baseUrl, baseHref);
    if (!resolvedUrl) {
      return;
    }
    const sizes = parseLinkSizes($el.attr("sizes"));
    upsert({
      url: resolvedUrl,
      alt: null,
      htmlWidth: sizes.width,
      htmlHeight: sizes.height,
      source: "link-icon",
      contextHints: buildUrlContextHints(resolvedUrl),
    });
  });

  // Extract background images from inline styles (omit container box dimensions)
  $("[style*='background-image' i]").each((_, element) => {
    const $el = $(element);
    const style = $el.attr("style") || "";
    const matches = style.match(
      /background-image:\s*url\(['"]?([^'")]+)['"]?\)/gi,
    );
    if (!matches) {
      return;
    }
    for (const match of matches) {
      const urlMatch = match.match(/url\(['"]?([^'")]+)['"]?\)/i);
      const rawUrl = urlMatch?.[1]?.trim();
      if (rawUrl) {
        const resolvedUrl = resolveImageUrl(rawUrl, baseUrl, baseHref);
        if (!resolvedUrl) {
          continue;
        }
        upsert({
          url: resolvedUrl,
          alt: normalizeAlt($el.attr("aria-label")),
          source: "background",
          contextHints: buildContextHints($, element, resolvedUrl, baseUrl),
        });
      }
    }
  });

  // Extract from video poster attributes
  $("video[poster]").each((_, element) => {
    const $el = $(element);
    const poster = $el.attr("poster")?.trim();
    if (!poster) {
      return;
    }
    const resolvedUrl = resolveImageUrl(poster, baseUrl, baseHref);
    if (!resolvedUrl) {
      return;
    }
    const styleDims = parseStyleDimensions($el.attr("style"));
    upsert({
      url: resolvedUrl,
      alt: normalizeAlt($el.attr("aria-label")),
      htmlWidth: parsePositiveInt($el.attr("width")) ?? styleDims.width,
      htmlHeight: parsePositiveInt($el.attr("height")) ?? styleDims.height,
      source: "video-poster",
      contextHints: buildContextHints($, element, resolvedUrl, baseUrl),
    });
  });

  return Array.from(byUrl.values());
}
