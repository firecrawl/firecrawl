# Firecrawl Go SDK

[Firecrawl](https://firecrawl.dev) is the knowledge infrastructure to make your agents smarter. It connects your agents to the web, and to Alexandria, our library of everything else. On the web, your agent can search, read any page and act on it. In Alexandria, it calls data providers for company filings, court records, research papers and more, and gets the answer from the source. It's one account and one key, and it works in the tools you already use.

This is the Go SDK. Use it to search, scrape, parse, crawl, map and interact with the web, run Agent and Monitor jobs, and call Firecrawl Alexandria, our library of everything else (see [Alexandria tools](#alexandria-tools) below). Alexandria is available on Firecrawl Cloud.

## Requirements

- **Go:** 1.23 or later

## Installation

```bash
go get github.com/firecrawl/firecrawl/apps/go-sdk
```

## API Key Setup

Get your API key from the [Firecrawl Dashboard](https://firecrawl.dev) and set it as an environment variable:

```bash
export FIRECRAWL_API_KEY="fc-your-api-key-here"
```

## Quick Start

```go
package main

import (
	"context"
	"fmt"
	"log"

	firecrawl "github.com/firecrawl/firecrawl/apps/go-sdk"
	"github.com/firecrawl/firecrawl/apps/go-sdk/option"
)

func main() {
	// Create a client (reads FIRECRAWL_API_KEY from environment)
	client, err := firecrawl.NewClient()
	if err != nil {
		log.Fatal(err)
	}

	// Or provide the API key directly
	client, err = firecrawl.NewClient(
		option.WithAPIKey("fc-your-api-key"),
	)
	if err != nil {
		log.Fatal(err)
	}

	ctx := context.Background()

	// Scrape a single page
	doc, err := client.Scrape(ctx, "https://example.com", &firecrawl.ScrapeOptions{
		Formats: []string{"markdown"},
	})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(doc.Markdown)
}
```

## Pagination

Crawl, batch scrape and monitor-check results are auto-paginated: the SDK follows
the `next` cursor until the API stops returning one. Two things the cursor can do
that you cannot ignore:

* **Bound the work** with `PaginationConfig`. No config means "follow every
  cursor", which is the historical behaviour.
* **A repeated cursor is an error.** If the API hands back a cursor it already
  sent — a repeat, or a cycle like `A -> B -> A` — pagination stops with
  `ErrPaginationRepeatedCursor` instead of looping and growing `Data` forever.

```go
job, err := client.Crawl(ctx, "https://docs.firecrawl.dev", &firecrawl.CrawlOptions{
    Limit: firecrawl.Int(500),
    Pagination: &firecrawl.PaginationConfig{
        MaxPages:    5,               // up to 5 extra pages after the first one
        MaxResults:  200,             // stop once a page brings the total to >= 200
        MaxWaitTime: 30 * time.Second, // also bounds each in-flight page request
    },
})
if err != nil {
    if errors.Is(err, firecrawl.ErrPaginationRepeatedCursor) {
        // the API looped: nothing was returned, retry or narrow the crawl
    }
    return err
}
if job.Next != "" {
    // bounded stop, not a complete result: resume later from job.Next
}
```

Notes on the bounds:

* `MaxPages` counts **additional** page requests, so `MaxPages: 5` performs the
  first request plus at most five more.
* `MaxResults` stops after the page that brings the total **to at least** that
  number, so the result can exceed it by up to one page. A first response that is
  already larger is returned unchanged.
* `MaxWaitTime` is applied to each next-page request as a context deadline, so a
  slow cursor cannot outlive the budget.
* Negative values are normalised to zero (no bound).

`PaginationConfig` is available on `CrawlOptions`, `BatchScrapeOptions` and
`GetMonitorCheckOptions`. The JS SDK has comparable bounds (`maxPages`,
`maxResults`, `maxWaitTime`); its cursor-loop behaviour is its own — only the Go
SDK treats a repeated cursor as an error, so do not assume identical results
across SDKs.

## Configuration

```go
client, err := firecrawl.NewClient(
	option.WithAPIKey("fc-your-api-key"),          // API key (or set FIRECRAWL_API_KEY env var)
	option.WithAPIURL("https://api.firecrawl.dev"), // Custom API URL
	option.WithMaxRetries(3),                        // Max retry attempts (default: 3)
	option.WithBackoffFactor(0.5),                   // Backoff factor in seconds (default: 0.5)
	option.WithTimeout(5 * time.Minute),             // HTTP timeout (default: 5 minutes)
	option.WithHTTPClient(customHTTPClient),          // Custom *http.Client
)
```

## API Reference

### Scrape

Scrape a single URL and get its content.

```go
// Basic scrape
doc, err := client.Scrape(ctx, "https://example.com", nil)

// With options
doc, err := client.Scrape(ctx, "https://example.com", &firecrawl.ScrapeOptions{
	Formats:         []string{"markdown", "html"},
	OnlyMainContent: firecrawl.Bool(true),
	WaitFor:         firecrawl.Int(5000),
	Location:        &firecrawl.LocationConfig{Country: "US"},
})
```

### Video Extraction

Use the `video` format on supported video URLs, including YouTube and TikTok. The returned `Video` field is a signed URL to the extracted video file.

```go
doc, err := client.Scrape(ctx, "https://www.youtube.com/watch?v=dQw4w9WgXcQ", &firecrawl.ScrapeOptions{
	Formats: []string{"video"},
})
if err != nil {
	return err
}
fmt.Println(doc.Video)
```

To cap the rendition height, pass a `VideoFormat` in `FormatOptions` instead, for example `FormatOptions: []interface{}{firecrawl.VideoFormat{MaxResolution: firecrawl.VideoMaxResolution480p}}`. Omit `MaxResolution` for best quality.

### Product Extraction

Use the `product` format on product pages for structured product extraction
(title, price, availability, variants). The result is returned on the document's
`Product` field. This is the deterministic counterpart to the LLM-based `json` format.

```go
doc, err := client.Scrape(ctx, "https://example.com/products/widget", &firecrawl.ScrapeOptions{
	Formats: []string{"product"},
})
if err != nil {
	return err
}
fmt.Println(doc.Product)
```

### Menu Extraction

Use the `menu` format on menu pages for structured menu extraction
(merchant, sections, items, prices, availability). The result is returned on the
document's `Menu` field. This is the deterministic counterpart to the LLM-based `json` format.

```go
doc, err := client.Scrape(ctx, "https://example.com/menu", &firecrawl.ScrapeOptions{
	Formats: []string{"menu"},
})
if err != nil {
	return err
}
fmt.Println(doc.Menu)
```

#### Interactive Browser

Execute code in a scrape-bound browser session:

```go
resp, err := client.Interact(ctx, scrapeJobID, "document.title", &firecrawl.InteractParams{
	Language: "node",
	Timeout:  firecrawl.Int(30),
})

// Stop the browser session
deleteResp, err := client.StopInteractiveBrowser(ctx, scrapeJobID)
```

### Parse

Upload a local file (`html`, `pdf`, `docx`, etc.) via multipart form data and
parse it synchronously. Parse options intentionally exclude browser-only
features such as change tracking, screenshot, branding, product, menu, audio, video, actions,
waitFor, location, and mobile. The `Proxy` option only accepts `"auto"` or `"basic"`.

```go
// From disk
file, err := firecrawl.NewParseFileFromPath("./document.pdf")

// Or from memory
file := firecrawl.NewParseFileFromBytes("upload.html", []byte("<html>hi</html>"))
file.ContentType = "text/html"

doc, err := client.Parse(ctx, file, &firecrawl.ParseOptions{
	Formats: []string{"markdown"},
})
fmt.Println(doc.Markdown)
```

List the input formats the parse endpoint accepts. `Available` is `false` when
a format is supported but disabled on the deployment (for example, image OCR).

```go
formats, err := client.GetParseFormats(ctx)
for _, f := range formats {
	fmt.Println(f.Format, f.Kind, f.Extensions, f.MimeTypes, f.Available)
}
```

### Crawl

Crawl a website and get content from multiple pages.

```go
// Auto-polling: starts the crawl and waits for completion
job, err := client.Crawl(ctx, "https://example.com", &firecrawl.CrawlOptions{
	Limit:             firecrawl.Int(50),
	MaxDiscoveryDepth: firecrawl.Int(3),
	ScrapeOptions:     &firecrawl.ScrapeOptions{
		Formats: []string{"markdown"},
	},
})

// Or manage polling manually
resp, err := client.StartCrawl(ctx, "https://example.com", &firecrawl.CrawlOptions{
	Limit: firecrawl.Int(50),
})

// Check status
status, err := client.GetCrawlStatus(ctx, resp.ID)

// Cancel
_, err = client.CancelCrawl(ctx, resp.ID)

// Get errors
errors, err := client.GetCrawlErrors(ctx, resp.ID)
```

### Batch Scrape

Scrape multiple URLs in a single batch job.

```go
urls := []string{
	"https://example.com/page1",
	"https://example.com/page2",
	"https://example.com/page3",
}

// Auto-polling
job, err := client.BatchScrape(ctx, urls, &firecrawl.BatchScrapeOptions{
	ScrapeOptions: &firecrawl.ScrapeOptions{
		Formats: []string{"markdown"},
	},
})
if err != nil {
	log.Fatal(err)
}

fmt.Println("batch", job.ID, "scraped", len(job.Data), "pages")

// Pages that responded with an HTTP error (404, 429, 5xx, ...) are still
// returned in job.Data, with the original status in metadata.statusCode.
for _, doc := range job.Data {
	if status, _ := doc.Metadata["statusCode"].(float64); status >= 400 {
		fmt.Printf("%s responded with HTTP %d\n", doc.Metadata["sourceURL"], int(status))
	}
}

// URLs that could not be scraped at all (DNS errors, timeouts, ...) are
// listed in job.Errors with a stable code, and robots.txt-blocked URLs in
// job.RobotsBlocked.
for _, e := range job.Errors {
	fmt.Printf("%s failed: %s (%s)\n", e.URL, e.Code, e.Error)
}
for _, u := range job.RobotsBlocked {
	fmt.Println(u, "blocked by robots.txt")
}

// Or manage manually
resp, err := client.StartBatchScrape(ctx, urls, nil)
status, err := client.GetBatchScrapeStatus(ctx, resp.ID)
errs, err := client.GetBatchScrapeErrors(ctx, resp.ID)
fmt.Println(len(errs.Errors), "URLs failed,", len(errs.RobotsBlocked), "blocked by robots.txt")
_, err = client.CancelBatchScrape(ctx, resp.ID)
```

### Map

Discover URLs on a website.

```go
mapData, err := client.Map(ctx, "https://example.com", &firecrawl.MapOptions{
	Search:            firecrawl.String("pricing"),
	IncludeSubdomains: firecrawl.Bool(true),
	Limit:             firecrawl.Int(100),
})
```

### Search

Search the web and get scraped results.

```go
results, err := client.Search(ctx, "firecrawl web scraping", &firecrawl.SearchOptions{
	Limit: firecrawl.Int(5),
	ScrapeOptions: &firecrawl.ScrapeOptions{
		Formats: []string{"markdown"},
	},
})
```

### Developer Search

Search public repositories, GitHub issues, merged pull requests, READMEs and code documentation. It replaces the research index GitHub search, which was removed after 2026-11-03.

```go
resp, err := client.DeveloperSearch(ctx, "retry an http request with exponential backoff", &firecrawl.DeveloperSearchOptions{
	K:     firecrawl.Int(5),
	Types: []string{"issue", "pull_request"},
	Repos: []string{"golang/go"},
})
if err != nil {
	log.Fatal(err)
}
for _, r := range resp.Results {
	fmt.Println(r.Title, r.URL)
}
```

### Agent

Run an AI-powered agent to extract structured data.

```go
// Auto-polling
status, err := client.Agent(ctx, &firecrawl.AgentOptions{
	Prompt: "Find all pricing plans and their features",
	URLs:   []string{"https://example.com/pricing"},
	Schema: map[string]interface{}{
		"type": "object",
		"properties": map[string]interface{}{
			"plans": map[string]interface{}{
				"type": "array",
				"items": map[string]interface{}{
					"type": "object",
					"properties": map[string]interface{}{
						"name":  map[string]interface{}{"type": "string"},
						"price": map[string]interface{}{"type": "string"},
					},
				},
			},
		},
	},
})

// Or manage manually
resp, err := client.StartAgent(ctx, &firecrawl.AgentOptions{
	Prompt: "Extract product information",
})
status, err := client.GetAgentStatus(ctx, resp.ID)
_, err = client.CancelAgent(ctx, resp.ID)

// Let the agent use Exchange data providers connected to your team
status, err = client.Agent(ctx, &firecrawl.AgentOptions{
	Prompt: "Summarize the latest earnings for AAPL",
	Exchange: &firecrawl.AgentExchangeOptions{
		Enabled:  firecrawl.Bool(true),
		Toolkits: &[]string{"your-provider-slug"},
	},
})
```

### Browser

Create and manage standalone browser sessions.

```go
// Create a browser session
session, err := client.Browser(ctx, &firecrawl.BrowserOptions{
	TTL:           firecrawl.Int(300),
	StreamWebView: firecrawl.Bool(true),
})

// Execute code
result, err := client.BrowserExecute(ctx, session.ID, "echo 'hello'", &firecrawl.BrowserExecuteParams{
	Language: "bash",
	Timeout:  firecrawl.Int(30),
})

// List sessions
list, err := client.ListBrowsers(ctx, "active")

// Delete session
_, err = client.DeleteBrowser(ctx, session.ID)
```

### Usage & Metrics

```go
// Check concurrency
concurrency, err := client.GetConcurrency(ctx)
fmt.Printf("Using %d of %d\n", concurrency.Concurrency, concurrency.MaxConcurrency)

// Check credit usage
credits, err := client.GetCreditUsage(ctx)
fmt.Printf("Remaining: %d of %d\n", credits.RemainingCredits, credits.PlanCredits)
```

## Error Handling

The SDK uses typed errors for different failure scenarios:

```go
doc, err := client.Scrape(ctx, "https://example.com", nil)
if err != nil {
	var authErr *firecrawl.AuthenticationError
	var rateErr *firecrawl.RateLimitError
	var timeoutErr *firecrawl.JobTimeoutError
	var fcErr *firecrawl.FirecrawlError

	switch {
	case errors.As(err, &authErr):
		fmt.Println("Invalid API key:", authErr.Message)
	case errors.As(err, &rateErr):
		fmt.Println("Rate limited:", rateErr.Message)
	case errors.As(err, &timeoutErr):
		fmt.Printf("Job %s timed out after %ds\n", timeoutErr.JobID, timeoutErr.TimeoutSeconds)
	case errors.As(err, &fcErr):
		fmt.Printf("API error (HTTP %d): %s\n", fcErr.StatusCode, fcErr.Message)
	default:
		fmt.Println("Unexpected error:", err)
	}
}
```

### Retry Logic

The SDK automatically retries transient failures:
- **Retried:** 408, 409, 5xx errors, and connection failures
- **Not retried:** 401, 429, and other 4xx errors
- **Backoff:** Exponential backoff with configurable factor

When every attempt fails at the transport layer, the returned `*FirecrawlError` wraps the
last underlying error, so errors raised by a custom `http.Client` (passed with
`option.WithHTTPClient`) can be matched with `errors.Is` or `errors.As`:

```go
var errResponseTooLarge = errors.New("response too large")

const maxResponseBytes = 20 << 20

type cappedBody struct {
	io.ReadCloser
	remaining int64
}

func (b *cappedBody) Read(p []byte) (int, error) {
	if b.remaining <= 0 {
		return 0, errResponseTooLarge
	}
	if int64(len(p)) > b.remaining {
		p = p[:b.remaining]
	}
	n, err := b.ReadCloser.Read(p)
	b.remaining -= int64(n)
	if b.remaining <= 0 {
		return n, errResponseTooLarge
	}
	return n, err
}

type cappingTransport struct{}

func (cappingTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	resp, err := http.DefaultTransport.RoundTrip(req)
	if err != nil {
		return nil, err
	}
	resp.Body = &cappedBody{ReadCloser: resp.Body, remaining: maxResponseBytes + 1}
	return resp, nil
}

client, _ := firecrawl.NewClient(
	option.WithHTTPClient(&http.Client{Transport: cappingTransport{}}),
	option.WithMaxRetries(0),
)
_, err := client.Scrape(ctx, "https://example.com", nil)
if errors.Is(err, errResponseTooLarge) {
	// The response exceeded maxResponseBytes.
}
```

## Context Support

All methods accept a `context.Context` for cancellation and deadline control:

```go
ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
defer cancel()

doc, err := client.Scrape(ctx, "https://example.com", nil)
```

## Pointer Helpers

The SDK provides convenience functions for optional fields:

```go
firecrawl.Bool(true)     // *bool
firecrawl.Int(50)        // *int
firecrawl.Int64(1000)    // *int64
firecrawl.String("test") // *string
firecrawl.Float64(0.5)   // *float64
```

## Releases

The Go SDK lives in a monorepo subdirectory, so releases follow Go's
[nested module tagging](https://go.dev/ref/mod#vcs-version) convention. Tags
**must** be prefixed with the module subdirectory path:

```
apps/go-sdk/v1.3.0
```

A bare `v1.3.0` tag will not be resolvable by the Go module proxy.

### Release workflow

The SDK version is the single source of truth in
[`version.go`](./version.go):

```go
const Version = "1.3.0"
```

To cut a release:

1. Bump the `Version` constant in `apps/go-sdk/version.go`
2. Merge to `main`
3. The [`publish-go-sdk`](../../.github/workflows/publish-go-sdk.yml) workflow
   will automatically:
   - create the `apps/go-sdk/v{Version}` tag on the merge commit,
   - push it to the repository,
   - warm `proxy.golang.org` to trigger indexing on
     [pkg.go.dev](https://pkg.go.dev/github.com/firecrawl/firecrawl/apps/go-sdk).

The workflow is idempotent: if the tag already exists, it is a no-op.

### Consuming a specific version

```bash
go get github.com/firecrawl/firecrawl/apps/go-sdk@v1.3.0
```

Users pin via the semantic version suffix; they never reference the
`apps/go-sdk/` tag prefix directly — Go's toolchain handles the translation.

## License

MIT

## Alexandria tools

Requires the matching Alexandria API deployment and team access. Semantic discovery
returns contracts alongside web results in `SearchData.Tools`:

```go
limit := 2
result, err := client.Search(ctx, "podcast conversations about AI agents", &firecrawl.SearchOptions{
    Sources: []interface{}{"web", "alexandria"},
    Limit: &limit,
})
if err != nil {
    return err
}
fmt.Println(result.Tools, result.Warning)
```

For progressive disclosure, Find Tools returns an item's next detail request and,
when more results are available, a top-level next page request:

```go
found, err := client.FindTools(ctx, &firecrawl.FindToolsOptions{
    Providers: []string{"particle"},
    Limit: &limit,
})
if err != nil {
    return err
}
fmt.Println(found.Items)
if found.Next != nil {
    page, err := client.ScrapeAlexandria(ctx, []firecrawl.AlexandriaCall{*found.Next}, nil)
    if err != nil {
        return err
    }
    fmt.Println(page.Alexandria)
}
```

`ScrapeAlexandria` also executes selected tools through `/v2/scrape`. Inspect each
result's `Error` and `CreditsCost`. It generates one request ID before retries;
reuse `AlexandriaOptions.RequestID` for the identical payload after an uncertain
outcome. Both results and `AlexandriaExecutionError` carry `RequestID`. Find Tools
costs zero credits; selected tool execution uses the published price.
