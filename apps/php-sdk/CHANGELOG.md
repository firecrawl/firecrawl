# Changelog

All notable changes to the Firecrawl PHP SDK will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.18.1] - 2026-12-17

### Fixed
- Crawl, batch scrape, and monitor-check pagination now pin server-supplied
  `next` URLs to the configured API origin. Scheme, host, and port are rewritten
  to match `apiUrl`, path and query are kept, and userinfo and fragments are
  dropped. Relative and protocol-relative cursors resolve against `apiUrl`
  (a non-root relative path keeps an API path prefix). Empty, malformed, and
  non-http(s) cursors are rejected before any request is sent. A reverse proxy
  that advertises a different scheme or port than `apiUrl` no longer breaks
  pagination, and the API key is never sent to another host.

## [1.18.0] - 2026-12-01

### Added
- `VideoFormat::with(maxResolution: '480p')` caps the resolution of the
  `video` format. Presets are `VideoFormat::MAX_RESOLUTIONS` (144p to 2160p).
  Omit `maxResolution` for best quality.

## [1.17.0] - 2026-11-17

### Changed
- Product variant `availability.inStock` is now `bool|null`. It is `null` when
  the page does not state whether the product is in stock, or when
  availability is missing, instead of defaulting to `false`. Code that treats
  the value as a plain `bool` must handle `null` as unknown stock.

## [1.16.7] - 2026-11-04

### Changed
- `searchGithub()`: the research index GitHub search endpoint it calls was
  removed after 2026-11-03. Use `developerSearch()` instead. The method
  remains in the SDK until the next major release.

## [1.16.6] - 2026-10-20

### Added
- `developerSearch()` calls `POST /v2/search/developer`, the developer index
  of public repositories, GitHub issues, merged pull requests, READMEs and code
  documentation, with every filter the API takes (`DeveloperSearchOptions`)
  and a typed `DeveloperSearchResponse`. It replaces the deprecated
  `searchGithub()`, which stops responding after 2026-11-03.

## [1.16.5] - 2026-10-19

### Fixed
- `changeTracking: true` on `ScrapeOptions` now adds the `changeTracking`
  format (and `markdown`, which it needs) to `formats` instead of sending a
  top-level `changeTracking` field.
- Crawl, batch scrape and map requests now send the SDK origin
  (`php-sdk@<version>`) like scrape does, unless the caller sets one.

## [1.16.4] - 2026-10-18

### Added
- `checkPromptInjection` on `ScrapeOptions` and `ParseOptions` scans the
  content for prompt injection before LLM-backed formats run. A detection fails
  the request with `SCRAPE_PROMPT_INJECTION_DETECTED`. The option on
  `JsonFormat` is deprecated in favor of the top-level one.
- `location` on `browser()` (for example `['country' => 'GB']`) picks the
  country the browser session runs from. The Laravel facade annotation now
  lists `profile` and `location`.

## [1.16.3] - 2026-10-06

### Fixed
- `FirecrawlException` raised for HTTP 200 responses with `success: false`
  (e.g. `SCRAPE_DNS_RESOLUTION_ERROR`) now carries the API error code and a
  200 status code.

## [1.16.2] - 2026-10-06

### Added
- `exchange` option on `AgentOptions` (`AgentExchangeOptions`, with
  `AgentExchangeApproval` and `AgentExchangeDecline` for answering a pending
  approval) so agent runs can use Exchange data providers, plus `threadId` and
  `mode` to continue a thread in extract or chat mode. Unset fields are not sent.
- `AgentResponse::getThreadId()`/`getThreadTurn()`, and thread ID, turn, mode,
  chat `message`, `pendingApproval` and the `exchange` run summary on
  `AgentStatusResponse`.

## [1.16.1] - 2026-10-02

### Added
- `getParseFormats()` returning a list of `ParseFormat` models (format, kind,
  extensions, MIME types, availability) from `GET /v2/parse/formats`. Kinds
  the SDK does not know yet are kept as plain strings.

## [1.16.0] - 2026-09-08

### Added
- `country` option on `SearchOptions` to set the country for a v2 search. The
  field is omitted when the caller does not set it.

## [1.15.0] - 2026-08-31

### Added
- `listAgents()` returning a page of the team's agent runs (most recent
  first) with an optional `$before` cursor. The method does not
  auto-paginate; pass the `before` value from the response's `next` URL to
  fetch the next page.

## [1.14.0] - 2026-08-26

### Added
- Agent `effort` option ("low", "medium", "high") on `AgentOptions` to set the
  reasoning budget (every level runs spark-2), and `AgentStatusResponse::getEffort()`
  exposing the effort a job ran with.
- `getAgentTrace()` returning an `AgentTraceResponse` with typed `AgentTraceEvent`
  models for every trace event kind, plus `activeBrowserSessions` with live view
  URLs when the `liveView` query parameter is requested.
- `getAgentSnapshot()` returning an `AgentSnapshotResponse` with the snapshot
  content of an artifact produced by an agent task.

## [1.13.0] - 2026-08-21

### Added
- PDF parser `pageMarkers` option via `PDFParser` to join pages in
  document markdown with `<!-- page N -->` separators.

## [1.12.0] - 2026-08-19

### Added
- PDF parser `pages` option and `Document::getPages()` for per-page markdown.

## [1.11.0] - 2026-08-19

### Added
- PDF parser `blocks` option and `Document::getBlocks()` for per-page typed
  layout blocks (bounding boxes, block types, reading order).

## [1.9.0] - 2026-07-10

### Added
- Laravel AI SDK integration: native tool classes `FirecrawlScrape`, `FirecrawlSearch`,
  `FirecrawlMap`, and `FirecrawlCrawl` in `Firecrawl\Laravel\Tools`, plus a
  `FirecrawlTools::all()` helper. Drop them into any `laravel/ai` agent's `tools()`
  array; API key and config are reused from the existing Laravel integration.
  Requires `laravel/ai ^0.9` (PHP 8.3+, Laravel 12+) in the consuming app.
- `CrawlOptions::with(idempotencyKey:)`: `startCrawl()` now sends the
  `x-idempotency-key` header, matching the existing batch scrape support.
- `startCrawl()` and `getCrawlStatus()` accept an optional per-request
  timeout in seconds.

### Fixed
- `scrape()`, `search()`, and `map()` now throw `FirecrawlException` when the API
  returns an HTTP 200 response with `success: false` (for example DNS resolution
  failures), instead of silently hydrating an empty result.

## [1.3.0] - 2026-05-12

### Added
- Added `video` scrape format support and `Document::getVideo()` for video extraction results.

## [1.1.0] - 2026-04-21

### Added
- Parse: `parse()` with `ParseFile` and `ParseOptions` models for uploading
  local files (`html`, `pdf`, `docx`, etc.) to the `/v2/parse` endpoint via
  multipart form data.

## [1.0.0] - 2026-04-13

### Added
- Initial release with Firecrawl v2 API support
- Scrape: `scrape()`, `interact()`, `stopInteractiveBrowser()`
- Crawl: `crawl()`, `startCrawl()`, `getCrawlStatus()`, `cancelCrawl()`, `getCrawlErrors()`
- Batch Scrape: `batchScrape()`, `startBatchScrape()`, `getBatchScrapeStatus()`, `cancelBatchScrape()`
- Map: `map()`
- Search: `search()`
- Agent: `agent()`, `startAgent()`, `getAgentStatus()`, `cancelAgent()`
- Browser: `browser()`, `browserExecute()`, `deleteBrowser()`, `listBrowsers()`
- Usage: `getConcurrency()`, `getCreditUsage()`
- Automatic polling with pagination for async jobs (crawl, batch scrape, agent)
- Retry with exponential backoff for transient failures (408, 409, 502, 5xx)
- Typed exception hierarchy: `FirecrawlException`, `AuthenticationException`, `RateLimitException`, `JobTimeoutException`
- Laravel integration: auto-discovered service provider, publishable config, `Firecrawl` facade
- PHP 8.1+ support with named parameters and readonly properties
