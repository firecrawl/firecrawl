[English](README.md) | **简体中文**

# Firecrawl Go SDK

[Firecrawl](https://firecrawl.dev) 是让你的 Agent 更聪明的知识基础设施。它把你的 Agent 连接到 Web，也连接到 Alexandria——我们收录其他一切内容的资料库。在 Web 上，你的 Agent 可以搜索、阅读任意页面并在页面上执行操作；在 Alexandria 中，它调用数据提供方获取公司文件、法庭记录、研究论文等内容，并从源头拿到答案。一个账户、一把密钥，在你已经在用的工具里就能工作。

这是 Go SDK。用它来搜索、抓取、解析、爬取、映射 Web 并与之交互，运行 Agent 和 Monitor 任务，以及调用 Firecrawl Alexandria——我们收录其他一切内容的资料库（见下文 [Alexandria tools](#alexandria-tools)）。Alexandria 在 Firecrawl Cloud 上可用。

## 环境要求

- **Go：** 1.23 或更高版本

## 安装

```bash
go get github.com/firecrawl/firecrawl/apps/go-sdk
```

## API 密钥设置

从 [Firecrawl Dashboard](https://firecrawl.dev) 获取你的 API 密钥，并将其设置为环境变量：

```bash
export FIRECRAWL_API_KEY="fc-your-api-key-here"
```

## 快速开始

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

## 配置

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

## API 参考

### Scrape（抓取）

抓取单个 URL 并获取其内容。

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

### 视频提取

在受支持的视频 URL（包括 YouTube 和 TikTok）上使用 `video` 格式。返回的 `Video` 字段是提取出的视频文件的签名 URL。

```go
doc, err := client.Scrape(ctx, "https://www.youtube.com/watch?v=dQw4w9WgXcQ", &firecrawl.ScrapeOptions{
	Formats: []string{"video"},
})
if err != nil {
	return err
}
fmt.Println(doc.Video)
```

如需限制输出视频的高度，可改在 `FormatOptions` 中传入 `VideoFormat`，例如 `FormatOptions: []interface{}{firecrawl.VideoFormat{MaxResolution: firecrawl.VideoMaxResolution480p}}`。省略 `MaxResolution` 则获取最佳画质。

### 商品提取

在商品页面上使用 `product` 格式进行结构化商品提取（标题、价格、库存状态、规格变体）。结果返回在文档的 `Product` 字段中。这是基于 LLM 的 `json` 格式的确定性对应方案。

```go
doc, err := client.Scrape(ctx, "https://example.com/products/widget", &firecrawl.ScrapeOptions{
	Formats: []string{"product"},
})
if err != nil {
	return err
}
fmt.Println(doc.Product)
```

### 菜单提取

在菜单页面上使用 `menu` 格式进行结构化菜单提取（商家、分类、菜品、价格、供应状态）。结果返回在文档的 `Menu` 字段中。这是基于 LLM 的 `json` 格式的确定性对应方案。

```go
doc, err := client.Scrape(ctx, "https://example.com/menu", &firecrawl.ScrapeOptions{
	Formats: []string{"menu"},
})
if err != nil {
	return err
}
fmt.Println(doc.Menu)
```

#### 交互式浏览器

在与抓取绑定的浏览器会话中执行代码：

```go
resp, err := client.Interact(ctx, scrapeJobID, "document.title", &firecrawl.InteractParams{
	Language: "node",
	Timeout:  firecrawl.Int(30),
})

// Stop the browser session
deleteResp, err := client.StopInteractiveBrowser(ctx, scrapeJobID)
```

### Parse（解析）

通过 multipart form data 上传本地文件（`html`、`pdf`、`docx` 等）并同步解析。Parse 选项有意排除了仅浏览器可用的功能，例如变更追踪、截图、品牌识别、商品、菜单、音频、视频、actions、waitFor、location 和 mobile。`Proxy` 选项只接受 `"auto"` 或 `"basic"`。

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

列出 parse 端点接受的输入格式。当某种格式受支持但在当前部署中被禁用时（例如图片 OCR），`Available` 为 `false`。

```go
formats, err := client.GetParseFormats(ctx)
for _, f := range formats {
	fmt.Println(f.Format, f.Kind, f.Extensions, f.MimeTypes, f.Available)
}
```

### Crawl（爬取）

爬取一个网站并获取多个页面的内容。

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

### Batch Scrape（批量抓取）

在单个批量任务中抓取多个 URL。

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

### Map（站点映射）

发现网站上的 URL。

```go
mapData, err := client.Map(ctx, "https://example.com", &firecrawl.MapOptions{
	Search:            firecrawl.String("pricing"),
	IncludeSubdomains: firecrawl.Bool(true),
	Limit:             firecrawl.Int(100),
})
```

### Search（搜索）

搜索 Web 并获取抓取后的结果。

```go
results, err := client.Search(ctx, "firecrawl web scraping", &firecrawl.SearchOptions{
	Limit: firecrawl.Int(5),
	ScrapeOptions: &firecrawl.ScrapeOptions{
		Formats: []string{"markdown"},
	},
})
```

### Developer Search（开发者搜索）

搜索公开仓库、GitHub issue、已合并的 pull request、README 和代码文档。它替代了研究索引中的 GitHub 搜索，后者已于 2026-11-03 之后被移除。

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

运行由 AI 驱动的 Agent 来提取结构化数据。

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

### Browser（浏览器）

创建并管理独立的浏览器会话。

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

### 用量与指标

```go
// Check concurrency
concurrency, err := client.GetConcurrency(ctx)
fmt.Printf("Using %d of %d\n", concurrency.Concurrency, concurrency.MaxConcurrency)

// Check credit usage
credits, err := client.GetCreditUsage(ctx)
fmt.Printf("Remaining: %d of %d\n", credits.RemainingCredits, credits.PlanCredits)
```

## 错误处理

SDK 针对不同的失败场景使用类型化错误：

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

### 重试逻辑

SDK 会自动重试暂时性失败：
- **会重试：** 408、409、5xx 错误，以及连接失败
- **不会重试：** 401、429 和其他 4xx 错误
- **退避：** 指数退避，退避因子可配置

当每次尝试都在传输层失败时，返回的 `*FirecrawlError` 会包装最后一个底层错误，因此自定义 `http.Client`（通过 `option.WithHTTPClient` 传入）产生的错误可以用 `errors.Is` 或 `errors.As` 匹配：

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

## Context 支持

所有方法都接受 `context.Context`，用于取消和截止时间控制：

```go
ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
defer cancel()

doc, err := client.Scrape(ctx, "https://example.com", nil)
```

## 指针辅助函数

SDK 为可选字段提供便捷函数：

```go
firecrawl.Bool(true)     // *bool
firecrawl.Int(50)        // *int
firecrawl.Int64(1000)    // *int64
firecrawl.String("test") // *string
firecrawl.Float64(0.5)   // *float64
```

## 发布

Go SDK 位于 monorepo 的子目录中，因此发布遵循 Go 的[嵌套模块打标签](https://go.dev/ref/mod#vcs-version)约定。标签**必须**以模块子目录路径为前缀：

```
apps/go-sdk/v1.3.0
```

裸的 `v1.3.0` 标签无法被 Go 模块代理解析。

### 发布流程

SDK 版本的唯一事实来源是 [`version.go`](./version.go)：

```go
const Version = "1.3.0"
```

发布新版本时：

1. 提升 `apps/go-sdk/version.go` 中的 `Version` 常量
2. 合并到 `main`
3. [`publish-go-sdk`](../../.github/workflows/publish-go-sdk.yml) 工作流会自动：
   - 在合并提交上创建 `apps/go-sdk/v{Version}` 标签，
   - 将其推送到仓库，
   - 预热 `proxy.golang.org` 以触发 [pkg.go.dev](https://pkg.go.dev/github.com/firecrawl/firecrawl/apps/go-sdk) 的索引。

该工作流是幂等的：如果标签已存在，它就是一次空操作。

### 使用指定版本

```bash
go get github.com/firecrawl/firecrawl/apps/go-sdk@v1.3.0
```

用户通过语义版本后缀固定版本；他们从不直接引用 `apps/go-sdk/` 标签前缀——Go 工具链会处理这一转换。

## 许可证

MIT

## Alexandria tools

需要对应的 Alexandria API 部署和团队访问权限。语义发现会在 `SearchData.Tools` 中同时返回契约和 Web 结果：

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

为了渐进式披露，Find Tools 会返回某个条目的下一个详情请求，并且在有更多结果时，返回一个顶层的下一页请求：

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

`ScrapeAlexandria` 还会通过 `/v2/scrape` 执行选定的工具。检查每个结果的 `Error` 和 `CreditsCost`。它会在重试前生成一个请求 ID；在结果不确定时，对完全相同的载荷复用 `AlexandriaOptions.RequestID`。两个结果和 `AlexandriaExecutionError` 都携带 `RequestID`。Find Tools 不消耗 credits；选定工具的执行按公布的价格收费。
