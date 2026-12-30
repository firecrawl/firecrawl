# Firecrawl .NET SDK

[English](./README.md) | **简体中文**

[Firecrawl](https://firecrawl.dev) 是一套让智能体更聪明的知识基础设施。它将智能体接入互联网和我们的综合资料库 Alexandria。智能体可以在网上搜索信息，阅读任意网页并在页面上执行操作。通过 Alexandria，智能体可以向数据提供方查询公司申报文件、法院记录、学术论文等资料，直接从源头获取答案。只需一个账号和一个 API 密钥，就能在你常用的工具中使用这些功能。

使用 Firecrawl .NET SDK，你可以搜索和抓取网页、解析文件、爬取网站、发现站内 URL，还可以运行 Monitor 任务。Firecrawl Cloud 提供 Alexandria 服务。

## 安装

```bash
dotnet add package firecrawl-sdk
```

## 快速入门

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

SDK 按以下优先顺序读取 API 密钥。

1. 调用构造函数时传入，例如 `new FirecrawlClient("fc-your-api-key")`
2. 设置环境变量 `FIRECRAWL_API_KEY`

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

## 使用指南

### 抓取网页（Scrape）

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

### 提取视频

对于受支持的视频 URL（包括 YouTube 和 TikTok 链接），请使用 `video` 格式。返回的 `Video` 属性的值是指向所提取视频文件的签名 URL。

```csharp
var doc = await client.ScrapeAsync("https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    new ScrapeOptions { Formats = new List<object> { "video" } });

Console.WriteLine(doc.Video);
```

如需限制输出视频的画面高度，请把 `new VideoFormat { MaxResolution = VideoFormat.Resolution480p }` 传入 `Formats`，替代 `"video"`。让 `MaxResolution` 保持为 null 即可获得最佳画质。

### 提取商品信息

在商品页上使用 `product` 格式，即可从文档的 `Product` 属性获取结构化的商品信息，包括标题、品牌、商品规格，以及每种规格的价格和库存状态。该格式采用确定性方法提取数据，对应的 `json` 格式则使用大语言模型（LLM）。

```csharp
var doc = await client.ScrapeAsync("https://example.com/product/123",
    new ScrapeOptions { Formats = new List<object> { "product" } });

Console.WriteLine(doc.Product);
```

### 提取菜单

在餐厅或商家的页面上使用 `menu` 格式，即可从文档的 `Menu` 属性获取结构化的菜单信息，包括商家简介和按原顺序排列的菜单分区。每个分区都逐项列出价格、供应状态和图片。该格式采用确定性方法提取数据，对应的 `json` 格式则使用大语言模型（LLM）。

```csharp
var doc = await client.ScrapeAsync("https://example.com/restaurant/123",
    new ScrapeOptions { Formats = new List<object> { "menu" } });

Console.WriteLine(doc.Menu);
```

### 浏览器交互（Interact）

在抓取任务的浏览器会话中运行代码或输入自然语言提示词，操作完成后请停止会话。任务 ID 保存在返回文档的 `metadata.scrapeId` 中。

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

`InteractAsync` 会返回 `Stdout`、`Stderr`、`Result`、`ExitCode`、`Killed`、`Truncated` 和 `Output`（使用提示词时的智能体输出），以及该会话的 `CdpUrl`、`LiveViewUrl` 和 `InteractiveLiveViewUrl`。`timeout` 以秒为单位，取值范围为 1 到 300，默认值为 30。

### 爬取网站（Crawl）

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

### 批量抓取（Batch Scrape）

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

### 智能体（Agent）

在提示词中描述你的需求，智能体会搜索、浏览网页并提取所需信息。传入 JSON Schema 即可获得结构化输出。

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

### 解析文件（Parse）

通过 `/v2/parse` 端点上传并解析本地文件（HTML、PDF、DOCX 等）。文件解析不支持 `actions`、`waitFor`、`location`、`mobile` 等浏览器渲染选项，也不支持 `screenshot`、`branding`、`changeTracking`、`audio` 和 `video` 格式。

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

#### 支持解析的文件格式

`GetParseFormatsAsync` 会列出 `/v2/parse` 接受的文件格式及其扩展名、MIME 类型，并指明每种格式在当前部署实例上是否可用（未启用图像 OCR 时，图像格式不可用）。

```csharp
var formats = await client.GetParseFormatsAsync();

foreach (var f in formats.Where(f => f.Available))
{
    Console.WriteLine($"{f.Format} ({f.Kind}): {string.Join(", ", f.Extensions)}");
}
```

### 发现站内 URL（Map）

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

### 搜索（Search）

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

你可以搜索公开仓库、GitHub 议题、已合并的拉取请求、README 文件和代码文档。研究索引中的 GitHub 搜索功能在 2026-11-03 之后被移除，现已由开发者搜索取代。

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
