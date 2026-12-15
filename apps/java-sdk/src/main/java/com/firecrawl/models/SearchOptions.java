package com.firecrawl.models;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/**
 * Options for a web search request.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public class SearchOptions {

    private List<Object> sources;
    private Boolean enrichment;
    private List<Object> categories;
    private List<String> includeDomains;
    private List<String> excludeDomains;
    private Integer limit;
    private String tbs;
    private String location;
    private String country;
    private Boolean ignoreInvalidURLs;
    private Integer timeout;
    private Boolean highlights;
    private ScrapeOptions scrapeOptions;
    private String integration;

    private SearchOptions() {}

    public List<Object> getSources() { return sources; }
    public Boolean getEnrichment() { return enrichment; }
    public List<Object> getCategories() { return categories; }
    public List<String> getIncludeDomains() { return includeDomains; }
    public List<String> getExcludeDomains() { return excludeDomains; }
    public Integer getLimit() { return limit; }
    public String getTbs() { return tbs; }
    public String getLocation() { return location; }
    public String getCountry() { return country; }
    public Boolean getIgnoreInvalidURLs() { return ignoreInvalidURLs; }
    public Integer getTimeout() { return timeout; }
    public Boolean getHighlights() { return highlights; }
    public ScrapeOptions getScrapeOptions() { return scrapeOptions; }
    public String getIntegration() { return integration; }

    public static Builder builder() { return new Builder(); }

    public static final class Builder {
        private List<Object> sources;
        private Boolean enrichment;
        private List<Object> categories;
        private List<String> includeDomains;
        private List<String> excludeDomains;
        private Integer limit;
        private String tbs;
        private String location;
        private String country;
        private Boolean ignoreInvalidURLs;
        private Integer timeout;
        private Boolean highlights;
        private ScrapeOptions scrapeOptions;
        private String integration;

        private Builder() {}

        /** Source types: "web", "news", "images" as strings or {type: "web"} maps. */
        public Builder sources(List<Object> sources) { this.sources = sources; return this; }
        /** Enable or disable automatic supplemental structured enrichment (data.additionalResults). */
        public Builder enrichment(Boolean enrichment) { this.enrichment = enrichment; return this; }
        /** Categories: "research", "pdf", "developer", "gov". The "github" category was removed; use "developer" instead. */
        public Builder categories(List<Object> categories) { this.categories = categories; return this; }
        /** Domains to include in search results. */
        public Builder includeDomains(List<String> includeDomains) { this.includeDomains = includeDomains; return this; }
        /** Domains to exclude from search results. */
        public Builder excludeDomains(List<String> excludeDomains) { this.excludeDomains = excludeDomains; return this; }
        /** Maximum number of results. */
        public Builder limit(Integer limit) { this.limit = limit; return this; }
        /** Time-based search filter (e.g., "qdr:d" for past day, "qdr:w" for past week). */
        public Builder tbs(String tbs) { this.tbs = tbs; return this; }
        /** Location for search results (e.g., "US"). */
        public Builder location(String location) { this.location = location; return this; }
        /** Country code to geo-target search results (e.g., "us"). */
        public Builder country(String country) { this.country = country; return this; }
        /** Ignore invalid URLs in results. */
        public Builder ignoreInvalidURLs(Boolean ignoreInvalidURLs) { this.ignoreInvalidURLs = ignoreInvalidURLs; return this; }
        /** Timeout in milliseconds. */
        public Builder timeout(Integer timeout) { this.timeout = timeout; return this; }
        /** Generate query-relevant highlights for search results. Defaults to true. */
        public Builder highlights(Boolean highlights) { this.highlights = highlights; return this; }
        /** Scrape options applied to search result pages. */
        public Builder scrapeOptions(ScrapeOptions scrapeOptions) { this.scrapeOptions = scrapeOptions; return this; }
        /** Integration identifier. */
        public Builder integration(String integration) { this.integration = integration; return this; }

        public SearchOptions build() {
            SearchOptions o = new SearchOptions();
            o.sources = this.sources;
            o.enrichment = this.enrichment;
            o.categories = this.categories;
            o.includeDomains = this.includeDomains;
            o.excludeDomains = this.excludeDomains;
            o.limit = this.limit;
            o.tbs = this.tbs;
            o.location = this.location;
            o.country = this.country;
            o.ignoreInvalidURLs = this.ignoreInvalidURLs;
            o.timeout = this.timeout;
            o.highlights = this.highlights;
            o.scrapeOptions = this.scrapeOptions;
            o.integration = this.integration;
            return o;
        }
    }
}
