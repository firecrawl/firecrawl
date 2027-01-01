# Firecrawl Go SDK

[English](./README.md)

[Firecrawl](https://firecrawl.dev) 为智能体提供知识基础设施，让它们能更好地利用互联网和 Alexandria。Alexandria 是我们的数据资源库，汇集了网页之外的各类信息。智能体可以搜索网页、阅读任意页面并在页面上执行操作，也可以通过 Alexandria 直接向数据提供方查询公司披露文件、法院记录、研究论文等，从源头获取答案。只需一个账号和一个 API 密钥，即可在现有工具中使用这些功能。

借助 Go SDK，你可以搜索网页、抓取内容、解析文件、爬取网站、发现站内 URL 并与网页交互，还可以运行 Agent 和 Monitor 任务，调用 Firecrawl Alexandria（详见下文的 [Alexandria 工具](#alexandria-tools)）。Firecrawl Cloud 提供 Alexandria 服务。

## 环境要求

- **Go** 1.23 或更高版本

## 安装

```bash
go get github.com/firecrawl/firecrawl/apps/go-sdk
```

## 配置 API 密钥

从 [Firecrawl 控制台](https://firecrawl.dev) 获取 API 密钥，并将其设为环境变量。

```bash
export FIRECRAWL_API_KEY="fc-your-api-key-here"
```

## 快速上手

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

### 单页抓取（Scrape）

抓取单个 URL，获取页面内容。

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

对于 YouTube、TikTok 等受支持平台的视频 URL，可以使用 `video` 格式。返回的 `Video` 字段是一个签名 URL，指向提取出的视频文件。

```go
doc, err := client.Scrape(ctx, "https://www.youtube.com/watch?v=dQw4w9WgXcQ", &firecrawl.ScrapeOptions{
	Formats: []string{"video"},
})
if err != nil {
	return err
}
fmt.Println(doc.Video)
```

如需设置输出视频的高度上限，请改用 `VideoFormat` 并将其传入 `FormatOptions`，例如 `FormatOptions: []interface{}{firecrawl.VideoFormat{MaxResolution: firecrawl.VideoMaxResolution480p}}`。要获得最佳画质，请省略 `MaxResolution`。

### 商品信息提取

在商品页面上使用 `product` 格式，可以提取商品标题、价格、库存状态和商品变体等结构化数据。
提取结果保存在返回文档的 `Product` 字段中。
这种格式采用确定性方法提取数据，而 `json` 格式则依赖大语言模型（LLM）。

```go
doc, err := client.Scrape(ctx, "https://example.com/products/widget", &firecrawl.ScrapeOptions{
	Formats: []string{"product"},
})
if err != nil {
	return err
}
fmt.Println(doc.Product)
```

### 菜单信息提取

在菜单页面上使用 `menu` 格式，可以提取商家、菜单分区、菜品、价格和供应情况等结构化数据。
提取结果保存在返回文档的 `Menu` 字段中。
这种格式采用确定性方法提取数据，而 `json` 格式则依赖大语言模型（LLM）。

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

在与抓取任务关联的浏览器会话中执行代码。

```go
resp, err := client.Interact(ctx, scrapeJobID, "document.title", &firecrawl.InteractParams{
	Language: "node",
	Timeout:  firecrawl.Int(30),
})

// Stop the browser session
deleteResp, err := client.StopInteractiveBrowser(ctx, scrapeJobID)
```

### 文件解析（Parse）

通过 multipart/form-data 上传本地文件（`html`、`pdf`、`docx` 等）并同步解析。
Parse 的选项不包含仅适用于浏览器的功能，例如变更跟踪、截图（screenshot）、品牌信息提取（branding）、
商品提取（product）、菜单提取（menu）、音频提取（audio）、视频提取（video）、浏览器操作（actions）、
等待时间（waitFor）、地理位置（location）和移动设备模拟（mobile）。`Proxy` 选项仅接受 `"auto"` 或 `"basic"`。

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

以下示例列出解析接口支持的输入格式。
如果接口支持某种格式，但当前部署未启用该格式（例如图像 OCR），则 `Available` 为 `false`。

```go
formats, err := client.GetParseFormats(ctx)
for _, f := range formats {
	fmt.Println(f.Format, f.Kind, f.Extensions, f.MimeTypes, f.Available)
}
```

### 网站爬取（Crawl）

爬取网站，获取多个页面的内容。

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

### 批量抓取（Batch Scrape）

在同一个任务中批量抓取多个 URL。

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

### 发现站内 URL（Map）

列出在指定网站上发现的 URL。

```go
mapData, err := client.Map(ctx, "https://example.com", &firecrawl.MapOptions{
	Search:            firecrawl.String("pricing"),
	IncludeSubdomains: firecrawl.Bool(true),
	Limit:             firecrawl.Int(100),
})
```

### 网页搜索（Search）

搜索网页，并抓取搜索结果所指向的页面内容。

```go
results, err := client.Search(ctx, "firecrawl web scraping", &firecrawl.SearchOptions{
	Limit: firecrawl.Int(5),
	ScrapeOptions: &firecrawl.ScrapeOptions{
		Formats: []string{"markdown"},
	},
})
```

### 开发者搜索（Developer Search）

搜索公开代码仓库、GitHub 议题、已合并的拉取请求、README 文件和代码文档。开发者搜索取代了研究索引中的 GitHub 搜索功能，后者在 2026-11-03 之后已被移除。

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

### 智能体（Agent）

运行 AI 智能体，提取结构化数据。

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

### 浏览器（Browser）

创建和管理独立的浏览器会话。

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

SDK 用不同的错误类型区分失败原因。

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

SDK 会自动重试因暂时性故障而失败的请求。
- 遇到 408、409、5xx 错误或连接失败时，SDK **会重试**。
- 对于 401、429 和其余 4xx 错误，SDK **不会重试**。
- 重试采用**指数退避**，退避系数可配置。

如果每次尝试都在传输层失败，返回的 `*FirecrawlError` 会包装最后一次尝试的底层错误。
因此，对于自定义 `http.Client`（通过 `option.WithHTTPClient` 传入）返回的错误，
可以使用 `errors.Is` 或 `errors.As` 进行匹配。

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

## 上下文支持

所有方法都接受 `context.Context` 参数，用于取消操作和设置截止时间。

```go
ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
defer cancel()

doc, err := client.Scrape(ctx, "https://example.com", nil)
```

## 指针辅助函数

SDK 提供以下辅助函数，方便为可选字段设置指针值。

```go
firecrawl.Bool(true)     // *bool
firecrawl.Int(50)        // *int
firecrawl.Int64(1000)    // *int64
firecrawl.String("test") // *string
firecrawl.Float64(0.5)   // *float64
```

## 版本发布

Go SDK 位于单体仓库的子目录中，
因此发布时遵循 Go 的[嵌套模块标签命名规则](https://go.dev/ref/mod#vcs-version)。
标签**必须**以模块所在的子目录路径为前缀。

```
apps/go-sdk/v1.3.0
```

Go 模块代理无法解析仅含版本号的 `v1.3.0` 标签。

### 发布流程

SDK 的版本号统一以
[`version.go`](./version.go) 中的定义为准。

```go
const Version = "1.3.0"
```

按以下步骤发布新版本。

1. 将 `Version` 常量更新为新版本号（见 `apps/go-sdk/version.go`）。
2. 将更改合并到 `main` 分支。
3. [`publish-go-sdk`](../../.github/workflows/publish-go-sdk.yml) 工作流
   会自动执行以下操作。
   - 在合并提交上创建 `apps/go-sdk/v{Version}` 标签。
   - 将标签推送到仓库。
   - 预热 `proxy.golang.org`，让
     [pkg.go.dev](https://pkg.go.dev/github.com/firecrawl/firecrawl/apps/go-sdk) 为该版本建立索引。

该工作流具有幂等性。如果标签已存在，工作流就不会执行任何操作。

### 使用指定版本

```bash
go get github.com/firecrawl/firecrawl/apps/go-sdk@v1.3.0
```

在模块路径后加上语义化版本号即可锁定版本。
无需直接引用 `apps/go-sdk/` 标签前缀，Go 工具链会自动完成转换。

## 许可证

MIT

<a name="alexandria-tools"></a>

## Alexandria 工具

请确保当前部署的 Alexandria API 与 SDK 匹配，且你的团队有权访问。
使用语义搜索发现工具时，SDK 除了返回网页结果，还会在 `SearchData.Tools` 字段中返回工具调用规范。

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

Find Tools 支持逐层查看工具信息，每个条目都包含用于获取下一层详情的请求。
如果还有更多结果，响应的顶层还会包含获取下一页的请求。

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

`ScrapeAlexandria` 还可以通过 `/v2/scrape` 执行选定的工具。
请检查每条结果的 `Error` 和 `CreditsCost` 字段。该方法在重试前只生成一次请求 ID。
如果上一次请求的结果不确定，重试时请保持请求体完全相同，并通过 `AlexandriaOptions.RequestID` 复用原请求 ID。
返回结果和 `AlexandriaExecutionError` 都包含 `RequestID`。
Find Tools 不消耗积分，执行选定的工具则按公布的价格计费。
