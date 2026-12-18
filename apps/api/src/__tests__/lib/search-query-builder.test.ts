import { describe, it, expect } from "vitest";
import { z } from "zod";
import type { CategoryOption } from "../../lib/search-query-builder";
import {
  buildSearchQuery,
  getCategoryFromUrl,
  getDefaultResearchSites,
} from "../../lib/search-query-builder";

describe("Search Query Builder", () => {
  describe("buildSearchQuery", () => {
    it("should return base query when no categories provided", () => {
      const result = buildSearchQuery("machine learning");
      expect(result.query).toBe("machine learning");
      expect(result.categoryMap.size).toBe(0);
    });

    it("should return base query when empty categories array provided", () => {
      const result = buildSearchQuery("machine learning", []);
      expect(result.query).toBe("machine learning");
      expect(result.categoryMap.size).toBe(0);
    });

    it("should add default research sites for simple research category", () => {
      const result = buildSearchQuery("neural networks", ["research"]);
      expect(result.query).toContain("neural networks (");
      expect(result.query).toContain("site:arxiv.org");
      expect(result.query).toContain("site:nature.com");
      expect(result.query).toContain("site:ieee.org");
      expect(result.query).toContain(" OR ");

      // Check category map
      expect(result.categoryMap.get("arxiv.org")).toBe("research");
      expect(result.categoryMap.get("nature.com")).toBe("research");
      expect(result.categoryMap.size).toBe(14); // All default research sites
    });

    it("should handle multiple simple categories", () => {
      const result = buildSearchQuery("firecrawl", ["pdf", "research"]);
      expect(result.query).toContain("firecrawl (");
      expect(result.query).toContain("filetype:pdf");
      expect(result.query).toContain("site:arxiv.org");
      expect(result.query).toContain(" OR ");

      expect(result.categoryMap.get("__pdf__")).toBe("pdf");
      expect(result.categoryMap.get("arxiv.org")).toBe("research");
      expect(result.categoryMap.size).toBe(15); // PDF marker + 14 research
    });

    it("should use custom research sites when provided", () => {
      const result = buildSearchQuery("quantum computing", [
        {
          type: "research",
          sites: ["arxiv.org", "nature.com"],
        },
      ]);
      expect(result.query).toBe(
        "quantum computing (site:arxiv.org OR site:nature.com)",
      );
      expect(result.categoryMap.size).toBe(2);
      expect(result.categoryMap.get("arxiv.org")).toBe("research");
      expect(result.categoryMap.get("nature.com")).toBe("research");
    });

    it("should handle mixed string and object categories", () => {
      const result = buildSearchQuery("AI research", [
        "pdf",
        {
          type: "research",
          sites: ["arxiv.org"],
        },
      ]);
      expect(result.query).toBe("AI research (site:arxiv.org) filetype:pdf");
      expect(result.categoryMap.get("__pdf__")).toBe("pdf");
      expect(result.categoryMap.get("arxiv.org")).toBe("research");
      expect(result.categoryMap.size).toBe(2);
    });

    it("should handle special characters in base query", () => {
      const result = buildSearchQuery("C++ programming", ["pdf"]);
      expect(result.query).toBe("C++ programming filetype:pdf");
    });

    it("should handle quotes in base query", () => {
      const result = buildSearchQuery('"exact phrase" search', ["pdf"]);
      expect(result.query).toBe('"exact phrase" search filetype:pdf');
    });

    it("should ignore invalid category types", () => {
      const result = buildSearchQuery("test", ["invalid"]);
      expect(result.query).toBe("test");
      expect(result.categoryMap.size).toBe(0);
    });

    it("should ignore invalid category objects", () => {
      const invalidCategoryShape = z.object({ type: z.string() });
      const invalidCategory = z
        .custom<CategoryOption>(
          value => invalidCategoryShape.safeParse(value).success,
        )
        .parse({ type: "invalid" });
      const result = buildSearchQuery("test", [invalidCategory]);
      expect(result.query).toBe("test");
      expect(result.categoryMap.size).toBe(0);
    });

    it("should add include domain filters without a parenthesized group", () => {
      // Bare `site:` operators (no wrapping parens): some search backends drop
      // a parenthesized `(site:...)` group, which would leak off-domain results.
      const result = buildSearchQuery("web scraping", undefined, {
        includeDomains: ["firecrawl.dev", "docs.firecrawl.dev"],
      });
      expect(result.query).toBe(
        "web scraping site:firecrawl.dev OR site:docs.firecrawl.dev",
      );
      expect(result.query).not.toContain("(");
      expect(result.categoryMap.size).toBe(0);
    });

    it("should add a single include domain filter without parens or OR", () => {
      const result = buildSearchQuery("web scraping", undefined, {
        includeDomains: ["linkedin.com"],
      });
      expect(result.query).toBe("web scraping site:linkedin.com");
      expect(result.categoryMap.size).toBe(0);
    });

    it("should add exclude domain filters", () => {
      const result = buildSearchQuery("web scraping", undefined, {
        excludeDomains: ["example.com", "spam.example.com"],
      });
      expect(result.query).toBe(
        "web scraping -site:example.com -site:spam.example.com",
      );
      expect(result.categoryMap.size).toBe(0);
    });

    it("should keep the query within 2048 characters when excludeDomains overflow it", () => {
      const excludeDomains = Array.from(
        { length: 1000 },
        (_, i) => `site-${i}.example.com`,
      );
      const result = buildSearchQuery("web scraping", undefined, {
        excludeDomains,
      });
      expect(result.query.length).toBeLessThanOrEqual(2048);
      expect(result.query).toMatch(
        /^web scraping -site:site-0\.example\.com -site:site-1\.example\.com /,
      );
      expect(result.query).toContain(" -site:site-77.example.com");
      expect(result.query).not.toContain(" -site:site-78.example.com");
      expect(result.query).not.toContain("site-999.example.com");
    });

    it("should keep later exclusions that fit after one that does not", () => {
      const longDomain = `${"a".repeat(60)}.${"b".repeat(60)}.example.com`;
      const result = buildSearchQuery("x".repeat(1950), undefined, {
        excludeDomains: [longDomain, "short.example.com"],
      });
      expect(result.query).not.toContain(longDomain);
      expect(result.query.endsWith(" -site:short.example.com")).toBe(true);
    });

    it("should ignore empty domain filter arrays", () => {
      const result = buildSearchQuery("web scraping", undefined, {
        includeDomains: [],
        excludeDomains: [],
      });
      expect(result.query).toBe("web scraping");
      expect(result.categoryMap.size).toBe(0);
    });

    it("should combine categories with domain filters", () => {
      const result = buildSearchQuery("web scraping", ["pdf"], {
        includeDomains: ["firecrawl.dev"],
      });
      expect(result.query).toBe("web scraping filetype:pdf site:firecrawl.dev");
      expect(result.categoryMap.get("__pdf__")).toBe("pdf");
    });

    it("should combine includeDomains and excludeDomains", () => {
      const result = buildSearchQuery("web scraping", undefined, {
        includeDomains: ["firecrawl.dev", "example.com"],
        excludeDomains: ["blog.firecrawl.dev"],
      });
      expect(result.query).toBe(
        "web scraping site:firecrawl.dev OR site:example.com -site:blog.firecrawl.dev",
      );
      expect(result.categoryMap.size).toBe(0);
    });
  });

  describe("getCategoryFromUrl", () => {
    const categoryMap = new Map([
      ["github.com", "github"],
      ["arxiv.org", "research"],
      ["nature.com", "research"],
      ["ieee.org", "research"],
    ]);

    it("should identify GitHub URLs", () => {
      expect(
        getCategoryFromUrl("https://github.com/user/repo", categoryMap),
      ).toBe("github");
      expect(
        getCategoryFromUrl("https://www.github.com/user/repo", categoryMap),
      ).toBe("github");
      expect(
        getCategoryFromUrl("http://github.com/user/repo", categoryMap),
      ).toBe("github");
    });

    it("should identify research URLs from category map", () => {
      expect(
        getCategoryFromUrl("https://arxiv.org/abs/2024.12345", categoryMap),
      ).toBe("research");
      expect(
        getCategoryFromUrl(
          "https://www.nature.com/articles/s12345",
          categoryMap,
        ),
      ).toBe("research");
      expect(
        getCategoryFromUrl(
          "https://ieeexplore.ieee.org/document/12345",
          categoryMap,
        ),
      ).toBe("research");
    });

    it("should return undefined for unknown URLs", () => {
      expect(
        getCategoryFromUrl("https://example.com", categoryMap),
      ).toBeUndefined();
      expect(
        getCategoryFromUrl("https://google.com", categoryMap),
      ).toBeUndefined();
    });

    it("should handle invalid URLs gracefully", () => {
      expect(getCategoryFromUrl("not-a-url", categoryMap)).toBeUndefined();
      expect(getCategoryFromUrl("", categoryMap)).toBeUndefined();
      expect(
        getCategoryFromUrl("ftp://example.com", categoryMap),
      ).toBeUndefined();
    });

    it("should be case-insensitive", () => {
      expect(
        getCategoryFromUrl("https://GitHub.com/user/repo", categoryMap),
      ).toBe("github");
      expect(
        getCategoryFromUrl("https://ArXiv.org/abs/2024.12345", categoryMap),
      ).toBe("research");
    });

    it("should work with subdomains", () => {
      expect(
        getCategoryFromUrl("https://api.github.com/user/repo", categoryMap),
      ).toBe("github");
      expect(
        getCategoryFromUrl(
          "https://export.arxiv.org/abs/2024.12345",
          categoryMap,
        ),
      ).toBe("research");
    });

    it("should work with empty category map", () => {
      const emptyMap = new Map<string, string>();
      // GitHub is hardcoded, so it should still work
      expect(getCategoryFromUrl("https://github.com/user/repo", emptyMap)).toBe(
        "github",
      );
      // Others should return undefined
      expect(
        getCategoryFromUrl("https://arxiv.org/abs/2024.12345", emptyMap),
      ).toBeUndefined();
    });
  });

  describe("getDefaultResearchSites", () => {
    it("should return array of default research sites", () => {
      const sites = getDefaultResearchSites();
      expect(Array.isArray(sites)).toBe(true);
      expect(sites.length).toBeGreaterThan(0);
      expect(sites).toContain("arxiv.org");
      expect(sites).toContain("nature.com");
      expect(sites).toContain("ieee.org");
      expect(sites).toContain("scholar.google.com");
    });

    it("should return a new array each time (no mutation)", () => {
      const sites1 = getDefaultResearchSites();
      const sites2 = getDefaultResearchSites();
      expect(sites1).not.toBe(sites2); // Different array instances
      expect(sites1).toEqual(sites2); // But same content
    });
  });

  describe("Integration tests", () => {
    it("should handle complex real-world query", () => {
      const result = buildSearchQuery(
        'machine learning "neural networks" site:stackoverflow.com',
        ["research"],
      );

      // Should append category filters to existing query
      expect(result.query).toContain(
        'machine learning "neural networks" site:stackoverflow.com',
      );
      expect(result.query).toContain("(site:arxiv.org OR ");

      // Check URLs can be categorized
      const githubUrl = "https://github.com/tensorflow/tensorflow";
      const arxivUrl = "https://arxiv.org/abs/2024.12345";

      expect(getCategoryFromUrl(githubUrl, result.categoryMap)).toBe("github");
      expect(getCategoryFromUrl(arxivUrl, result.categoryMap)).toBe("research");
    });

    it("should handle empty query with categories", () => {
      const result = buildSearchQuery("", ["pdf"]);
      expect(result.query).toBe(" filetype:pdf");
    });

    it("should build correct query for multiple custom research sites", () => {
      const customSites = [
        "pubmed.ncbi.nlm.nih.gov",
        "biorxiv.org",
        "medrxiv.org",
      ];
      const result = buildSearchQuery("COVID-19 research", [
        { type: "research", sites: customSites },
      ]);

      expect(result.query).toBe(
        "COVID-19 research (site:pubmed.ncbi.nlm.nih.gov OR site:biorxiv.org OR site:medrxiv.org)",
      );

      // All sites should be mapped to research
      customSites.forEach(site => {
        expect(result.categoryMap.get(site)).toBe("research");
      });
    });
  });
});
