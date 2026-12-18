import { load } from "cheerio"; // rustified
import { z } from "zod";
import type {
  Document,
  DocumentAlternateLink,
  DocumentHeading,
} from "../../../controllers/v2/types";
import type { JsonObject } from "../../../lib/json-types";
import { jsonObjectSchema } from "../../../lib/json-types";
import type { Meta } from "..";
import {
  extractBaseHref as _extractBaseHref,
  extractMetadata as _extractMetadata,
} from "@mendable/firecrawl-rs";

const MAX_METADATA_HEADINGS = 500;
const MAX_METADATA_HEADING_CHARS = 1000;
const MAX_METADATA_ALTERNATES = 500;
const MAX_JSON_LD_ITEMS = 50;
const MAX_JSON_LD_BLOCK_BYTES = 256 * 1024;
const MAX_JSON_LD_TOTAL_BYTES = 256 * 1024;

const RESERVED_STRUCTURED_METADATA_KEYS = new Set([
  "canonicalUrl",
  "author",
  "alternates",
  "headings",
  "jsonLd",
  "scrapeId",
]);

const rawAlternateSchema = z.object({
  href: z.string(),
  hreflang: z.string().optional(),
  type: z.string().optional(),
  title: z.string().optional(),
});

const rawAlternatesArraySchema = z.array(rawAlternateSchema);

function resolveAbsoluteUrl(
  rawHref: string,
  baseUrl: string,
): string | undefined {
  const trimmed = rawHref.trim();
  if (!trimmed) {
    return undefined;
  }
  try {
    return new URL(trimmed, baseUrl).href;
  } catch {
    return undefined;
  }
}

function hasRelToken(rel: string | undefined, expected: string): boolean {
  if (!rel) {
    return false;
  }
  const target = expected.toLowerCase();
  return rel
    .split(/\s+/)
    .some(token => token.length > 0 && token.toLowerCase() === target);
}

function resolveAlternates(
  rawAlternates: unknown,
  baseUrl: string,
): Array<DocumentAlternateLink> | undefined {
  const parsed = rawAlternatesArraySchema.safeParse(rawAlternates);
  if (!parsed.success) {
    return undefined;
  }

  const resolved: Array<DocumentAlternateLink> = [];
  for (const item of parsed.data) {
    if (resolved.length >= MAX_METADATA_ALTERNATES) {
      break;
    }
    const href = resolveAbsoluteUrl(item.href, baseUrl);
    if (!href) {
      continue;
    }
    const entry: DocumentAlternateLink = { href };
    if (item.hreflang) {
      entry.hreflang = item.hreflang;
    }
    if (item.type) {
      entry.type = item.type;
    }
    if (item.title) {
      entry.title = item.title;
    }
    resolved.push(entry);
  }

  return resolved.length > 0 ? resolved : undefined;
}

function parseJsonLdObject(value: unknown): JsonObject | undefined {
  const parsed = jsonObjectSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function truncateChars(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  const chars = Array.from(text);
  return chars.length <= maxChars ? text : chars.slice(0, maxChars).join("");
}

async function extractMetadataRust(
  meta: Meta,
  html: string,
  baseUrl?: string,
): Promise<Partial<Document["metadata"]>> {
  const pageUrl = baseUrl ?? meta.rewrittenUrl ?? meta.url;
  let effectiveBaseUrl = pageUrl;
  try {
    effectiveBaseUrl = await _extractBaseHref(html, pageUrl);
  } catch (error: unknown) {
    meta.logger.debug("Failed to extract base href for metadata resolution", {
      error,
    });
  }
  const {
    favicon: _favicon,
    canonicalUrl: _canonicalUrl,
    alternates: _alternates,
    ...fromRust
  } = await _extractMetadata(html);

  let favicon: string | undefined = undefined;
  if (typeof _favicon === "string" && _favicon.length > 0) {
    try {
      favicon = new URL(_favicon, effectiveBaseUrl).href;
    } catch (error: unknown) {
      meta.logger.debug("Failed to resolve favicon URL", {
        favicon: _favicon,
        error,
      });
    }
  }

  let canonicalUrl: string | undefined = undefined;
  if (typeof _canonicalUrl === "string" && _canonicalUrl.trim().length > 0) {
    try {
      canonicalUrl = new URL(_canonicalUrl.trim(), effectiveBaseUrl).href;
    } catch (error: unknown) {
      meta.logger.debug("Failed to resolve canonical URL", {
        canonicalUrl: _canonicalUrl,
        error,
      });
    }
  }

  const alternates =
    _alternates !== undefined
      ? resolveAlternates(_alternates, effectiveBaseUrl)
      : undefined;

  const result: Partial<Document["metadata"]> = {
    ...fromRust,
    favicon,
    scrapeId: meta.id,
  };
  if (canonicalUrl !== undefined) {
    result.canonicalUrl = canonicalUrl;
  }
  if (alternates !== undefined) {
    result.alternates = alternates;
  }
  return result;
}

export async function extractMetadata(
  meta: Meta,
  html: string,
  baseUrl?: string,
): Promise<Partial<Document["metadata"]>> {
  const effectiveBaseUrl = baseUrl ?? meta.rewrittenUrl ?? meta.url;

  try {
    return await extractMetadataRust(meta, html, effectiveBaseUrl);
  } catch (error: unknown) {
    meta.logger.warn(
      "Failed to call html-transformer! Falling back to cheerio...",
      {
        error,
        module: "scrapeURL",
        method: "extractMetadata",
      },
    );
  }

  let title: string | undefined = undefined;
  let description: string | undefined = undefined;
  let favicon: string | undefined = undefined;
  let language: string | undefined = undefined;
  let keywords: string | undefined = undefined;
  let robots: string | undefined = undefined;
  let ogTitle: string | undefined = undefined;
  let ogDescription: string | undefined = undefined;
  let ogUrl: string | undefined = undefined;
  let ogImage: string | undefined = undefined;
  let ogAudio: string | undefined = undefined;
  let ogDeterminer: string | undefined = undefined;
  let ogLocale: string | undefined = undefined;
  let ogLocaleAlternate: Array<string> | undefined = undefined;
  let ogSiteName: string | undefined = undefined;
  let ogVideo: string | undefined = undefined;
  let dcTermsCreated: string | undefined = undefined;
  let dcDateCreated: string | undefined = undefined;
  let dcDate: string | undefined = undefined;
  let dcTermsType: string | undefined = undefined;
  let dcType: string | undefined = undefined;
  let dcTermsAudience: string | undefined = undefined;
  let dcTermsSubject: string | undefined = undefined;
  let dcSubject: string | undefined = undefined;
  let dcDescription: string | undefined = undefined;
  let dcTermsKeywords: string | undefined = undefined;
  let modifiedTime: string | undefined = undefined;
  let publishedTime: string | undefined = undefined;
  let articleTag: string | undefined = undefined;
  let articleSection: string | undefined = undefined;
  let canonicalUrl: string | undefined = undefined;
  let author: string | undefined = undefined;
  let alternates: Array<DocumentAlternateLink> | undefined = undefined;
  let headings: Array<DocumentHeading> | undefined = undefined;
  let jsonLd: Array<JsonObject> | undefined = undefined;
  const customMetadata: Record<string, string | Array<string>> = {};

  const soup = load(html);

  const rawBaseHref = soup("base[href]").first().attr("href")?.trim();
  const resolvedBaseUrl = rawBaseHref
    ? (resolveAbsoluteUrl(rawBaseHref, effectiveBaseUrl) ?? effectiveBaseUrl)
    : effectiveBaseUrl;

  try {
    title = soup("title").first().text().trim() || undefined;
    description = soup('meta[name="description"]').attr("content") || undefined;

    const faviconLink =
      soup('link[rel="icon"]').attr("href") ||
      soup('link[rel*="icon"]').first().attr("href") ||
      undefined;
    if (faviconLink) {
      favicon = resolveAbsoluteUrl(faviconLink, resolvedBaseUrl);
    }

    // Assuming the language is part of the URL as per the regex pattern
    language = soup("html").attr("lang") || undefined;

    keywords = soup('meta[name="keywords"]').attr("content") || undefined;
    robots = soup('meta[name="robots"]').attr("content") || undefined;
    ogTitle = soup('meta[property="og:title"]').attr("content") || undefined;
    ogDescription =
      soup('meta[property="og:description"]').attr("content") || undefined;
    ogUrl = soup('meta[property="og:url"]').attr("content") || undefined;
    ogImage = soup('meta[property="og:image"]').attr("content") || undefined;
    ogAudio = soup('meta[property="og:audio"]').attr("content") || undefined;
    ogDeterminer =
      soup('meta[property="og:determiner"]').attr("content") || undefined;
    ogLocale = soup('meta[property="og:locale"]').attr("content") || undefined;
    ogLocaleAlternate =
      soup('meta[property="og:locale:alternate"]')
        .map((i, el) => soup(el).attr("content"))
        .get() || undefined;
    ogSiteName =
      soup('meta[property="og:site_name"]').attr("content") || undefined;
    ogVideo = soup('meta[property="og:video"]').attr("content") || undefined;
    articleSection =
      soup('meta[name="article:section"]').attr("content") || undefined;
    articleTag = soup('meta[name="article:tag"]').attr("content") || undefined;
    publishedTime =
      soup('meta[property="article:published_time"]').attr("content") ||
      undefined;
    modifiedTime =
      soup('meta[property="article:modified_time"]').attr("content") ||
      undefined;
    dcTermsKeywords =
      soup('meta[name="dcterms.keywords"]').attr("content") || undefined;
    dcDescription =
      soup('meta[name="dc.description"]').attr("content") || undefined;
    dcSubject = soup('meta[name="dc.subject"]').attr("content") || undefined;
    dcTermsSubject =
      soup('meta[name="dcterms.subject"]').attr("content") || undefined;
    dcTermsAudience =
      soup('meta[name="dcterms.audience"]').attr("content") || undefined;
    dcType = soup('meta[name="dc.type"]').attr("content") || undefined;
    dcTermsType =
      soup('meta[name="dcterms.type"]').attr("content") || undefined;
    dcDate = soup('meta[name="dc.date"]').attr("content") || undefined;
    dcDateCreated =
      soup('meta[name="dc.date.created"]').attr("content") || undefined;
    dcTermsCreated =
      soup('meta[name="dcterms.created"]').attr("content") || undefined;

    try {
      // Extract all meta tags for custom metadata
      soup("meta").each((i, elem) => {
        try {
          const name =
            soup(elem).attr("name") ||
            soup(elem).attr("property") ||
            soup(elem).attr("itemprop");
          const content = soup(elem).attr("content");

          if (name && content) {
            if (RESERVED_STRUCTURED_METADATA_KEYS.has(name)) {
              return;
            }
            if (name === "description") {
              if (customMetadata[name] === undefined) {
                customMetadata[name] = content;
              } else {
                customMetadata[name] = Array.isArray(customMetadata[name])
                  ? [...customMetadata[name], content].join(", ")
                  : `${customMetadata[name]}, ${content}`;
              }
            } else {
              if (customMetadata[name] === undefined) {
                customMetadata[name] = content;
              } else if (Array.isArray(customMetadata[name])) {
                customMetadata[name].push(content);
              } else {
                customMetadata[name] = [customMetadata[name], content];
              }
            }
          }
        } catch (error: unknown) {
          meta.logger.error(`Error extracting custom metadata (in)`, { error });
        }
      });
    } catch (error: unknown) {
      meta.logger.error(`Error extracting custom metadata`, { error });
    }

    // Extract canonicalUrl and alternates from <link rel=... href=...>
    let seenCanonical = false;
    const extractedAlternates: Array<DocumentAlternateLink> = [];
    soup("link[rel][href]").each((_i, elem) => {
      const el = soup(elem);
      const rel = el.attr("rel");
      const rawHref = el.attr("href");
      if (!rawHref) {
        return;
      }

      if (!seenCanonical && hasRelToken(rel, "canonical") && rawHref.trim()) {
        seenCanonical = true;
        canonicalUrl = resolveAbsoluteUrl(rawHref, resolvedBaseUrl);
      }

      if (
        extractedAlternates.length < MAX_METADATA_ALTERNATES &&
        hasRelToken(rel, "alternate")
      ) {
        const href = resolveAbsoluteUrl(rawHref, resolvedBaseUrl);
        if (href) {
          const entry: DocumentAlternateLink = { href };
          const hreflang = el.attr("hreflang")?.trim();
          const type = el.attr("type")?.trim();
          const linkTitle = el.attr("title")?.trim();
          if (hreflang) {
            entry.hreflang = hreflang;
          }
          if (type) {
            entry.type = type;
          }
          if (linkTitle) {
            entry.title = linkTitle;
          }
          extractedAlternates.push(entry);
        }
      }
    });
    if (extractedAlternates.length > 0) {
      alternates = extractedAlternates;
    }

    // Extract author in priority order
    const authorCandidates: Array<{
      attr: "name" | "property" | "itemprop";
      value: string;
    }> = [
      { attr: "name", value: "author" },
      { attr: "property", value: "article:author" },
      { attr: "name", value: "article:author" },
      { attr: "property", value: "og:author" },
      { attr: "name", value: "og:author" },
      { attr: "property", value: "book:author" },
      { attr: "itemprop", value: "author" },
    ];
    for (const candidate of authorCandidates) {
      if (author !== undefined) {
        break;
      }
      soup("meta").each((_i, elem) => {
        if (author !== undefined) {
          return;
        }
        const attrVal = soup(elem).attr(candidate.attr);
        if (attrVal?.toLowerCase() === candidate.value) {
          const content = soup(elem).attr("content")?.trim();
          if (content) {
            author = content;
          }
        }
      });
    }

    // Extract headings (h1-h6) in document order before filtering
    const extractedHeadings: Array<DocumentHeading> = [];
    soup("h1, h2, h3, h4, h5, h6").each((_i, elem) => {
      if (extractedHeadings.length >= MAX_METADATA_HEADINGS) {
        return false;
      }
      const tagName = elem.tagName?.toLowerCase();
      const level =
        tagName === "h1"
          ? 1
          : tagName === "h2"
            ? 2
            : tagName === "h3"
              ? 3
              : tagName === "h4"
                ? 4
                : tagName === "h5"
                  ? 5
                  : tagName === "h6"
                    ? 6
                    : undefined;
      if (!level) {
        return;
      }
      const cloned = soup(elem).clone();
      cloned.find("script, style, noscript, template").remove();
      const collapsed = cloned.text().replaceAll(/\s+/g, " ").trim();
      if (!collapsed) {
        return;
      }
      extractedHeadings.push({
        level,
        text: truncateChars(collapsed, MAX_METADATA_HEADING_CHARS).trimEnd(),
      });
    });
    if (extractedHeadings.length > 0) {
      headings = extractedHeadings;
    }

    // Extract safely parsed JSON-LD blocks with size bounds
    const extractedJsonLd: Array<JsonObject> = [];
    let jsonLdTotalBytes = 0;
    soup("script[type]").each((_i, elem) => {
      if (
        extractedJsonLd.length >= MAX_JSON_LD_ITEMS ||
        jsonLdTotalBytes >= MAX_JSON_LD_TOTAL_BYTES
      ) {
        return false;
      }
      const scriptType = soup(elem)
        .attr("type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase();
      if (scriptType !== "application/ld+json") {
        return;
      }
      const rawText = soup(elem).text().trim();
      if (
        !rawText ||
        Buffer.byteLength(rawText, "utf8") > MAX_JSON_LD_BLOCK_BYTES
      ) {
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return;
      }
      const candidates: Array<JsonObject> = [];
      const singleObj = parseJsonLdObject(parsed);
      if (singleObj) {
        candidates.push(singleObj);
      } else if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const itemObj = parseJsonLdObject(item);
          if (itemObj) {
            candidates.push(itemObj);
          }
        }
      }
      for (const candidate of candidates) {
        if (extractedJsonLd.length >= MAX_JSON_LD_ITEMS) {
          break;
        }
        const serializedBytes = Buffer.byteLength(
          JSON.stringify(candidate),
          "utf8",
        );
        if (jsonLdTotalBytes + serializedBytes > MAX_JSON_LD_TOTAL_BYTES) {
          continue;
        }
        jsonLdTotalBytes += serializedBytes;
        extractedJsonLd.push(candidate);
      }
    });
    if (extractedJsonLd.length > 0) {
      jsonLd = extractedJsonLd;
    }
  } catch (error: unknown) {
    meta.logger.error(`Error extracting metadata`, { error });
  }

  const result: Partial<Document["metadata"]> = {
    title,
    description,
    favicon,
    language,
    keywords,
    robots,
    ogTitle,
    ogDescription,
    ogUrl,
    ogImage,
    ogAudio,
    ogDeterminer,
    ogLocale,
    ogLocaleAlternate,
    ogSiteName,
    ogVideo,
    dcTermsCreated,
    dcDateCreated,
    dcDate,
    dcTermsType,
    dcType,
    dcTermsAudience,
    dcTermsSubject,
    dcSubject,
    dcDescription,
    dcTermsKeywords,
    modifiedTime,
    publishedTime,
    articleTag,
    articleSection,
    ...customMetadata,
    scrapeId: meta.id,
  };

  if (canonicalUrl !== undefined) {
    result.canonicalUrl = canonicalUrl;
  }
  if (author !== undefined) {
    result.author = author;
  }
  if (alternates !== undefined) {
    result.alternates = alternates;
  }
  if (headings !== undefined) {
    result.headings = headings;
  }
  if (jsonLd !== undefined) {
    result.jsonLd = jsonLd;
  }

  return result;
}
