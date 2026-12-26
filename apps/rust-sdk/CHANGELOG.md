## CHANGELOG

## [2.25.0] - 2026-12-16

### Added

- `Format::Network` (`NetworkFormatOptions`) captures HTTP responses matching
  URL glob patterns (`urls`) and returns them on `Document::network` as
  `NetworkResponse` records with `NetworkEncoding` (`Utf8` or `Base64`).
- `Format::Parse` (`ParseFormatOptions`) and `ParseOptions::parse_rules`
  (`ParseRules`, `ParseRule`, `ParseRuleObject`, `ParseRuleType`,
  `ParseRuleOutput`) extract deterministic structured JSON using declarative CSS
  rules, returned on `Document::parsed`.
- `Format::Emails` and `Format::PhoneNumbers` (and matching `ParseFormat`
  variants) extract contact addresses and numbers onto `Document::emails` and
  `Document::phone_numbers`.
- `Format::LinksWithOptions` and `ParseFormat::LinksWithOptions`
  (`LinksFormatOptions { include_text }`) request links with visible anchor text
  on `Document::links_with_text` (`LinkWithText`) without changing
  `Format::Links`.
- Extended `ScreenshotOptions` and `Action::Screenshot` with `selector`, `clip`
  (`ScreenshotClip`), `format` (`ScreenshotImageFormat`), and
  `settle_animations`.
- `SearchOptions::lane` picks the search lane (`SearchLane::Instant` or
  `SearchLane::Ultra`).

### Deprecated

- `SearchOptions::enrichment`. Use `lane`.

## [2.24.0] - 2026-12-13

### Added

- `SearchOptions::enrichment` turns supplemental structured results on or off.
  `SearchData::additional_results` holds them as `SearchAdditionalResult`
  records.

### Changed

- Alexandria calls accept up to 20 argument sets per request, up from 10.

## [2.23.0] - 2026-11-30

### Added

- `ScrapeOptions::video_options` takes `VideoOptions` with an optional
  `max_resolution` (`VideoMaxResolution`, 144p to 2160p) that caps the video
  rendition height. It is sent as `maxResolution` on the video format object
  and omitted when unset, which returns best quality.

## [2.22.0] - 2026-11-17

### Added

- `ProductVariant` includes optional `gtin`, `mpn` and `condition`.

### Changed

- `ProductAvailability::in_stock` is now `Option<bool>`. It is `None` when the
  page does not state whether the product is in stock, including when the key
  is missing. Code that reads it as a `bool` must handle `None`, which means
  unknown stock.

## [2.21.10] - 2026-11-04

### Added

- `SearchPapersOptions::sort` accepts `relevance` or `date_desc`.
- `PaperResult` includes optional `created_date` and `update_date` strings
  in `YYYY-MM-DD` format for search and related-paper results.

## [2.21.9] - 2026-11-04

### Changed

- `Client::search_github`: the research index GitHub search endpoint it calls
  was removed after 2026-11-03. Use `Client::developer_search` instead. The
  method remains in the SDK until the next major release.
- `SearchCategory::Github` is documented as removed. Use
  `Client::developer_search` for GitHub issues, pull requests and READMEs.

## [2.21.8] - 2026-10-20

### Added

- `Client::developer_search` calls `POST /v2/search/developer`, the developer
  index of public repositories, GitHub issues, merged pull requests, READMEs
  and code documentation, with every filter the API takes
  (`DeveloperSearchOptions`). It replaces the deprecated `search_github`,
  which stops responding after 2026-11-03.

## [2.21.7] - 2026-10-19

### Fixed

- `screenshot_options`, `change_tracking_options` and `attribute_selectors` on
  `ScrapeOptions` (and `attribute_selectors` on `ParseOptions`) are now sent
  inside their v2 `screenshot`, `changeTracking` and `attributes` format
  objects instead of as top-level fields. The matching format is added to
  `formats` when it is missing.
- `SearchOptions::ignore_invalid_urls` now serializes as `ignoreInvalidURLs`.

## [2.21.6] - 2026-10-18

### Added

- `ScrapeOptions::check_prompt_injection` and
  `ParseOptions::check_prompt_injection` scan the content for prompt injection
  before LLM-backed formats run. A detection fails the request with
  `SCRAPE_PROMPT_INJECTION_DETECTED`. `JsonOptions::check_prompt_injection` is
  deprecated in favor of these.

## [2.21.5] - 2026-10-07

### Added

- `DocumentMetadata::provider` (`ScrapeProvider`) reports the third-party
  provider that served an Exchange scrape: its `id`, the access price in
  `credits_cost`, and every provider tried in `steps` (`ScrapeProviderStep`).
  It is `None` for any other scrape.

## [2.21.4] - 2026-10-07

### Fixed

- `scrape_alexandria` now waits for the API's full execution deadline. The
  execution timeout defaults to and is capped at 120 s, the same as the API,
  plus a 30 s margin for response delivery (150 s when no `timeout` is given).
  Before, it used no timeout by default, or the caller's `timeout` plus 5 s.

## [2.21.3] - 2026-10-06

### Added

- Added `AgentOptions::exchange` (`AgentExchangeOptions`) so agent runs can use
  the team's Exchange (Alexandria) data providers, including `approve` and
  `decline` answers to a pending approval. Added `AgentOptions::thread_id` and
  `AgentOptions::mode` (`AgentMode`) to continue a thread and run in chat mode.
- `AgentResponse` now carries `thread_id` and `thread_turn`.
  `AgentStatusResponse` now carries `thread_id`, `thread_turn`, `mode`,
  `message`, `pending_approval` (`AgentPendingApproval`), and `exchange`
  (`AgentExchangeSummary`).

## [2.21.2] - 2026-10-02

### Added

- Added `Client::get_parse_formats` for `GET /v2/parse/formats`, returning the
  upload formats `parse` accepts as `ParseFormatInfo` entries (`format`,
  `kind`, `extensions`, `mime_types`, `available`). `ParseFormatKind` falls
  back to `Unknown` for kinds this release does not know about.

## [2.21.1] - 2026-09-30

### Security

- Pagination `next` URLs followed by `get_crawl_status`,
  `get_batch_scrape_status`, and `get_monitor_check` are now pinned to the
  configured API origin, so the API key is never sent to another host.

## [2.19.0] - 2026-09-08

### Added

- Added `SearchOptions::country` to geo-target a v2 search. The field
  is omitted when the caller does not set it.

## [2.18.0] - 2026-08-31

### Added

- Added `Client::list_agents` returning a page of the team's agent runs
  (most recent first) with an optional `before` cursor. The method does not
  auto-paginate; pass the `before` value from the response's `next` URL to
  fetch the next page.

## [2.17.0] - 2026-08-26

### Added

- Added `AgentOptions::effort` (`AgentEffort`) for the agent reasoning budget,
  and `AgentStatusResponse::effort` for the effort a run used.
- Added `Client::get_agent_trace` returning the job's execution trace as typed
  `AgentTraceEvent`s (canonical event schema v1), with optional live-view
  browser sessions.
- Added `Client::get_agent_snapshot` returning the full content of an artifact
  snapshot referenced by an `artifact.updated` trace event.

## [2.16.1] - 2026-08-26

### Fixed

- Agent, crawl, batch scrape, map, and parse requests now send
  `origin: "rust-sdk@<version>"` for request attribution, matching the other
  SDKs. Agent requests previously sent no origin at all, which made them
  indistinguishable from raw API traffic server-side. A caller-provided
  `origin` is still respected.

## [2.16.0] - 2026-08-21

### Added

- Added `ParserConfig::Pdf.page_markers` to join PDF pages in
  `document.markdown` with `\n\n---\n\n<!-- page N -->\n\n`.

## [2.15.0] - 2026-08-21

### Added

- Added `AgentModel::Spark2` for the `spark-2` agent model, now the server-side
  default. Agent status responses for jobs running it previously failed to
  deserialize.
- Added `AgentModel::Unknown`, a `#[serde(other)]` catch-all so an agent status
  response naming a model this release predates degrades to `Unknown` instead
  of failing the parse and breaking the status wait loop. Read-only: it
  serializes to `"unknown"`, which the API rejects.

## [2.14.0] - 2026-08-19

### Added

- Added `ParserConfig::Pdf.pages` to request per-page PDF markdown.
- Added `Document.pages` (`PdfPage`) for physical page markdown.

## [2.13.0] - 2026-08-19

### Added

- Added `ParserConfig::Pdf.blocks` to request typed PDF layout blocks.
- Added `Document.blocks` (`PdfPageBlocks`) for per-page bounding boxes, block types, and reading order.

## [2.5.0] - 2026-05-12

### Added

- Added `Format::Video` and `Document.video` support for video extraction results.

## [0.1]

### Added

- [feat] Firecrawl rust sdk.
