// TODO: refactor

import type { AnyNode, Cheerio } from "cheerio";
import { load } from "cheerio"; // rustified
import type { ScrapeOptions } from "../../../controllers/v2/types";
import { transformHtml, transformHtmlChecked } from "@mendable/firecrawl-rs";
import { logger } from "../../../lib/logger";
import { config } from "../../../config";

const excludeNonMainTags = [
  "header",
  "footer",
  "nav",
  "aside",
  ".header",
  ".top",
  ".navbar",
  "#header",
  ".footer",
  ".bottom",
  "#footer",
  ".sidebar",
  ".side",
  ".aside",
  "#sidebar",
  ".modal",
  ".modal-container",
  ".popup",
  "#modal",
  ".overlay",
  ".ad",
  ".ads",
  ".advert",
  "#ad",
  ".lang-selector",
  ".language",
  "#language-selector",
  ".social",
  ".social-media",
  ".social-links",
  "#social",
  ".menu",
  ".navigation",
  "#nav",
  ".breadcrumbs",
  "#breadcrumbs",
  ".share",
  "#share",
  ".widget",
  "#widget",
  ".cookie",
  "#cookie",
  '[aria-label="Cookie consent" i]',
  '[role="dialog"][aria-hidden="true"]',
  ".grecaptcha-badge",
  '[data-original-tag="iframe"][src*="google.com/recaptcha/"]',
  '[data-original-tag="iframe"][src*="recaptcha.net/recaptcha/"]',
  '[data-original-tag="iframe"][src*="hcaptcha.com"]',
  '[data-original-tag="iframe"][src*="challenges.cloudflare.com"]',
];

// Inlined documents of embedded players hold only player chrome, never page content.
const emptyNonMainFrames = [
  '[data-original-tag="iframe"][src*="player.vimeo.com/"]',
  '[data-original-tag="iframe"][src*="youtube.com/embed/"]',
  '[data-original-tag="iframe"][src*="youtube-nocookie.com/embed/"]',
];

// CMS-declared main content containers: nothing inside them is stripped as non-main.
const mainContentRoots = ['[data-cprole="mainContentContainer"]'];

// Headers inside main or article are section headers, not site-wide banners.
const headerNonMainSelectors = new Set(["header", ".header", "#header"]);
const headerContentAncestors = "main, article";

const HAS_MAIN_OR_ARTICLE_RE = /<(?:main|article)\b/i;
const HAS_HEADER_CANDIDATE_RE = /(?:<header\b|\bheader\b)/i;
const H1_TAG_RE = /<h1\b/gi;
const HEADING_TAG_RE = /<h[1-6]\b/gi;

export type OnlyMainContentSectionHeadersMode = "off" | "shadow" | "enforce";

export function getOnlyMainContentSectionHeadersMode(
  env: Record<string, string | undefined> = process.env,
): OnlyMainContentSectionHeadersMode {
  const raw = env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE?.trim().toLowerCase();
  if (raw === "off" || raw === "enforce" || raw === "shadow") {
    return raw;
  }
  return "shadow";
}

function countTagMatches(html: string, pattern: RegExp): number {
  return html.match(pattern)?.length ?? 0;
}

const forceIncludeMainTags = [
  "#main",
  ...mainContentRoots,
  ".swoogo-cols",
  ".swoogo-text",
  ".swoogo-table-div",
  ".swoogo-space",
  ".swoogo-alert",
  ".swoogo-sponsors",
  ".swoogo-title",
  ".swoogo-tabs",
  ".swoogo-logo",
  ".swoogo-image",
  ".swoogo-button",
  ".swoogo-agenda",
];

const transformHtmlCheerio = (
  html: string,
  url: string,
  scrapeOptions: ScrapeOptions,
  preserveSectionHeaders: boolean,
): string => {
  let soup = load(html);

  // remove unwanted elements
  if (
    scrapeOptions.includeTags &&
    scrapeOptions.includeTags.some(x => x.trim().length !== 0)
  ) {
    // Create a new root element to hold the tags to keep
    const newRoot = load("<div></div>")("div");
    scrapeOptions.includeTags.forEach(tag => {
      soup(tag).each((_, element) => {
        newRoot.append(soup(element).clone());
      });
    });

    soup = load(newRoot.html() ?? "");
  }

  soup("script, style, noscript, meta, head").remove();

  if (
    scrapeOptions.excludeTags &&
    scrapeOptions.excludeTags.some(x => x.trim().length !== 0)
  ) {
    scrapeOptions.excludeTags.forEach(tag => {
      let elementsToRemove: Cheerio<AnyNode>;
      if (tag.startsWith("*") && tag.endsWith("*")) {
        let classMatch = false;

        const regexPattern = new RegExp(tag.slice(1, -1), "i");
        elementsToRemove = soup("*").filter((i, element) => {
          if (element.type === "tag") {
            const attributes = element.attribs;
            const tagNameMatches = regexPattern.test(element.name);
            const attributesMatch = Object.keys(attributes).some(attr =>
              regexPattern.test(`${attr}="${attributes[attr]}"`),
            );
            if (tag.startsWith("*.")) {
              classMatch = Object.keys(attributes).some(attr =>
                regexPattern.test(`class="${attributes[attr]}"`),
              );
            }
            return tagNameMatches || attributesMatch || classMatch;
          }
          return false;
        });
      } else {
        elementsToRemove = soup(tag);
      }
      elementsToRemove.remove();
    });
  }

  if (scrapeOptions.onlyMainContent) {
    const forceIncludeFilter = forceIncludeMainTags
      .map(x => `:not(${x}):not(:has(${x}))`)
      .join("");
    const mainContentRootSelector = mainContentRoots.join(",");

    excludeNonMainTags.forEach(tag => {
      const ancestorSelector =
        preserveSectionHeaders && headerNonMainSelectors.has(tag)
          ? `${mainContentRootSelector}, ${headerContentAncestors}`
          : mainContentRootSelector;
      const elementsToRemove = soup(tag)
        .filter(forceIncludeFilter)
        .filter((_, el) => soup(el).parents(ancestorSelector).length === 0);

      elementsToRemove.remove();
    });

    soup(emptyNonMainFrames.join(",")).empty();
  }

  // always return biggest image
  soup("img[srcset]").each((_, el) => {
    const sizes = el.attribs.srcset.split(",").map(x => {
      const tok = x.trim().split(" ");
      return {
        url: tok[0],
        size: Number.parseInt((tok[1] ?? "1x").slice(0, -1), 10),
        isX: (tok[1] ?? "").endsWith("x"),
      };
    });

    if (sizes.every(x => x.isX) && el.attribs.src) {
      sizes.push({
        url: el.attribs.src,
        size: 1,
        isX: true,
      });
    }

    sizes.sort((a, b) => b.size - a.size);

    el.attribs.src = sizes[0]?.url;
  });

  // absolute links
  soup("img[src]").each((_, el) => {
    try {
      el.attribs.src = new URL(el.attribs.src, url).href;
    } catch {
      // Leave malformed src unchanged.
    }
  });
  soup("a[href]").each((_, el) => {
    try {
      el.attribs.href = new URL(el.attribs.href, url).href;
    } catch {
      // Leave malformed href unchanged.
    }
  });

  return soup.html();
};

const transformHtmlSingle = async (
  html: string,
  url: string,
  scrapeOptions: ScrapeOptions,
  preserveSectionHeaders: boolean,
  suppressFallbackWarn = false,
  checkMisfire = true,
): Promise<string> => {
  try {
    const opts = {
      html,
      url,
      includeTags: (scrapeOptions.includeTags ?? [])
        .map(x => x.trim())
        .filter(x => x.length !== 0),
      excludeTags: (scrapeOptions.excludeTags ?? [])
        .map(x => x.trim())
        .filter(x => x.length !== 0),
      onlyMainContent: scrapeOptions.onlyMainContent,
      preserveSectionHeaders,
    };
    const mode = config.ONLY_MAIN_CONTENT_MISFIRE_FALLBACK;
    if (!opts.onlyMainContent || !checkMisfire || mode === "off") {
      return await transformHtml(opts);
    }
    const result = await transformHtmlChecked(opts, mode === "enforce");
    if (result.mainContentMisfired) {
      logger.info("Main content rules stripped most of the page's prose", {
        module: "scrapeURL",
        method: "htmlTransform",
        event: "only_main_content_misfire",
        mode,
      });
    }
    return result.html;
  } catch (error: unknown) {
    if (!suppressFallbackWarn) {
      logger.warn(
        "Failed to call html-transformer! Falling back to cheerio...",
        {
          error,
          module: "scrapeURL",
          method: "htmlTransform",
        },
      );
    }
  }

  return transformHtmlCheerio(html, url, scrapeOptions, preserveSectionHeaders);
};

const runSectionHeadersShadow = async (
  html: string,
  url: string,
  scrapeOptions: ScrapeOptions,
  baseline: string,
): Promise<void> => {
  const startedAt = performance.now();
  const candidate = await transformHtmlSingle(
    html,
    url,
    scrapeOptions,
    true,
    true,
    false,
  );
  const shadowDurationMs =
    Math.round((performance.now() - startedAt) * 100) / 100;

  if (candidate !== baseline) {
    const baselineH1Count = countTagMatches(baseline, H1_TAG_RE);
    const candidateH1Count = countTagMatches(candidate, H1_TAG_RE);
    const baselineHeadingCount = countTagMatches(baseline, HEADING_TAG_RE);
    const candidateHeadingCount = countTagMatches(candidate, HEADING_TAG_RE);

    logger.info("only_main_content_section_headers_shadow", {
      canonicalLog: "only_main_content_section_headers_shadow",
      mode: "shadow",
      baseline_html_len: baseline.length,
      candidate_html_len: candidate.length,
      html_len_delta: candidate.length - baseline.length,
      baseline_h1_count: baselineH1Count,
      candidate_h1_count: candidateH1Count,
      h1_count_delta: candidateH1Count - baselineH1Count,
      baseline_heading_count: baselineHeadingCount,
      candidate_heading_count: candidateHeadingCount,
      heading_count_delta: candidateHeadingCount - baselineHeadingCount,
      shadow_duration_ms: shadowDurationMs,
    });
  }
};

export const htmlTransform = async (
  html: string,
  url: string,
  scrapeOptions: ScrapeOptions,
) => {
  if (!scrapeOptions.onlyMainContent) {
    return transformHtmlSingle(html, url, scrapeOptions, false);
  }

  const mode = getOnlyMainContentSectionHeadersMode();
  if (mode === "enforce") {
    return transformHtmlSingle(html, url, scrapeOptions, true);
  }

  const baseline = await transformHtmlSingle(html, url, scrapeOptions, false);

  if (
    mode === "shadow" &&
    HAS_MAIN_OR_ARTICLE_RE.test(html) &&
    HAS_HEADER_CANDIDATE_RE.test(html)
  ) {
    // Run detached so shadow comparison never adds latency to the scrape path.
    void runSectionHeadersShadow(html, url, scrapeOptions, baseline).catch(
      () => {},
    );
  }

  return baseline;
};
