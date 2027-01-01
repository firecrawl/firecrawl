# Firecrawl PHP SDK

[English](./README.md) | **简体中文**

[Firecrawl](https://firecrawl.dev) 是一套让智能体更聪明的知识基础设施。它将智能体接入互联网和我们的综合资料库 Alexandria。智能体可以在网上搜索信息，阅读任意网页并在页面上执行操作。通过 Alexandria，智能体可以向数据提供方查询公司申报文件、法院记录、学术论文等资料，直接从源头获取答案。只需一个账号和一个 API 密钥，就能在你常用的工具中使用这些功能。

使用 Firecrawl PHP SDK，你可以搜索和抓取网页、解析文件、爬取网站、发现站内 URL、与网页交互，还可以运行 Agent 和 Monitor 任务、管理浏览器会话。SDK 原生支持 Laravel。Firecrawl Cloud 提供 Alexandria 服务。

## 环境要求

- PHP 8.1.0+
- Guzzle 7.9+

## 安装

```bash
composer require firecrawl/firecrawl-sdk
```

## 快速入门

```php
<?php

use Firecrawl\Client\FirecrawlClient;
use Firecrawl\Models\ScrapeOptions;

$client = FirecrawlClient::create(apiKey: 'fc-your-api-key');

// Scrape a single page
$doc = $client->scrape('https://example.com', ScrapeOptions::with(
    formats: ['markdown'],
    onlyMainContent: true,
));

echo $doc->getMarkdown();
```

### 环境变量

如果没有显式传入相应的配置值，SDK 会读取以下环境变量。

| 变量 | 说明 |
|---|---|
| `FIRECRAWL_API_KEY` | API 密钥（未直接传入时必填） |
| `FIRECRAWL_API_URL` | API 基础 URL（默认为 `https://api.firecrawl.dev`） |

```php
// Uses FIRECRAWL_API_KEY from environment
$client = FirecrawlClient::fromEnv();
```

## 使用指南

### 抓取网页（Scrape）

```php
use Firecrawl\Models\ScrapeOptions;
use Firecrawl\Models\JsonFormat;

// Basic scrape
$doc = $client->scrape('https://example.com');
echo $doc->getMarkdown();

// With options
$doc = $client->scrape('https://example.com', ScrapeOptions::with(
    formats: ['markdown', 'html'],
    onlyMainContent: true,
    timeout: 30000,
    waitFor: 5000,
));

// JSON extraction
$doc = $client->scrape('https://example.com/product', ScrapeOptions::with(
    formats: [JsonFormat::with(
        prompt: 'Extract product name and price',
        schema: [
            'type' => 'object',
            'properties' => [
                'name' => ['type' => 'string'],
                'price' => ['type' => 'number'],
            ],
        ],
    )],
));

echo $doc->getJson(); // Structured data
```

### 提取商品信息

在商品页上使用 `product` 格式，可以提取结构化的商品信息，包括标题、品牌、类别，以及各规格的价格、库存状态和图片。该格式采用确定性方法提取数据，对应的 `json` 格式则使用大语言模型（LLM）。在返回的文档对象上调用 `getProduct()` 即可获取结果。

```php
$doc = $client->scrape('https://example.com/product', ScrapeOptions::with(
    formats: ['product'],
));

echo $doc->getProduct(); // Structured product data
```

### 提取菜单

在餐厅或商家的菜单页上使用 `menu` 格式，可以提取结构化的菜单信息，包括商家简介和按原顺序排列的菜单分区。每个分区都逐项列出价格、供应状态、饮食标签和图片。该格式采用确定性方法提取数据，对应的 `json` 格式则使用大语言模型（LLM）。在返回的文档对象上调用 `getMenu()` 即可获取结果。

```php
$doc = $client->scrape('https://example.com/menu', ScrapeOptions::with(
    formats: ['menu'],
));

echo $doc->getMenu(); // Structured menu data
```

### 提取视频

对于受支持的视频 URL（包括 YouTube 和 TikTok 链接），请使用 `video` 格式。返回的 `video` 字段的值是指向所提取视频文件的签名 URL。

```php
$doc = $client->scrape('https://www.youtube.com/watch?v=dQw4w9WgXcQ', ScrapeOptions::with(
    formats: ['video'],
));

echo $doc->getVideo();
```

如需限制分辨率，请用 `VideoFormat` 替代 `'video'`。省略 `maxResolution` 即可获得最佳画质。

```php
use Firecrawl\Models\ScrapeOptions;
use Firecrawl\Models\VideoFormat;

$doc = $client->scrape('https://www.youtube.com/watch?v=dQw4w9WgXcQ', ScrapeOptions::with(
    formats: [VideoFormat::with(maxResolution: '480p')],
));
```

### 解析文件（Parse）

使用多部分表单上传本地文件（`html`、`pdf`、`docx` 等）并同步解析。文件解析不支持浏览器专属功能，例如变更跟踪、screenshot、branding、product、menu、audio 和 video 等格式，以及 actions、waitFor、location 和 mobile 等选项。`proxy` 选项仅接受 `"auto"` 或 `"basic"`。

```php
use Firecrawl\Models\ParseFile;
use Firecrawl\Models\ParseOptions;

// From disk
$file = ParseFile::fromPath('./document.pdf');

// Or from memory
$file = ParseFile::fromBytes(
    filename: 'upload.html',
    content: '<html>hi</html>',
    contentType: 'text/html',
);

$doc = $client->parse($file, ParseOptions::with(
    formats: ['markdown'],
));
echo $doc->getMarkdown();
```

以下示例列出当前部署实例支持解析的文件格式。未启用图像 OCR 时，图像格式的检查结果为 `isAvailable() === false`。

```php
foreach ($client->getParseFormats() as $format) {
    echo $format->getFormat() . ' (' . $format->getKind() . '): '
        . implode(', ', $format->getExtensions())
        . ($format->isAvailable() ? '' : ' [unavailable]') . "\n";
}
```

### 爬取网站（Crawl）

```php
use Firecrawl\Models\CrawlOptions;
use Firecrawl\Models\ScrapeOptions;

// Crawl with auto-polling (blocks until complete)
$job = $client->crawl('https://example.com', CrawlOptions::with(
    limit: 50,
    maxDiscoveryDepth: 3,
    scrapeOptions: ScrapeOptions::with(formats: ['markdown']),
));

foreach ($job->getData() as $doc) {
    echo $doc->getMetadata()['sourceURL'] . "\n";
}

// Async: start crawl and poll manually
$response = $client->startCrawl('https://example.com', CrawlOptions::with(limit: 10));
$jobId = $response->getId();

// Check status later
$job = $client->getCrawlStatus($jobId);
echo "Completed: {$job->getCompleted()}/{$job->getTotal()}\n";

// Cancel
$client->cancelCrawl($jobId);
```

### 批量抓取（Batch Scrape）

```php
use Firecrawl\Models\BatchScrapeOptions;
use Firecrawl\Models\ScrapeOptions;

$job = $client->batchScrape(
    ['https://example.com', 'https://example.org'],
    BatchScrapeOptions::with(
        options: ScrapeOptions::with(formats: ['markdown']),
        idempotencyKey: 'my-batch-123',
    ),
);

foreach ($job->getData() as $doc) {
    echo $doc->getMarkdown() . "\n";
}
```

### 发现站内 URL（Map）

```php
use Firecrawl\Models\MapOptions;

$result = $client->map('https://example.com', MapOptions::with(
    limit: 100,
    search: 'pricing',
));

foreach ($result->getLinks() as $link) {
    echo $link['url'] . "\n";
}
```

### 搜索（Search）

```php
use Firecrawl\Models\SearchOptions;

$result = $client->search('firecrawl web scraping', SearchOptions::with(
    limit: 5,
));

foreach ($result->getWeb() as $item) {
    echo $item['title'] . ': ' . $item['url'] . "\n";
}
```

### 开发者搜索

你可以搜索公开仓库、GitHub 议题、已合并的拉取请求、README 文件和代码文档。研究索引中的 GitHub 搜索功能在 2026-11-03 之后被移除，现已由开发者搜索取代。

```php
use Firecrawl\Models\DeveloperSearchOptions;

$response = $client->developerSearch('retry an http request with exponential backoff', DeveloperSearchOptions::with(
    k: 5,
    types: ['issue', 'pull_request'],
    repos: ['square/okhttp'],
));

foreach ($response->getResults() as $result) {
    echo $result->getTitle() . ': ' . $result->getUrl() . "\n";
}
```

### 智能体（Agent）

```php
use Firecrawl\Models\AgentOptions;

// Auto-polling (blocks until complete)
$result = $client->agent(AgentOptions::with(
    prompt: 'Find the pricing plans and compare them',
    maxCredits: 100,
));

echo $result->getData();
```

传入 `exchange` 即可让智能体调用团队已接入的 Exchange 数据提供方。省略 `toolkits` 时，智能体可以调用团队有权访问的所有数据提供方。

```php
use Firecrawl\Models\AgentExchangeOptions;

$result = $client->agent(AgentOptions::with(
    prompt: 'Find the company behind example.com and its funding history',
    exchange: AgentExchangeOptions::with(
        enabled: true,
        toolkits: ['provider-slug'],
    ),
));
```

### 浏览器会话

```php
// Create a session
$session = $client->browser(ttl: 300);
$sessionId = $session->getId();

// Execute code
$result = $client->browserExecute($sessionId, 'agent-browser open https://example.com');
echo $result->getStdout();

// Execute JavaScript
$result = $client->browserExecute(
    $sessionId,
    'console.log(await page.title());',
    language: 'node',
    timeout: 30,
);

// Cleanup
$client->deleteBrowser($sessionId);

// List sessions
$sessions = $client->listBrowsers(status: 'active');
```

### 在抓取任务的浏览器会话中交互

```php
$doc = $client->scrape('https://example.com');
$scrapeId = $doc->getMetadata()['scrapeId'];

$result = $client->interact($scrapeId, 'await page.click("button");', language: 'node');
echo $result->getStdout();

$client->stopInteractiveBrowser($scrapeId);
```

### 用量与指标

```php
$concurrency = $client->getConcurrency();
echo "Current: {$concurrency->getConcurrency()}/{$concurrency->getMaxConcurrency()}\n";

$credits = $client->getCreditUsage();
echo "Remaining: {$credits->getRemainingCredits()}\n";
```

## 错误处理

```php
use Firecrawl\Exceptions\FirecrawlException;
use Firecrawl\Exceptions\AuthenticationException;
use Firecrawl\Exceptions\RateLimitException;
use Firecrawl\Exceptions\JobTimeoutException;

try {
    $doc = $client->scrape('https://example.com');
} catch (AuthenticationException $e) {
    echo "Invalid API key\n";
} catch (RateLimitException $e) {
    echo "Rate limited, back off\n";
} catch (JobTimeoutException $e) {
    echo "Job {$e->getJobId()} timed out after {$e->getTimeoutSeconds()}s\n";
} catch (FirecrawlException $e) {
    echo "Error ({$e->getStatusCode()}): {$e->getMessage()}\n";
}
```

## 高级配置

```php
use GuzzleHttp\Client as GuzzleClient;

$client = FirecrawlClient::create(
    apiKey: 'fc-your-api-key',
    apiUrl: 'https://custom-api.example.com',
    timeoutSeconds: 120,
    maxRetries: 5,
    backoffFactor: 1.0,
    httpClient: new GuzzleClient([
        'proxy' => 'http://proxy.example.com:8080',
    ]),
);
```

## Laravel 集成

### 初始设置

Laravel 会自动发现服务提供者。运行以下命令发布配置文件。

```bash
php artisan vendor:publish --tag=firecrawl-config
```

将 API 密钥添加到 `.env` 中。

```
FIRECRAWL_API_KEY=fc-your-api-key
```

### 配置

发布后的 `config/firecrawl.php` 配置文件支持以下环境变量。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `FIRECRAWL_API_KEY` | — | API 密钥（必填） |
| `FIRECRAWL_API_URL` | `https://api.firecrawl.dev` | API 基础 URL |
| `FIRECRAWL_TIMEOUT` | `300` | 请求超时时间（秒） |
| `FIRECRAWL_MAX_RETRIES` | `3` | 最大重试次数 |
| `FIRECRAWL_BACKOFF_FACTOR` | `0.5` | 指数退避系数 |

### 使用门面

```php
use Firecrawl\Laravel\Facades\Firecrawl;
use Firecrawl\Models\ScrapeOptions;

$doc = Firecrawl::scrape('https://example.com', ScrapeOptions::with(
    formats: ['markdown'],
));
```

### 使用依赖注入

```php
use Firecrawl\Client\FirecrawlClient;

class MyController
{
    public function __construct(
        private readonly FirecrawlClient $firecrawl,
    ) {}

    public function scrape(string $url)
    {
        return $this->firecrawl->scrape($url);
    }
}
```

### Laravel AI SDK 工具

本 SDK 为 [Laravel AI SDK](https://laravel.com/docs/ai-sdk) 提供了原生工具类。使用 `laravel/ai` 需要 PHP 8.3+ 和 Laravel 12+。

```bash
composer require laravel/ai
```

贡献者请注意，`laravel/ai` 也是本包的开发依赖，因此运行 SDK 自身的测试套件需要 PHP 8.3+。

你可以为任意智能体添加 Firecrawl 功能，无需部署 MCP 服务器或手动发起 HTTP 请求。这些工具会从容器中解析出 `FirecrawlClient` 实例，直接沿用现有的 `config/firecrawl.php` 和 `FIRECRAWL_API_KEY` 配置。

```php
use Firecrawl\Laravel\Tools\FirecrawlScrape;
use Firecrawl\Laravel\Tools\FirecrawlSearch;
use Laravel\Ai\Contracts\Agent;
use Laravel\Ai\Contracts\HasTools;
use Laravel\Ai\Promptable;
use Stringable;

class ResearchAssistant implements Agent, HasTools
{
    use Promptable;

    public function instructions(): Stringable|string
    {
        return 'You are a research assistant. Use the Firecrawl tools to find and read web content.';
    }

    public function tools(): iterable
    {
        return [
            new FirecrawlScrape,
            new FirecrawlSearch,
        ];
    }
}

$response = ResearchAssistant::make()->prompt('What does firecrawl.dev do?');
```

可用工具如下。

| 类 | 工具名称 | 封装的功能 |
|---|---|---|
| `FirecrawlScrape` | `firecrawl_scrape` | 抓取单个 URL 对应的网页并转换为 Markdown |
| `FirecrawlSearch` | `firecrawl_search` | 搜索网页并以 JSON 格式返回结果 |
| `FirecrawlMap` | `firecrawl_map` | 发现站内 URL |
| `FirecrawlCrawl` | `firecrawl_crawl` | 爬取多个网页并转换为 Markdown |

在智能体类中，使用展开运算符即可一次性注册辅助方法返回的所有工具。

```php
use Firecrawl\Laravel\Tools\FirecrawlTools;

public function tools(): iterable
{
    return [...FirecrawlTools::all()];
}
```

如果要临时使用一组凭据，或在容器外使用工具，也可以为任一工具显式传入客户端。

```php
use Firecrawl\Client\FirecrawlClient;

new FirecrawlScrape(FirecrawlClient::create(apiKey: 'fc-other-key'));
```

遇到限流、超时或 URL 无效等问题时，工具会向模型返回易读的错误消息，不会抛出异常。这样，智能体在工具调用失败后仍能继续运行。

`firecrawl_crawl` 最多等待 55 秒。爬取任务结束后，工具会返回一个包含爬取状态和页面的 JSON 对象，模型据此可以判断爬取是否失败或只完成了一部分。如果智能体在队列任务中运行，请降低爬取页数上限，或延长队列工作进程的任务超时时间。等待超时后，模型会收到易读的提示，服务器上的爬取任务仍有可能完成。如需调整等待时长，请继承 `FirecrawlCrawl` 并在子类中覆盖 `$timeoutSeconds` 属性。

## 许可证

MIT
