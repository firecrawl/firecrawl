import { HttpClient } from "./utils/httpClient";
import {
  scrape, type ScrapeCallOptions,
  interact as interactMethod,
  stopInteraction as stopInteractionMethod,
} from "./methods/scrape";
import { parse as parseMethod, getParseFormats } from "./methods/parse";
import { search } from "./methods/search";
import { scrapeAlexandria, findTools } from "./methods/tools";
import { developerSearch as developerSearchMethod } from "./methods/developer";
import { govSearch as govSearchMethod } from "./methods/gov";
import { map as mapMethod } from "./methods/map";
import {
  alexandriaFeedback as alexandriaFeedbackMethod,
  feedback as feedbackMethod,
  searchFeedback as searchFeedbackMethod,
} from "./methods/feedback";
import {
  startCrawl,
  getCrawlStatus,
  cancelCrawl,
  crawl as crawlWaiter,
  getCrawlErrors,
  getActiveCrawls,
  crawlParamsPreview,
} from "./methods/crawl";
import {
  startBatchScrape,
  getBatchScrapeStatus,
  getBatchScrapeErrors,
  cancelBatchScrape,
  batchScrape as batchWaiter,
} from "./methods/batch";
import { startExtract, getExtractStatus, extract as extractWaiter } from "./methods/extract";
import { startAgent, getAgentStatus, getAgentThread, getAgentTrace, getAgentSnapshot, cancelAgent, listAgents, agent as agentWaiter } from "./methods/agent";
import {
  browser as browserMethod,
  browserExecute,
  deleteBrowser,
  listBrowsers,
} from "./methods/browser";
import { getConcurrency, getCreditUsage, getQueueStatus, getTokenUsage, getCreditUsageHistorical, getTokenUsageHistorical } from "./methods/usage";
import { ResearchClient } from "./methods/research";
import {
  createMonitor as createMonitorMethod,
  deleteMonitor as deleteMonitorMethod,
  getMonitor as getMonitorMethod,
  getMonitorCheck as getMonitorCheckMethod,
  listMonitorChecks as listMonitorChecksMethod,
  listMonitors as listMonitorsMethod,
  runMonitor as runMonitorMethod,
  updateMonitor as updateMonitorMethod,
} from "./methods/monitor";
import type {
  Document,
  AlexandriaScrapeRequest,
  FindToolsOptions,
  FindToolsData,
  AlexandriaScrapeData,
  ParseFile,
  ParseFormatInfo,
  ParseOptions,
  ScrapeOptions,
  SearchData,
  SearchRequest,
  DeveloperSearchOptions,
  DeveloperSearchResponse,
  GovSearchOptions,
  GovSearchResponse,
  AlexandriaFeedbackRequest,
  AlexandriaFeedbackResponse,
  EndpointFeedbackRequest,
  FeedbackResponse,
  SearchFeedbackRequest,
  MapData,
  MapOptions,
  CrawlResponse,
  CrawlJob,
  CrawlErrorsResponse,
  ActiveCrawlsResponse,
  BatchScrapeResponse,
  BatchScrapeJob,
  ExtractResponse,
  AgentResponse,
  AgentStatusResponse,
  AgentTraceResponse,
  AgentSnapshotResponse,
  AgentThreadResponse,
  AgentListOptions,
  AgentListResponse,
  CrawlOptions,
  BatchScrapeOptions,
  PaginationConfig,
  BrowserCreateResponse,
  BrowserExecuteResponse,
  BrowserDeleteResponse,
  BrowserListResponse,
  ScrapeExecuteRequest,
  ScrapeExecuteResponse,
  ScrapeBrowserDeleteResponse,
  CreateMonitorRequest,
  ListMonitorChecksOptions,
  ListMonitorsOptions,
  Monitor,
  MonitorCheck,
  MonitorCheckDetail,
  GetMonitorCheckOptions,
  UpdateMonitorRequest,
} from "./types";
import { defaultOrigin } from "../utils/callerOrigin";
import { getVersion } from "./utils/getVersion";
import { Watcher } from "./watcher";
import { callV1, toV2CrawlOptions, type V1CrawlOptions, type V1Result } from "./utils/v1Compat";
import type { WatcherOptions } from "./watcher";
import type { AnyZodSchema, InferZodSchema } from "../utils/zodSchemaToJson";

// Helper types to infer the `json` field from a Zod schema included in `formats`
type ExtractJsonSchemaFromFormats<Formats> = Formats extends readonly any[]
  ? Extract<Formats[number], { type: "json"; schema?: unknown }>["schema"]
  : never;

type InferredJsonFromOptions<Opts> = Opts extends { formats?: infer Fmts }
  ? ExtractJsonSchemaFromFormats<Fmts> extends AnyZodSchema
    ? InferZodSchema<ExtractJsonSchemaFromFormats<Fmts>>
    : unknown
  : unknown;

/**
 * Configuration for the v2 client transport.
 */
export interface FirecrawlClientOptions {
  /** API key (falls back to FIRECRAWL_API_KEY). */
  apiKey?: string | null;
  /** API base URL (falls back to FIRECRAWL_API_URL or https://api.firecrawl.dev). */
  apiUrl?: string | null;
  /** Per-request timeout in milliseconds (optional). */
  timeoutMs?: number;
  /** Max automatic retries for transient failures (optional). */
  maxRetries?: number;
  /** Exponential backoff factor for retries (optional). */
  backoffFactor?: number;
  /**
   * Attribution tag stamped into request bodies. Defaults to `js-sdk@<version>`,
   * or `js-sdk.<package>@<version>` when an installed package creates the client
   * (set FIRECRAWL_DISABLE_CALLER_ORIGIN=1 to keep the plain default).
   */
  origin?: string;
}

/** Accepts a plain API key string or a full options object. */
export type FirecrawlClientInput = FirecrawlClientOptions | string;

/**
 * Firecrawl v2 client. Provides typed access to all v2 endpoints and utilities.
 */

export class FirecrawlClient {
  protected readonly http: HttpClient;
  private _research?: ResearchClient;

  private isCloudService(url: string): boolean {
    return url.includes('api.firecrawl.dev');
  }

  /**
   * Create a v2 client.
   * @param options API key string or transport configuration object.
   */
  constructor(options: FirecrawlClientInput = {}) {
    const opts: FirecrawlClientOptions =
      typeof options === "string" ? { apiKey: options } : options;

    const hasEnv = typeof process !== "undefined" && !!process.env;
    const apiKey = (opts.apiKey ?? (hasEnv ? process.env.FIRECRAWL_API_KEY : undefined) ?? "").trim();
    const apiUrl = (opts.apiUrl ?? (hasEnv ? process.env.FIRECRAWL_API_URL : undefined) ?? "https://api.firecrawl.dev").replace(/\/$/, "");

    // No API key is allowed: scrape, search, and interact fall back to the
    // keyless free tier (rate-limited per IP). Other methods will return 401
    // from the API until a key is provided.

    this.http = new HttpClient({
      apiKey,
      apiUrl,
      timeoutMs: opts.timeoutMs,
      maxRetries: opts.maxRetries,
      backoffFactor: opts.backoffFactor,
      origin: opts.origin || defaultOrigin(getVersion()),
    });
  }

  // Scrape
  /**
   * Scrape a single URL.
   * @param url Target URL.
   * @param options Optional scrape options (formats, headers, etc.).
   * @returns Resolved document with requested formats.
   */
  async scrape<Opts extends ScrapeOptions>(
    url: string,
    options: Opts,
  ): Promise<Omit<Document, "json"> & { json?: InferredJsonFromOptions<Opts> }>;
  async scrape(url: string, options?: ScrapeCallOptions): Promise<Document>;
  async scrape(request: AlexandriaScrapeRequest): Promise<AlexandriaScrapeData>;
  async scrape(
    url: string | AlexandriaScrapeRequest,
    options?: ScrapeCallOptions,
  ): Promise<Document | AlexandriaScrapeData> {
    if (typeof url === "string") return scrape(this.http, url, options);
    if (
      !url ||
      options !== undefined ||
      Object.keys(url).some(
        (key) =>
          ![
            "alexandria",
            "requestId",
            "timeout",
            "integration",
            "origin",
          ].includes(key),
      )
    ) {
      throw new Error("Provide an alexandria request without URL scrape options");
    }
    const { alexandria, ...opts } = url;
    return scrapeAlexandria(
      this.http,
      Array.isArray(alexandria) ? alexandria : [alexandria],
      opts,
    );
  }

  /** Explore the catalogue without executing the tools it returns. */
  async findTools(options?: FindToolsOptions): Promise<FindToolsData> {
    return findTools(this.http, options);
  }
  /**
   * Interact with the browser session associated with a scrape job.
   * @param jobId Scrape job id.
   * @param args Code or prompt to execute, with language/timeout options.
   * @returns Execution result including output, stdout, stderr, exitCode, and killed status.
   */
  async interact(
    jobId: string,
    args: ScrapeExecuteRequest
  ): Promise<ScrapeExecuteResponse> {
    return interactMethod(this.http, jobId, args);
  }
  /**
   * Stop the interaction session associated with a scrape job.
   * @param jobId Scrape job id.
   */
  async stopInteraction(jobId: string): Promise<ScrapeBrowserDeleteResponse> {
    return stopInteractionMethod(this.http, jobId);
  }
  /**
   * @deprecated Use interact().
   */
  async scrapeExecute(
    jobId: string,
    args: ScrapeExecuteRequest
  ): Promise<ScrapeExecuteResponse> {
    return this.interact(jobId, args);
  }
  /**
   * @deprecated Use stopInteraction().
   */
  async stopInteractiveBrowser(jobId: string): Promise<ScrapeBrowserDeleteResponse> {
    return this.stopInteraction(jobId);
  }
  /**
   * @deprecated Use stopInteraction().
   */
  async deleteScrapeBrowser(jobId: string): Promise<ScrapeBrowserDeleteResponse> {
    return this.stopInteraction(jobId);
  }

  // Parse
  /**
   * Parse an uploaded file via the v2 parse endpoint.
   * @param file File payload (data, filename, optional contentType).
   * @param options Optional parse options (formats, parsers, etc.).
   *                Note: parse does not support changeTracking, screenshot, branding,
   *                audio, video,
   *                actions, waitFor, location, or mobile options.
   * @returns Parsed document with requested formats.
   */
  async parse<Opts extends ParseOptions>(
    file: ParseFile,
    options: Opts
  ): Promise<Omit<Document, "json"> & { json?: InferredJsonFromOptions<Opts> }>;
  async parse(file: ParseFile, options?: ParseOptions): Promise<Document>;
  async parse(file: ParseFile, options?: ParseOptions): Promise<Document> {
    return parseMethod(this.http, file, options);
  }

  /**
   * List the file formats the parse endpoint accepts on this deployment.
   * @returns Formats with their kind, extensions, MIME types, and availability.
   */
  async getParseFormats(): Promise<ParseFormatInfo[]> {
    return getParseFormats(this.http);
  }

  // Search
  /**
   * Search the web and optionally scrape each result.
   * @param query Search query string.
   * @param req Additional search options (sources, limit, scrapeOptions, etc.).
   * @returns Structured search results.
   */
  async search(query: string, req: Omit<SearchRequest, "query"> = {}): Promise<SearchData> {
    return search(this.http, { query, ...req });
  }

  /**
   * Search the dedicated developer index with repository, documentation,
   * artifact, language, topic, license, star, archive, and fork filters.
   * Unlike `search(query, { categories: ["developer"] })`, this returns all
   * requested passages, citations, license disclosures, and indexing echoes.
   */
  async developerSearch(
    query: string,
    options: DeveloperSearchOptions = {},
  ): Promise<DeveloperSearchResponse> {
    return developerSearchMethod(this.http, query, options);
  }

  /**
   * Search the Government Index: primary law and regulatory material
   * from US federal, state, and local government sources.
   */
  async govSearch(
    query: string,
    options: GovSearchOptions = {},
  ): Promise<GovSearchResponse> {
    return govSearchMethod(this.http, query, options);
  }

  /**
   * Submit feedback for a v2 job.
   * @param request Feedback payload with endpoint, job id, rating, and supporting signals.
   * @returns Feedback record and refund details.
   */
  async feedback(request: EndpointFeedbackRequest): Promise<FeedbackResponse> {
    return feedbackMethod(this.http, request);
  }

  /**
   * Rate Alexandria calls. Pass the `feedbackToken` of each call result in
   * `tokens` (session rating) or `callRatings` (per-call rating).
   * @param request Alexandria feedback payload.
   * @returns Feedback record, refund details, and the count of rejected tokens.
   */
  async alexandriaFeedback(
    request: AlexandriaFeedbackRequest,
  ): Promise<AlexandriaFeedbackResponse> {
    return alexandriaFeedbackMethod(this.http, request);
  }

  /**
   * Submit feedback for a search job.
   * @param jobId Search job id returned by search.
   * @param request Search feedback payload.
   * @returns Feedback record and refund details.
   */
  async searchFeedback(jobId: string, request: SearchFeedbackRequest): Promise<FeedbackResponse> {
    return searchFeedbackMethod(this.http, jobId, request);
  }

  // Research
  /**
   * Access the v2 research endpoints — Firecrawl's **research paper index**
   * (~43M paper abstracts).
   *
   * The research index GitHub search behind `research.searchGithub()` was
   * removed after 2026-11-03. Use `developerSearch()` instead.
   *
   * The paper corpus is roughly 90% biomedical and life sciences — PubMed,
   * bioRxiv and medRxiv — with arXiv covering physics, mathematics and
   * computer science.
   *
   * ⚠️ Not the same as `search({ categories: ["research"] })`, which is only a
   * website/domain filter over ordinary web search (~14 academic domains,
   * returning page snippets). Use `research.searchPapers()` for literature
   * search.
   *
   * Example: `firecrawl.research.searchPapers("GLP-1 receptor agonists cardiovascular outcomes")`.
   */
  get research(): ResearchClient {
    if (!this._research) this._research = new ResearchClient(this.http);
    return this._research;
  }

  // Map
  /**
   * Map a site to discover URLs (sitemap-aware).
   * @param url Root URL to map.
   * @param options Mapping options (sitemap mode, includeSubdomains, limit, timeout).
   * @returns Discovered links.
   */
  async map(url: string, options?: MapOptions): Promise<MapData> {
    return mapMethod(this.http, url, options);
  }

  // Crawl
  /**
   * Start a crawl job (async).
   * @param url Root URL to crawl.
   * @param req Crawl configuration (paths, limits, scrapeOptions, webhook, etc.).
   * @returns Job id and url.
   */
  async startCrawl(url: string, req: CrawlOptions = {}): Promise<CrawlResponse> {
    return startCrawl(this.http, { url, ...req });
  }
  /**
   * Get the status and partial data of a crawl job.
   * @param jobId Crawl job id.
   */
  async getCrawlStatus(jobId: string, pagination?: PaginationConfig): Promise<CrawlJob> {
    return getCrawlStatus(this.http, jobId, pagination);
  }
  /**
   * Cancel a crawl job.
   * @param jobId Crawl job id.
   * @returns True if cancelled. False if the crawl was already completed (the API answers 409).
   */
  async cancelCrawl(jobId: string): Promise<boolean> {
    return cancelCrawl(this.http, jobId);
  }
  /**
   * Convenience waiter: start a crawl and poll until it finishes.
   * @param url Root URL to crawl.
   * @param req Crawl configuration plus waiter controls (pollInterval, timeout seconds, signal).
   * When `signal` aborts, polling stops, the job gets a best-effort cancel request,
   * and the promise rejects with `signal.reason`.
   * @returns Final job snapshot.
   */
  async crawl(url: string, req: CrawlOptions & { pollInterval?: number; timeout?: number; signal?: AbortSignal } = {}): Promise<CrawlJob> {
    const { pollInterval, timeout, signal, ...options } = req;
    return crawlWaiter(this.http, { url, ...options }, pollInterval, timeout, signal);
  }
  /**
   * Retrieve crawl errors and robots.txt blocks.
   * @param crawlId Crawl job id.
   */
  async getCrawlErrors(crawlId: string): Promise<CrawlErrorsResponse> {
    return getCrawlErrors(this.http, crawlId);
  }
  /**
   * List active crawls for the authenticated team.
   */
  async getActiveCrawls(): Promise<ActiveCrawlsResponse> {
    return getActiveCrawls(this.http);
  }
  /**
   * Preview normalized crawl parameters produced by a natural-language prompt.
   * @param url Root URL.
   * @param prompt Natural-language instruction.
   */
  async crawlParamsPreview(url: string, prompt: string): Promise<Record<string, unknown>> {
    return crawlParamsPreview(this.http, url, prompt);
  }

  // Monitor
  /**
   * Create a scheduled monitor.
   */
  async createMonitor(request: CreateMonitorRequest): Promise<Monitor> {
    return createMonitorMethod(this.http, request);
  }

  /**
   * List monitors for the authenticated team.
   */
  async listMonitors(options?: ListMonitorsOptions): Promise<Monitor[]> {
    return listMonitorsMethod(this.http, options);
  }

  /**
   * Get a monitor by id.
   */
  async getMonitor(monitorId: string): Promise<Monitor> {
    return getMonitorMethod(this.http, monitorId);
  }

  /**
   * Update a monitor.
   */
  async updateMonitor(
    monitorId: string,
    request: UpdateMonitorRequest,
  ): Promise<Monitor> {
    return updateMonitorMethod(this.http, monitorId, request);
  }

  /**
   * Delete a monitor.
   */
  async deleteMonitor(monitorId: string): Promise<boolean> {
    return deleteMonitorMethod(this.http, monitorId);
  }

  /**
   * Trigger a manual monitor check.
   */
  async runMonitor(monitorId: string): Promise<MonitorCheck> {
    return runMonitorMethod(this.http, monitorId);
  }

  /**
   * List checks for a monitor.
   */
  async listMonitorChecks(
    monitorId: string,
    options?: ListMonitorChecksOptions,
  ): Promise<MonitorCheck[]> {
    return listMonitorChecksMethod(this.http, monitorId, options);
  }

  /**
   * Get a monitor check with paginated page results and inline diffs.
   */
  async getMonitorCheck(
    monitorId: string,
    checkId: string,
    options?: GetMonitorCheckOptions,
  ): Promise<MonitorCheckDetail> {
    return getMonitorCheckMethod(this.http, monitorId, checkId, options);
  }

  // Batch
  /**
   * Start a batch scrape job for multiple URLs (async).
   * @param urls URLs to scrape.
   * @param opts Batch options (scrape options, webhook, concurrency, idempotency key, etc.).
   * @returns Job id and url.
   */
  async startBatchScrape(urls: string[], opts?: BatchScrapeOptions): Promise<BatchScrapeResponse> {
    return startBatchScrape(this.http, urls, opts);
  }
  /**
   * Get the status and partial data of a batch scrape job.
   * @param jobId Batch job id.
   */
  async getBatchScrapeStatus(jobId: string, pagination?: PaginationConfig): Promise<BatchScrapeJob> {
    return getBatchScrapeStatus(this.http, jobId, pagination);
  }
  /**
   * Retrieve batch scrape errors and robots.txt blocks.
   * @param jobId Batch job id.
   */
  async getBatchScrapeErrors(jobId: string): Promise<CrawlErrorsResponse> {
    return getBatchScrapeErrors(this.http, jobId);
  }
  /**
   * Cancel a batch scrape job.
   * @param jobId Batch job id.
   * @returns True if cancelled, or false if the batch scrape already completed (409).
   */
  async cancelBatchScrape(jobId: string): Promise<boolean> {
    return cancelBatchScrape(this.http, jobId);
  }
  /**
   * Convenience waiter: start a batch scrape and poll until it finishes.
   * @param urls URLs to scrape.
   * @param opts Batch options plus waiter controls (pollInterval, timeout seconds).
   * @returns Final job snapshot.
   */
  async batchScrape(urls: string[], opts?: BatchScrapeOptions & { pollInterval?: number; timeout?: number }): Promise<BatchScrapeJob> {
    return batchWaiter(this.http, urls, opts);
  }

  // Extract
  /**
   * Start an extract job (async).
   * @param args Extraction request (urls, schema or prompt, flags).
   * @returns Job id or processing state.
   * @deprecated The extract endpoint is in maintenance mode and its use is discouraged.
   * Review https://docs.firecrawl.dev/developer-guides/usage-guides/choosing-the-data-extractor to find a replacement.
   */
  async startExtract(args: Parameters<typeof startExtract>[1]): Promise<ExtractResponse> {
    return startExtract(this.http, args);
  }
  /**
   * Get extract job status/data.
   * @param jobId Extract job id.
   * @deprecated The extract endpoint is in maintenance mode and its use is discouraged.
   * Review https://docs.firecrawl.dev/developer-guides/usage-guides/choosing-the-data-extractor to find a replacement.
   */
  async getExtractStatus(jobId: string): Promise<ExtractResponse> {
    return getExtractStatus(this.http, jobId);
  }
  /**
   * Convenience waiter: start an extract and poll until it finishes.
   * @param args Extraction request plus waiter controls (pollInterval, timeout seconds).
   * @returns Final extract response.
   * @deprecated The extract endpoint is in maintenance mode and its use is discouraged.
   * Review https://docs.firecrawl.dev/developer-guides/usage-guides/choosing-the-data-extractor to find a replacement.
   */
  async extract(args: Parameters<typeof startExtract>[1] & { pollInterval?: number; timeout?: number }): Promise<ExtractResponse> {
    return extractWaiter(this.http, args);
  }

  // Agent
  /**
   * Start an agent job (async).
   * @param args Agent request (urls, prompt, schema).
   * @returns Job id or processing state.
   */
  async startAgent(args: Parameters<typeof startAgent>[1]): Promise<AgentResponse> {
    return startAgent(this.http, args);
  }
  /**
   * Get agent job status/data.
   * @param jobId Agent job id.
   */
  async getAgentStatus(jobId: string): Promise<AgentStatusResponse> {
    return getAgentStatus(this.http, jobId);
  }
  /**
   * List agent runs, most recent first.
   *
   * Pages are fixed at 20 runs. To fetch the next page, pass the `before`
   * value from the previous page's `next` URL. This method does not
   * auto-paginate.
   * @param options.before Only return runs created before this unix ms timestamp.
   */
  async listAgents(options?: AgentListOptions): Promise<AgentListResponse> {
    return listAgents(this.http, options);
  }
  /**
   * Convenience waiter: start an agent and poll until it finishes.
   * @param args Agent request plus waiter controls (pollInterval, timeout seconds).
   * @returns Final agent response.
   */
  async agent(args: Parameters<typeof startAgent>[1] & { pollInterval?: number; timeout?: number }): Promise<AgentStatusResponse> {
    return agentWaiter(this.http, args);
  }
  /**
   * Cancel an agent job.
   * @param jobId Agent job id.
   * @returns True if cancelled.
   */
  async cancelAgent(jobId: string): Promise<boolean> {
    return cancelAgent(this.http, jobId);
  }
  /**
   * Get the execution trace of an agent job (spark-2 runs only).
   * @param jobId Agent job id.
   * @param options.liveView Also include currently active browser sessions with live view URLs.
   */
  async getAgentTrace(jobId: string, options?: { liveView?: boolean }): Promise<AgentTraceResponse> {
    return getAgentTrace(this.http, jobId, options);
  }
  /**
   * Get the full content of an artifact snapshot referenced by a trace event.
   * @param jobId Agent job id.
   * @param snapshotId Snapshot id from an artifact.updated trace event.
   */
  async getAgentSnapshot(jobId: string, snapshotId: string): Promise<AgentSnapshotResponse> {
    return getAgentSnapshot(this.http, jobId, snapshotId);
  }
  /**
   * Get a thread and its runs, oldest turn first.
   * @param threadId Thread id, as returned by startAgent or getAgentStatus.
   * @param options.includeData Inline each succeeded run's data.
   */
  async getAgentThread(threadId: string, options?: { includeData?: boolean }): Promise<AgentThreadResponse> {
    return getAgentThread(this.http, threadId, options);
  }

  // Browser
  /**
   * Create a new browser session.
   * @param args Session options (ttl, activityTtl, streamWebView, blockAds, profile, location).
   * @returns Session id, CDP URL, live view URL, and expiration time.
   */
  async browser(
    args: Parameters<typeof browserMethod>[1] = {}
  ): Promise<BrowserCreateResponse> {
    return browserMethod(this.http, args);
  }
  /**
   * Execute code in a browser session.
   * @param sessionId Browser session id.
   * @param args Code, language ("python" | "node" | "bash"), and optional timeout.
   * @returns Execution result including stdout, stderr, exitCode, and killed status.
   */
  async browserExecute(
    sessionId: string,
    args: Parameters<typeof browserExecute>[2]
  ): Promise<BrowserExecuteResponse> {
    return browserExecute(this.http, sessionId, args);
  }
  /**
   * Delete a browser session.
   * @param sessionId Browser session id.
   */
  async deleteBrowser(sessionId: string): Promise<BrowserDeleteResponse> {
    return deleteBrowser(this.http, sessionId);
  }
  /**
   * List browser sessions.
   * @param args Optional filter (status: "active" | "destroyed").
   * @returns List of browser sessions.
   */
  async listBrowsers(
    args: Parameters<typeof listBrowsers>[1] = {}
  ): Promise<BrowserListResponse> {
    return listBrowsers(this.http, args);
  }

  // Usage
  /** Current concurrency usage. */
  async getConcurrency() {
    return getConcurrency(this.http);
  }
  /** Current credit usage. */
  async getCreditUsage() {
    return getCreditUsage(this.http);
  }
  /** Recent token usage. */
  async getTokenUsage() {
    return getTokenUsage(this.http);
  }

  /** Historical credit usage by month; set byApiKey to true to break down by API key. */
  async getCreditUsageHistorical(byApiKey?: boolean) {
    return getCreditUsageHistorical(this.http, byApiKey);
  }

  /** Historical token usage by month; set byApiKey to true to break down by API key. */
  async getTokenUsageHistorical(byApiKey?: boolean) {
    return getTokenUsageHistorical(this.http, byApiKey);
  }

  /** Metrics about the team's scrape queue. */
  async getQueueStatus() {
    return getQueueStatus(this.http);
  }

  // Watcher
  /**
   * Create a watcher for a crawl or batch job. Emits: `document`, `snapshot`, `done`, `error`.
   * @param jobId Job id.
   * @param opts Watcher options (kind, pollInterval, timeout seconds).
   */
  watcher(jobId: string, opts: WatcherOptions = {}): Watcher {
    return new Watcher(this.http, jobId, opts);
  }

  /** @deprecated v1 alias for scrape(); its result also carries v1's `success: true`. */
  async scrapeUrl(url: string, options?: ScrapeOptions): Promise<V1Result<Document>> {
    return callV1(() => this.scrape(url, options));
  }

  /** @deprecated v1 alias for crawl(); its result also carries v1's `success: true`. */
  async crawlUrl(url: string, req: CrawlOptions & V1CrawlOptions & { pollInterval?: number; timeout?: number; signal?: AbortSignal } = {}): Promise<V1Result<CrawlJob>> {
    return callV1(() => this.crawl(url, toV2CrawlOptions(req)));
  }

  /** @deprecated v1 alias for startCrawl(); its result also carries v1's `success: true`. */
  async asyncCrawlUrl(url: string, req: CrawlOptions & V1CrawlOptions = {}): Promise<V1Result<CrawlResponse>> {
    return callV1(() => this.startCrawl(url, toV2CrawlOptions(req)));
  }

  /** @deprecated v1 alias for getCrawlStatus(); its result also carries v1's `success: true`. */
  async checkCrawlStatus(jobId: string, pagination?: PaginationConfig): Promise<V1Result<CrawlJob>> {
    return callV1(() => this.getCrawlStatus(jobId, pagination));
  }

  /** @deprecated v1 alias for getCrawlErrors(); its result also carries v1's `success: true`. */
  async checkCrawlErrors(crawlId: string): Promise<V1Result<CrawlErrorsResponse>> {
    return callV1(() => this.getCrawlErrors(crawlId));
  }

  /** @deprecated v1 alias for map(); its result also carries v1's `success: true`. */
  async mapUrl(url: string, options?: MapOptions): Promise<V1Result<MapData>> {
    return callV1(() => this.map(url, options));
  }

  /** @deprecated v1 alias for batchScrape(); its result also carries v1's `success: true`. */
  async batchScrapeUrls(urls: string[], opts?: BatchScrapeOptions & { pollInterval?: number; timeout?: number }): Promise<V1Result<BatchScrapeJob>> {
    return callV1(() => this.batchScrape(urls, opts));
  }

  /** @deprecated v1 alias for startBatchScrape(); its result also carries v1's `success: true`. */
  async asyncBatchScrapeUrls(urls: string[], opts?: BatchScrapeOptions): Promise<V1Result<BatchScrapeResponse>> {
    return callV1(() => this.startBatchScrape(urls, opts));
  }

  /** @deprecated v1 alias for getBatchScrapeStatus(); its result also carries v1's `success: true`. */
  async checkBatchScrapeStatus(jobId: string, pagination?: PaginationConfig): Promise<V1Result<BatchScrapeJob>> {
    return callV1(() => this.getBatchScrapeStatus(jobId, pagination));
  }

  /** @deprecated v1 alias for getBatchScrapeErrors(); its result also carries v1's `success: true`. */
  async checkBatchScrapeErrors(jobId: string): Promise<V1Result<CrawlErrorsResponse>> {
    return callV1(() => this.getBatchScrapeErrors(jobId));
  }
}

export default FirecrawlClient;
