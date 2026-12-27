import {
  type Document,
  type SearchData,
  type SearchRequest,
  type SearchResultWeb,
  type ScrapeOptions,
  type SearchResultNews,
  type SearchResultImages,
} from "../types";
import { HttpClient } from "../utils/httpClient";
import { agentHintMetadata } from "../utils/agentHints";
import { ensureNoV1Options, ensureValidScrapeOptions } from "../utils/validation";
import {
  throwForBadResponse,
  normalizeAxiosError,
} from "../utils/errorHandler";

/** Whether a domain is in both lists, compared trimmed and lowercased as the API compares them. */
function hasOverlappingDomains(includeDomains?: string[], excludeDomains?: string[]): boolean {
  if (!includeDomains?.length || !excludeDomains?.length) return false;
  const excluded = new Set(excludeDomains.map(d => String(d).trim().toLowerCase()));
  return includeDomains.some(d => excluded.has(String(d).trim().toLowerCase()));
}

function prepareSearchPayload(req: SearchRequest): Record<string, unknown> {
  if (!req.query || !req.query.trim()) throw new Error("Query cannot be empty");
  ensureNoV1Options(req, "search");
  if (req.limit != null && req.limit <= 0)
    throw new Error("limit must be positive");
  if (req.timeout != null && req.timeout <= 0)
    throw new Error("timeout must be positive");
  if (hasOverlappingDomains(req.includeDomains, req.excludeDomains))
    throw new Error(
      "includeDomains and excludeDomains cannot contain the same domain",
    );
  const payload: Record<string, unknown> = {
    query: req.query,
  };
  if (req.toolDetail != null) payload.toolDetail = req.toolDetail;
  if (req.domainTools != null) payload.domainTools = req.domainTools;
  if (req.sources) payload.sources = req.sources;
  if (req.lane != null) payload.lane = req.lane;
  if (req.enrichment != null) payload.enrichment = req.enrichment;
  if (req.categories) payload.categories = req.categories;
  if (req.includeDomains) payload.includeDomains = req.includeDomains;
  if (req.excludeDomains) payload.excludeDomains = req.excludeDomains;
  if (req.limit != null) payload.limit = req.limit;
  if (req.tbs != null) payload.tbs = req.tbs;
  if (req.location != null) payload.location = req.location;
  if (req.country != null) payload.country = req.country;
  if (req.ignoreInvalidURLs != null)
    payload.ignoreInvalidURLs = req.ignoreInvalidURLs;
  if (req.timeout != null) payload.timeout = req.timeout;
  if (req.highlights != null) payload.highlights = req.highlights;
  if (req.integration && req.integration.trim())
    payload.integration = req.integration.trim();
  if (req.origin) payload.origin = req.origin;
  if (req.enterprise) payload.enterprise = req.enterprise;
  if (req.threatProtection != null)
    payload.threatProtection = req.threatProtection;
  if (req.scrapeOptions) {
    const rawFormats = (req.scrapeOptions as ScrapeOptions).formats;
    if (
      Array.isArray(rawFormats) &&
      rawFormats.some(
        fmt =>
          (typeof fmt === "string" && fmt === "network") ||
          (typeof fmt === "object" && fmt !== null && (fmt as { type?: unknown }).type === "network"),
      )
    ) {
      throw new Error("search does not support network format");
    }
    ensureValidScrapeOptions(req.scrapeOptions as ScrapeOptions);
    payload.scrapeOptions = req.scrapeOptions;
  }
  return payload;
}

function transformArray<ResultType>(arr: any[]): Array<ResultType | Document> {
  const results: Array<ResultType | Document> = [] as any;
  for (const item of arr) {
    if (item && typeof item === "object") {
      if (
        "markdown" in item ||
        "html" in item ||
        "rawHtml" in item ||
        "links" in item ||
        "linksWithText" in item ||
        "emails" in item ||
        "phoneNumbers" in item ||
        "parsed" in item ||
        "screenshot" in item ||
        "changeTracking" in item ||
        "summary" in item ||
        "json" in item
      ) {
        results.push(item as Document);
      } else {
        results.push(item as ResultType);
      }
    } else {
      results.push({ url: item } as ResultType);
    }
  }
  return results;
}

export async function search(
  http: HttpClient,
  request: SearchRequest,
): Promise<SearchData> {
  const payload = prepareSearchPayload(request);
  try {
    const res = await http.post<{
      success: boolean;
      data?: Record<string, unknown>;
      error?: string;
      warning?: string;
    }>(
      "/v2/search",
      payload,
      typeof request.timeout === "number"
        ? { timeoutMs: request.timeout + 5000 }
        : {},
    );
    if (res.status !== 200 || !res.data?.success) {
      throwForBadResponse(res, "search");
    }
    const data = (res.data.data || {}) as Record<string, any>;
    const out: SearchData = { ...agentHintMetadata(res.data) };
    if (res.data.warning) out.warning = res.data.warning;
    if (data.web) out.web = transformArray<SearchResultWeb>(data.web);
    if (data.news) out.news = transformArray<SearchResultNews>(data.news);
    if (data.images)
      out.images = transformArray<SearchResultImages>(data.images);
    if (data.tools) out.tools = data.tools;
    if (data.skills) out.skills = data.skills;
    if (data.additionalResults) out.additionalResults = data.additionalResults;
    Object.defineProperty(out, "data", {
      get() {
        const parts: string[] = [];
        if (out.web?.length) parts.push(`.web (${out.web.length} results)`);
        if (out.news?.length) parts.push(`.news (${out.news.length} results)`);
        if (out.images?.length)
          parts.push(`.images (${out.images.length} results)`);
        if (out.tools?.length)
          parts.push(`.tools (${out.tools.length} results)`);
        if (out.skills?.length)
          parts.push(`.skills (${out.skills.length} results)`);
        if (out.additionalResults?.length)
          parts.push(`.additionalResults (${out.additionalResults.length} results)`);
        const available = parts.length
          ? parts.join(", ")
          : ".web, .news, .images, .tools, .skills, or .additionalResults";
        throw new Error(
          `SearchData has no '.data'. Results are grouped by source: ${available}`,
        );
      },
      enumerable: false,
      configurable: true,
    });
    return out;
  } catch (err: any) {
    if (err?.isAxiosError) return normalizeAxiosError(err, "search");
    throw err;
  }
}
