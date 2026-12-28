# Firecrawl PHP SDK

[Firecrawl](https://firecrawl.dev) 是让你的智能体更聪明的知识基础设施。它将你的智能体连接到网络，以及 Alexandria——我们汇聚其他一切内容的资料库。在网络上，你的智能体可以搜索、读取任意页面并对其采取行动。在 Alexandria 中，它调用数据提供商获取公司备案、法院记录、研究论文等内容，并从源头获得答案。一个账户、一个密钥，即可在你已使用的工具中工作。

这是 PHP SDK。你可以用它搜索、抓取、解析、爬取、映射网络并与之交互，运行 Agent 和 Monitor 任务，并管理浏览器会话，同时提供一流的 Laravel 支持。Alexandria 可在 Firecrawl Cloud 上使用。

## 环境要求

- PHP 8.1.0+
- Guzzle 7.9+

## 安装

```bash
composer require firecrawl/firecrawl-sdk
```

## 快速开始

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

SDK 会读取以下环境变量作为回退值：

| 变量 | 说明 |
|---|---|
| `FIRECRAWL_API_KEY` | API 密钥（未直接传入时必填） |
| `FIRECRAWL_API_URL` | API 基础 URL（默认为 `https://api.firecrawl.dev`） |

```php
// Uses FIRECRAWL_API_KEY from environment
$client = FirecrawlClient::fromEnv();
```

## 用法

### 抓取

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

### 产品提取

在产品页面上使用 `product` 格式进行结构化产品提取
（标题、品牌、类别，以及每个变体的价格、库存状态和图片）。
它是基于 LLM 的 `json` 格式的确定性对应方案，通过
文档的 `getProduct()` 返回。

```php
$doc = $client->scrape('https://example.com/product', ScrapeOptions::with(
    formats: ['product'],
));

echo $doc->getProduct(); // Structured product data
```

### 菜单提取

在餐厅或商家菜单页面上使用 `menu` 格式进行结构化菜单
提取（商家资料加上有序的分区，每个分区包含带有
单项价格、库存状态、饮食标签和图片的菜品）。它是
基于 LLM 的 `json` 格式的确定性对应方案，通过
文档的 `getMenu()` 返回。

```php
$doc = $client->scrape('https://example.com/menu', ScrapeOptions::with(
    formats: ['menu'],
));

echo $doc->getMenu(); // Structured menu data
```

### 视频提取

在受支持的视频 URL（包括 YouTube 和 TikTok）上使用 `video` 格式。返回的 `video` 字段是提取出的视频文件的签名 URL。

```php
$doc = $client->scrape('https://www.youtube.com/watch?v=dQw4w9WgXcQ', ScrapeOptions::with(
    formats: ['video'],
));

echo $doc->getVideo();
```

如需限制分辨率，请使用 `VideoFormat` 代替 `'video'`。省略 `maxResolution` 可获得最佳画质。

```php
use Firecrawl\Models\ScrapeOptions;
use Firecrawl\Models\VideoFormat;

$doc = $client->scrape('https://www.youtube.com/watch?v=dQw4w9WgXcQ', ScrapeOptions::with(
    formats: [VideoFormat::with(maxResolution: '480p')],
));
```

### 解析

通过 multipart 表单数据上传本地文件（`html`、`pdf`、`docx` 等）并
同步解析。解析选项有意排除了仅限浏览器的
功能，例如变更跟踪、截图、品牌、产品、菜单、音频、视频、操作、
waitFor、位置和移动端。`proxy` 选项仅接受 `"auto"` 或 `"basic"`。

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

列出你所调用的部署上解析功能接受的文件格式。
当图片 OCR 被禁用时，图片格式会报告 `isAvailable() === false`。

```php
foreach ($client->getParseFormats() as $format) {
    echo $format->getFormat() . ' (' . $format->getKind() . '): '
        . implode(', ', $format->getExtensions())
        . ($format->isAvailable() ? '' : ' [unavailable]') . "\n";
}
```

### 爬取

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

### 批量抓取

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

### 映射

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

### 搜索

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

搜索公开仓库、GitHub 议题、已合并的拉取请求、README 和代码文档。它取代了研究索引的 GitHub 搜索功能，后者已于 2026-11-03 之后移除。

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

### Agent

```php
use Firecrawl\Models\AgentOptions;

// Auto-polling (blocks until complete)
$result = $client->agent(AgentOptions::with(
    prompt: 'Find the pricing plans and compare them',
    maxCredits: 100,
));

echo $result->getData();
```

如需让智能体使用与你的团队连接的 Exchange 数据提供商，请传入
`exchange`。省略 `toolkits` 可允许团队能使用的所有提供商。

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

### 与抓取绑定的浏览器交互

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

### 设置

服务提供者会被自动发现。发布配置文件：

```bash
php artisan vendor:publish --tag=firecrawl-config
```

将你的 API 密钥添加到 `.env`：

```
FIRECRAWL_API_KEY=fc-your-api-key
```

### 配置

已发布的 `config/firecrawl.php` 支持以下环境变量：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `FIRECRAWL_API_KEY` | — | API 密钥（必填） |
| `FIRECRAWL_API_URL` | `https://api.firecrawl.dev` | API 基础 URL |
| `FIRECRAWL_TIMEOUT` | `300` | 请求超时时间（秒） |
| `FIRECRAWL_MAX_RETRIES` | `3` | 最大重试次数 |
| `FIRECRAWL_BACKOFF_FACTOR` | `0.5` | 指数退避因子 |

### 使用 Facade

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

SDK 为 [Laravel AI SDK](https://laravel.com/docs/ai-sdk) 提供了原生工具类
（`laravel/ai`，需要 PHP 8.3+ 和 Laravel 12+）：

```bash
composer require laravel/ai
```

贡献者注意：`laravel/ai` 也是本包的开发依赖，
因此运行 SDK 自身的测试套件需要 PHP 8.3+。

将 Firecrawl 能力添加到任意智能体，无需 MCP 服务器或手动 HTTP 调用。
这些工具从容器中解析 `FirecrawlClient`，因此你现有的
`config/firecrawl.php` / `FIRECRAWL_API_KEY` 配置可原样复用：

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

可用工具：

| 类 | 工具名称 | 封装 |
|---|---|---|
| `FirecrawlScrape` | `firecrawl_scrape` | 将一个 URL 抓取为 markdown |
| `FirecrawlSearch` | `firecrawl_search` | 返回 JSON 结果的网络搜索 |
| `FirecrawlMap` | `firecrawl_map` | 发现站点的 URL |
| `FirecrawlCrawl` | `firecrawl_crawl` | 将多个页面爬取为 markdown |

使用展开辅助方法一次性注册所有工具：

```php
use Firecrawl\Laravel\Tools\FirecrawlTools;

public function tools(): iterable
{
    return [...FirecrawlTools::all()];
}
```

每个工具也接受显式传入的客户端，适用于一次性凭据或在
容器之外使用：

```php
use Firecrawl\Client\FirecrawlClient;

new FirecrawlScrape(FirecrawlClient::create(apiKey: 'fc-other-key'));
```

工具失败（速率限制、超时、无效 URL）会以可读的错误字符串
返回给模型，而不是抛出异常，因此智能体运行可以优雅降级。

`firecrawl_crawl` 最多等待 55 秒让爬取完成，并返回
一个包含爬取状态和页面的 JSON 对象，因此失败或部分完成的爬取
对模型是可见的。如果你的智能体在队列任务中运行，请保持较小的
爬取上限或提高工作进程的任务超时时间；超时时模型会
收到一条可读消息，而爬取可能仍会在服务器上完成。
扩展 `FirecrawlCrawl` 并覆盖 `$timeoutSeconds` 可更改其等待时长。

## 许可证

MIT
