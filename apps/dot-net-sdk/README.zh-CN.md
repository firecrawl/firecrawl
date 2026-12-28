# Firecrawl .NET SDK

[Firecrawl](https://firecrawl.dev) 是让你的智能体更聪明的知识基础设施。它将你的智能体连接到网络，以及 Alexandria——我们汇聚其他一切内容的资料库。在网络上，你的智能体可以搜索、读取任意页面并对其采取行动。在 Alexandria 中，它调用数据提供商获取公司备案、法院记录、研究论文等内容，并从源头获得答案。一个账户、一个密钥，即可在你已使用的工具中工作。

这是 .NET SDK。你可以用它搜索、抓取、解析、爬取和映射网络，并运行 Monitor 任务。Alexandria 可在 Firecrawl Cloud 上使用。

## 安装

```bash
dotnet add package firecrawl-sdk
```

## 快速开始

```csharp
using Firecrawl;
using Firecrawl.Models;

// Create a client
var client = new FirecrawlClient("fc-your-api-key");

// Scrape a single page
var doc = await client.ScrapeAsync("https://example.com",
    new ScrapeOptions { Formats = new List<object> { "markdown" } });

Console.WriteLine(doc.Markdown);
```

## 配置

### API 密钥

API 密钥可以通过两种方式提供（按优先级排序）：

1. 构造函数参数：`new FirecrawlClient("fc-your-api-key")`
2. 环境变量：`FIRECRAWL_API_KEY`

```csharp
// From environment variable
var client = new FirecrawlClient();

// Explicit API key
var client = new FirecrawlClient(apiKey: "fc-your-api-key");

// Custom API URL (for self-hosted instances)
var client = new FirecrawlClient(
    apiKey: "fc-your-api-key",
    apiUrl: "https://your-firecrawl-instance.com");

// Custom HttpClient
var httpClient = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
var client = new FirecrawlClient(
    apiKey: "fc-your-api-key",
    httpClient: httpClient);
```

## 用法

### 抓取

```csharp
// Basic scrape
var doc = await client.ScrapeAsync("https://example.com");

// Scrape with options
var doc = await client.ScrapeAsync("https://example.com",
    new ScrapeOptions
    {
        Formats = new List<object> { "markdown", "html" },
        OnlyMainContent = true,
        WaitFor = 5000
    });

Console.WriteLine(doc.Markdown);
Console.WriteLine(doc.Html);
```

### 视频提取

在受支持的视频 URL（包括 YouTube 和 TikTok）上使用 `video` 格式。返回的 `Video` 属性是提取出的视频文件的签名 URL。

```csharp
var doc = await client.ScrapeAsync("https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    new ScrapeOptions { Formats = new List<object> { "video" } });

Console.WriteLine(doc.Video);
```

如需限制视频版本的高度，请在 `Formats` 中传入 `new VideoFormat { MaxResolution = VideoFormat.Resolution480p }` 代替 `"video"`。将 `MaxResolution` 留空（null）可获得最佳画质。

### 产品提取

在产品页面上使用 `product` 格式，通过文档的 `Product` 属性获取结构化产品提取
（标题、品牌和变体，每个变体都有各自的价格和库存状态）。它是基于 LLM 的
`json` 格式的确定性对应方案。

```csharp
var doc = await client.ScrapeAsync("https://example.com/product/123",
    new ScrapeOptions { Formats = new List<object> { "product" } });

Console.WriteLine(doc.Product);
```

### 菜单提取

在餐厅/商家页面上使用 `menu` 格式，通过文档的 `Menu` 属性获取结构化菜单
提取（商家资料加上有序的分区，每个分区包含带有各自价格、库存状态和图片的菜品）。它
是基于 LLM 的 `json` 格式的确定性对应方案。

```csharp
var doc = await client.ScrapeAsync("https://example.com/restaurant/123",
    new ScrapeOptions { Formats = new List<object> { "menu" } });

Console.WriteLine(doc.Menu);
```

### 交互

在抓取任务的浏览器会话中运行代码或自然语言提示，
完成后停止会话。任务 ID 是被抓取文档的
`metadata.scrapeId`。

```csharp
var doc = await client.ScrapeAsync("https://example.com");
var scrapeId = doc.Metadata!["scrapeId"].ToString()!;

// Run code (language: "node" by default, or "python" / "bash")
var run = await client.InteractAsync(scrapeId, "console.log(await page.title())");
Console.WriteLine(run.Stdout);   // Example Domain
Console.WriteLine(run.ExitCode); // 0

// Or describe what to do in plain language
var agent = await client.InteractAsync(scrapeId, null, prompt: "Click the first link");
Console.WriteLine(agent.Output);

// Stop the browser session
var stop = await client.StopInteractiveBrowserAsync(scrapeId);
Console.WriteLine(stop.CreditsBilled);
```

`InteractAsync` 返回 `Stdout`、`Stderr`、`Result`、`ExitCode`、`Killed`、`Truncated` 和 `Output`（用于提示），
以及会话的 `CdpUrl`、`LiveViewUrl` 和 `InteractiveLiveViewUrl`。`timeout` 的单位为秒（1-300，默认 30）。

### 爬取

```csharp
// Crawl with auto-polling (waits for completion)
var job = await client.CrawlAsync("https://example.com",
    new CrawlOptions
    {
        Limit = 50,
        MaxDiscoveryDepth = 3,
        ExcludePaths = new List<string> { "/admin/*" }
    });

foreach (var page in job.Data!)
{
    Console.WriteLine(page.Markdown);
}

// Start crawl without waiting
var response = await client.StartCrawlAsync("https://example.com",
    new CrawlOptions { Limit = 100 });

// Check status later
var status = await client.GetCrawlStatusAsync(response.Id!);
Console.WriteLine($"Status: {status.Status}, Progress: {status.Completed}/{status.Total}");

// Cancel a crawl
await client.CancelCrawlAsync(response.Id!);
```

### 批量抓取

```csharp
// Batch scrape with auto-polling
var urls = new List<string>
{
    "https://example.com/page1",
    "https://example.com/page2",
    "https://example.com/page3"
};

var job = await client.BatchScrapeAsync(urls,
    new BatchScrapeOptions
    {
        Options = new ScrapeOptions
        {
            Formats = new List<object> { "markdown" }
        }
    });

foreach (var doc in job.Data!)
{
    Console.WriteLine(doc.Markdown);
}
```

### Agent

在提示中描述你的需求；智能体会搜索、导航并提取它。
传入 JSON Schema 可获得结构化输出。

```csharp
// Run an agent job with auto-polling (waits until it completes, fails or is cancelled)
var result = await client.AgentAsync("Find the pricing plans and their monthly prices",
    new AgentOptions
    {
        Urls = new List<string> { "https://example.com" },
        Schema = new Dictionary<string, object>
        {
            ["type"] = "object",
            ["properties"] = new Dictionary<string, object>
            {
                ["plans"] = new Dictionary<string, object> { ["type"] = "array" }
            }
        }
    });

if (result.Status == "completed")
    Console.WriteLine(result.Data);
else
    Console.WriteLine($"{result.Status}: {result.Error}");

// Start an agent job without waiting
var started = await client.StartAgentAsync("Summarize the latest blog post on example.com");

// Check status later
var status = await client.GetAgentStatusAsync(started.Id!);
Console.WriteLine($"Status: {status.Status}, Credits used: {status.CreditsUsed}");

// Cancel an agent job
await client.CancelAgentAsync(started.Id!);
```

### 解析

通过 `/v2/parse` 端点上传并解析本地文件（HTML、PDF、DOCX 等）。
解析不支持 `actions`、`waitFor`、`location`、`mobile` 等浏览器渲染选项，
也不支持 `screenshot` / `branding` / `changeTracking` / `audio` / `video` 格式。

```csharp
using Firecrawl;
using Firecrawl.Models;

var client = new FirecrawlClient("fc-your-api-key");

// From a file on disk
var doc = await client.ParseAsync(
    ParseFile.FromPath("report.pdf"),
    new ParseOptions
    {
        Formats = new List<object> { "markdown" },
        OnlyMainContent = true,
    });

Console.WriteLine(doc.Markdown);

// From in-memory bytes
byte[] html = File.ReadAllBytes("snapshot.html");
var parsed = await client.ParseAsync(
    ParseFile.FromBytes("snapshot.html", html, "text/html"));
```

#### 支持的解析格式

`GetParseFormatsAsync` 列出 `/v2/parse` 接受的格式，以及它们的
扩展名、MIME 类型和每种格式在部署上是否可用
（当图片 OCR 被禁用时，图片格式不可用）。

```csharp
var formats = await client.GetParseFormatsAsync();

foreach (var f in formats.Where(f => f.Available))
{
    Console.WriteLine($"{f.Format} ({f.Kind}): {string.Join(", ", f.Extensions)}");
}
```

### 映射（URL 发现）

```csharp
// Discover URLs on a website
var data = await client.MapAsync("https://example.com",
    new MapOptions
    {
        Search = "pricing",
        Limit = 100
    });

foreach (var link in data.Links!)
{
    Console.WriteLine($"{link.Url} {link.Title}");
}
```

### 搜索

```csharp
// Web search
var results = await client.SearchAsync("firecrawl web scraping",
    new SearchOptions
    {
        Limit = 5,
        Location = "US"
    });
```

### 开发者搜索

搜索公开仓库、GitHub 议题、已合并的拉取请求、README 和代码文档。它取代了研究索引的 GitHub 搜索功能，后者已于 2026-11-03 之后移除。

```csharp
var response = await client.DeveloperSearchAsync("retry an http request with exponential backoff",
    new DeveloperSearchOptions
    {
        K = 5,
        Types = new List<string> { "issue", "pull_request" },
        Repos = new List<string> { "square/okhttp" }
    });

foreach (var result in response.Results!)
{
    Console.WriteLine($"{result.Title} {result.Url}");
}
```

### 用量与指标

```csharp
// Check concurrency
var concurrency = await client.GetConcurrencyAsync();
Console.WriteLine($"Current: {concurrency.Current}, Max: {concurrency.MaxConcurrency}");

// Check credit usage
var usage = await client.GetCreditUsageAsync();
Console.WriteLine($"Remaining credits: {usage.RemainingCredits}");
```

## 错误处理

```csharp
using Firecrawl.Exceptions;

try
{
    var doc = await client.ScrapeAsync("https://example.com");
}
catch (AuthenticationException ex)
{
    // 401 - Invalid API key
    Console.WriteLine($"Auth error: {ex.Message}");
}
catch (RateLimitException ex)
{
    // 429 - Too many requests
    Console.WriteLine($"Rate limited: {ex.Message}");
}
catch (JobTimeoutException ex)
{
    // Async job timed out
    Console.WriteLine($"Job {ex.JobId} timed out after {ex.TimeoutSeconds}s");
}
catch (FirecrawlException ex)
{
    // General API error
    Console.WriteLine($"Error {ex.StatusCode}: {ex.Message}");
}
```

## 环境要求

- .NET 8.0 或更高版本

## 开发

```bash
# Restore dependencies
dotnet restore

# Build
dotnet build

# Run tests
dotnet test
```

## 许可证

MIT
