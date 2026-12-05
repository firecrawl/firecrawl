import { z } from "zod";

/**
 * Search Query Builder
 * Builds search queries with category filters for the search API
 */

type KnownCategoryType = "research" | "pdf" | "developer" | "gov";

interface CategoryInput {
  type: KnownCategoryType;
  sites?: Array<string>;
}

const categoryEntrySchema = z.union([
  z.string(),
  z.object({ type: z.string() }),
]);

export type CategoryOption = string | CategoryInput;

interface DomainFilterOptions {
  includeDomains?: Array<string>;
  excludeDomains?: Array<string>;
}

interface QueryBuilderResult {
  query: string;
  categoryMap: Map<string, string>;
}

// Search backends return no results for a query longer than this.
const MAX_QUERY_LENGTH = 2048;

// Default research sites
const DEFAULT_RESEARCH_SITES = [
  "arxiv.org",
  "scholar.google.com",
  "pubmed.ncbi.nlm.nih.gov",
  "researchgate.net",
  "nature.com",
  "science.org",
  "ieee.org",
  "acm.org",
  "springer.com",
  "wiley.com",
  "sciencedirect.com",
  "plos.org",
  "biorxiv.org",
  "medrxiv.org",
];

export function hasCategory(
  categories: unknown,
  type: KnownCategoryType | "github",
): boolean {
  return (
    Array.isArray(categories) &&
    categories.some((c: unknown) => {
      const parsed = categoryEntrySchema.safeParse(c);
      if (!parsed.success) {
        return false;
      }
      const entryType =
        typeof parsed.data === "string" ? parsed.data : parsed.data.type;
      return entryType === type;
    })
  );
}

/**
 * Builds a search query with category filters
 * @param baseQuery The base search query
 * @param categories Optional array of categories to filter by
 * @returns The final query string and a map of sites to categories
 */
export function buildSearchQuery(
  baseQuery: string,
  categories?: Array<CategoryOption>,
  domainOptions: DomainFilterOptions = {},
): QueryBuilderResult {
  const categoryMap = new Map<string, string>();

  const siteFilters: Array<string> = [];
  let hasPdfFilter = false;

  for (const category of categories ?? []) {
    if (typeof category === "string") {
      // Simple string format
      if (category === "research") {
        // Use default research sites
        for (const site of DEFAULT_RESEARCH_SITES) {
          siteFilters.push(`site:${site}`);
          categoryMap.set(site, "research");
        }
      } else if (category === "pdf") {
        hasPdfFilter = true;
        categoryMap.set("__pdf__", "pdf");
      }
    } else {
      // Object format with options
      if (category.type === "research") {
        // Use custom sites if provided, otherwise defaults
        const sites = category.sites || DEFAULT_RESEARCH_SITES;
        for (const site of sites) {
          siteFilters.push(`site:${site}`);
          categoryMap.set(site, "research");
        }
      } else if (category.type === "pdf") {
        hasPdfFilter = true;
        categoryMap.set("__pdf__", "pdf");
      }
    }
  }

  // Build the OR filter for sites
  let categoryFilter = "";
  if (siteFilters.length > 0) {
    categoryFilter = " (" + siteFilters.join(" OR ") + ")";
  }

  // Add filetype:pdf filter if PDF category is requested
  if (hasPdfFilter) {
    categoryFilter += " filetype:pdf";
  }

  const includeDomains = domainOptions.includeDomains ?? [];
  const excludeDomains = domainOptions.excludeDomains ?? [];
  // Bare `site:` operators, not a parenthesized group: some backends don't
  // parse `(site:foo.com)` and drop the filter, leaking off-domain results.
  const includeFilter =
    includeDomains.length > 0
      ? " " + includeDomains.map(domain => `site:${domain}`).join(" OR ")
      : "";
  // Excluded domains that don't fit stay out of the query; providers still
  // drop their results by filtering on excludeDomains.
  let query = baseQuery + categoryFilter + includeFilter;
  for (const domain of excludeDomains) {
    const term = ` -site:${domain}`;
    if (query.length + term.length > MAX_QUERY_LENGTH) {
      break;
    }
    query += term;
  }

  return {
    query,
    categoryMap,
  };
}

/**
 * Determines the category for a given URL
 * @param url The URL to categorize
 * @param categoryMap Map of hostnames to categories
 * @returns The category name or undefined
 */
export function getCategoryFromUrl(
  url: string,
  categoryMap: Map<string, string>,
): string | undefined {
  try {
    const urlObj = new URL(url);
    const hostname = urlObj.hostname.toLowerCase();
    const pathname = urlObj.pathname.toLowerCase();

    // Check if URL points to a PDF file
    if (pathname.endsWith(".pdf") && categoryMap.has("__pdf__")) {
      return "pdf";
    }

    // Direct match for GitHub
    if (hostname === "github.com" || hostname.endsWith(".github.com")) {
      return "github";
    }

    // Check against category map for other sites
    for (const [site, category] of categoryMap.entries()) {
      if (site === "__pdf__") {
        continue;
      } // Skip the special PDF marker

      if (
        hostname === site.toLowerCase() ||
        hostname.endsWith("." + site.toLowerCase())
      ) {
        return category;
      }
    }
  } catch {
    // Invalid URL, skip
  }

  return undefined;
}

/**
 * Get default research sites
 */
export function getDefaultResearchSites(): Array<string> {
  return [...DEFAULT_RESEARCH_SITES];
}
