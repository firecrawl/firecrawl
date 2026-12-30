[English](./README.md) | [简体中文](./README.zh-CN.md)

# Firecrawl Java SDK

[Firecrawl](https://firecrawl.dev) 为智能体提供知识基础设施，帮助它们更好地获取和利用信息。通过 Firecrawl，智能体可以在网上搜索信息、阅读任意网页并在页面上执行操作。智能体还可以访问我们的资料库 Alexandria，调用各类数据提供方的服务，直接从公司申报文件、法院记录、研究论文等原始资料中获取答案。只需一个账号和一个 API 密钥，你就能在常用工具中使用这些功能。

Firecrawl Java SDK 支持网页搜索、网页抓取、文件解析、网站爬取、站点映射和网页交互。你还可以用它运行 Agent 和 Monitor 任务，并在 Agent 任务中调用 Firecrawl Alexandria 数据提供方的服务。Alexandria 可在 Firecrawl Cloud 上使用。

## 准备工作

使用 Java SDK 前，请确认已安装以下工具。

### Java 开发工具包（JDK）

- **版本要求** Java 11 或更高版本
- **在 macOS 上安装**
  ```bash
  brew install openjdk
  ```

  然后将 Java 添加到 PATH 环境变量中。
  ```bash
  echo 'export PATH="/opt/homebrew/opt/openjdk/bin:$PATH"' >> ~/.zshrc
  source ~/.zshrc
  ```

- **在 Linux 上安装**
  ```bash
  # Ubuntu/Debian
  sudo apt-get update
  sudo apt-get install openjdk-11-jdk
  
  # Fedora/RHEL
  sudo dnf install java-11-openjdk-devel
  ```

- **验证安装**
  ```bash
  java --version
  ```

### Gradle（用于从源码构建）

- **版本要求** Gradle 8+
- **在 macOS 上安装**
  ```bash
  brew install gradle
  ```

- **在 Linux 上安装**
  ```bash
  # Ubuntu/Debian
  sudo apt-get install gradle
  
  # Or use SDKMAN
  curl -s "https://get.sdkman.io" | bash
  sdk install gradle
  ```

- **验证安装**
  ```bash
  gradle --version
  ```

### 设置 API 密钥

1. 从 [Firecrawl 控制台](https://firecrawl.dev) 获取 API 密钥。
2. 将 API 密钥保存到环境变量中。
   ```bash
   export FIRECRAWL_API_KEY="fc-your-api-key-here"
   ```

3. **也可以**将该环境变量写入 shell 配置文件，使其在新会话中也能生效。
   ```bash
   # For Zsh (macOS/Linux)
   echo 'export FIRECRAWL_API_KEY="fc-your-api-key-here"' >> ~/.zshrc
   source ~/.zshrc
   
   # For Bash
   echo 'export FIRECRAWL_API_KEY="fc-your-api-key-here"' >> ~/.bashrc
   source ~/.bashrc
   ```

## 安装

### Gradle (Kotlin DSL)

```kotlin
implementation("com.firecrawl:firecrawl-java:1.20.0")
```

### Gradle (Groovy)

```groovy
implementation 'com.firecrawl:firecrawl-java:1.20.0'
```

### Maven

```xml
<dependency>
    <groupId>com.firecrawl</groupId>
    <artifactId>firecrawl-java</artifactId>
    <version>1.20.0</version>
</dependency>
```

## 快速上手

```java
import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.models.*;
import java.util.List;

// Create client with explicit API key
FirecrawlClient client = FirecrawlClient.builder()
    .apiKey("fc-your-api-key")
    .build();

// Scrape a page
Document doc = client.scrape("https://example.com",
    ScrapeOptions.builder()
        .formats(List.of("markdown"))
        .build());

System.out.println(doc.getMarkdown());
```

也可以从环境变量读取 API 密钥来创建客户端。

```java
// export FIRECRAWL_API_KEY=fc-your-api-key
FirecrawlClient client = FirecrawlClient.fromEnv();
```

## API 参考

### 抓取网页（Scrape）

抓取单个 URL 对应的网页，并以多种格式获取其内容。

```java
Document doc = client.scrape("https://example.com",
    ScrapeOptions.builder()
        .formats(List.of("markdown", "html"))
        .onlyMainContent(true)
        .waitFor(5000)
        .build());

System.out.println(doc.getMarkdown());
System.out.println(doc.getMetadata().get("title"));
```

### 提取视频

对于支持的视频 URL（包括 YouTube 和 TikTok 的视频链接），可以使用 `video` 格式。返回的 `video` 字段包含一个签名 URL，指向提取出的视频文件。

```java
Document doc = client.scrape("https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    ScrapeOptions.builder()
        .formats(List.of("video"))
        .build());

System.out.println(doc.getVideo());
```

要限制输出视频的最大高度，请用 `VideoFormat.builder().maxResolution(VideoFormat.MaxResolution.P480).build()` 替换 `formats` 中的 `"video"`。如需最佳画质，请勿设置 `maxResolution`。

### 解析上传的文件

使用多部分表单上传本地文件（`html`、`pdf`、`docx` 等）并同步解析。
解析选项不包含浏览器专属功能，例如变更跟踪（change tracking）、截图（screenshot）、品牌信息提取（branding）、音频（audio）、视频（video）、页面操作（actions）、等待时间（waitFor）、地理位置（location）和移动设备模拟（mobile）。

```java
ParseFile file = ParseFile.builder()
    .filename("upload.html")
    .content("<!DOCTYPE html><html><body><h1>Java Parse</h1></body></html>".getBytes())
    .contentType("text/html")
    .build();

Document parsed = client.parse(file,
    ParseOptions.builder()
        .formats(List.of("markdown"))
        .build());

System.out.println(parsed.getMarkdown());
```

调用 `getParseFormats()` 可查看 API 支持上传的文件类型。每一项都列出了格式 `format`、类别 `kind`（`document` 或 `image`）、文件扩展名 `extensions` 和 MIME 类型 `mimeTypes`。`available` 表示该格式在当前部署中是否可用。解析图片需要启用光学字符识别（OCR）功能。

```java
import com.firecrawl.models.ParseFormat;

for (ParseFormat format : client.getParseFormats()) {
    System.out.println(format.getFormat() + " " + format.getKind()
        + " " + format.getExtensions() + " available=" + format.isAvailable());
}
```

#### 提取 JSON 数据

```java
import com.firecrawl.models.JsonFormat;

JsonFormat jsonFmt = JsonFormat.builder()
    .prompt("Extract the product name and price")
    .schema(Map.of(
        "type", "object",
        "properties", Map.of(
            "name", Map.of("type", "string"),
            "price", Map.of("type", "number")
        )
    ))
    .build();

Document doc = client.scrape("https://example.com/product",
    ScrapeOptions.builder()
        .formats(List.of(jsonFmt))
        .build());

System.out.println(doc.getJson());
```

#### 提取商品数据

使用 `product` 格式可以从商品页面提取结构化数据，包括商品标题、品牌和商品变体，以及各变体的价格和库存状态。在返回的文档对象上调用 `getProduct()` 即可获取这些数据。该格式采用确定性方法提取数据，`json` 格式则使用大语言模型（LLM）。

```java
Document doc = client.scrape("https://example.com/product",
    ScrapeOptions.builder()
        .formats(List.of("product"))
        .build());

System.out.println(doc.getProduct());
```

#### 提取菜单数据

使用 `menu` 格式可以从餐厅页面和菜单页面提取结构化数据，包括商家简介和按顺序排列的菜单分类。每个分类都列出了菜品以及每道菜的价格、供应状态和图片。在返回的文档对象上调用 `getMenu()` 即可获取这些数据。

```java
Document doc = client.scrape("https://example.com/menu",
    ScrapeOptions.builder()
        .formats(List.of("menu"))
        .build());

System.out.println(doc.getMenu());
```

#### 与抓取任务绑定的交互式会话

在抓取任务保存的页面上下文中执行浏览器自动化操作。

```java
Document doc = client.scrape("https://example.com");
String scrapeId = String.valueOf(doc.getMetadata().get("scrapeId"));

BrowserExecuteResponse exec = client.interact(
    scrapeId,
    "console.log(await page.title());",
    "node",
    30
);

System.out.println(exec.getStdout());

BrowserDeleteResponse deleted = client.stopInteractiveBrowser(scrapeId);
System.out.println("Deleted: " + deleted.isSuccess());
```

### 爬取网站（Crawl）

爬取整个网站。`crawl()` 方法会自动轮询，直到任务完成。

```java
// Convenience method — polls until done
CrawlJob job = client.crawl("https://example.com",
    CrawlOptions.builder()
        .limit(50)
        .maxDiscoveryDepth(3)
        .scrapeOptions(ScrapeOptions.builder()
            .formats(List.of("markdown"))
            .build())
        .build());

for (Document doc : job.getData()) {
    System.out.println(doc.getMetadata().get("sourceURL"));
}
```

#### 异步爬取（手动轮询）

```java
CrawlResponse start = client.startCrawl("https://example.com",
    CrawlOptions.builder().limit(100).build());

System.out.println("Job started: " + start.getId());

// Poll manually
CrawlJob status;
do {
    try { Thread.sleep(2000); } catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
    status = client.getCrawlStatus(start.getId());
    System.out.println(status.getCompleted() + "/" + status.getTotal());
} while (!status.isDone());
```

### 批量抓取（Batch Scrape）

并行抓取多个 URL 对应的网页。

```java
BatchScrapeJob job = client.batchScrape(
    List.of("https://example.com", "https://example.org"),
    BatchScrapeOptions.builder()
        .options(ScrapeOptions.builder()
            .formats(List.of("markdown"))
            .build())
        .build());

for (Document doc : job.getData()) {
    System.out.println(doc.getMarkdown());
}
```

### 站点映射（Map）

找出网站上的所有 URL。

```java
MapData data = client.map("https://example.com",
    MapOptions.builder()
        .limit(100)
        .search("blog")
        .build());

for (Map<String, Object> link : data.getLinks()) {
    System.out.println(link.get("url") + " - " + link.get("title"));
}
```

### 搜索（Search）

在网上搜索信息，还可以选择抓取搜索结果中的网页。

```java
SearchData results = client.search("firecrawl",
    SearchOptions.builder()
        .limit(10)
        .build());

if (results.getWeb() != null) {
    for (Map<String, Object> result : results.getWeb()) {
        System.out.println(result.get("title") + " — " + result.get("url"));
    }
}
```

### 开发者搜索（Developer Search）

搜索公开仓库、GitHub 议题、已合并的拉取请求、README 文件和代码文档。2026-11-03 之后，研究索引中的 GitHub 搜索功能已移除，现由开发者搜索取代。

```java
import com.firecrawl.models.ResearchModels;

ResearchModels.DeveloperSearchOptions options = new ResearchModels.DeveloperSearchOptions();
options.k = 5;
options.types = List.of("issue", "pull_request");
options.repos = List.of("square/okhttp");

ResearchModels.DeveloperSearchResponse response =
    client.developerSearch("retry an http request with exponential backoff", options);

for (ResearchModels.DeveloperSearchResult result : response.results) {
    System.out.println(result.title + " " + result.url);
}
```

### 智能体（Agent）

运行 AI 智能体，在网上开展调研并提取数据。

```java
AgentStatusResponse result = client.agent(
    AgentOptions.builder()
        .prompt("Find the pricing plans for Firecrawl and compare them")
        .build());

System.out.println(result.getData());
```

传入 `exchange`，即可让智能体调用团队已接入的 Exchange（Alexandria）数据提供方的服务。你可以在 `toolkits` 中填写标识符（slug），将可用的数据提供方限定为最多 5 个。省略该参数时，智能体可以使用团队已接入的所有数据提供方。

```java
AgentStatusResponse result = client.agent(
    AgentOptions.builder()
        .prompt("Find the head of engineering at example.com")
        .exchange(AgentExchangeOptions.builder()
            .enabled(true)
            .toolkits(List.of("provider-slug"))
            .build())
        .build());

if (result.getExchange() != null) {
    System.out.println("Paid provider calls: " + result.getExchange().getPaidCalls());
}
```

### 使用量与指标

```java
ConcurrencyCheck conc = client.getConcurrency();
System.out.println("Concurrency: " + conc.getConcurrency() + "/" + conc.getMaxConcurrency());

CreditUsage credits = client.getCreditUsage();
System.out.println("Remaining credits: " + credits.getRemainingCredits());
```

## 异步支持

所有方法都有对应的异步版本，返回值类型为 `CompletableFuture`。

```java
import java.util.concurrent.CompletableFuture;

CompletableFuture<Document> future = client.scrapeAsync(
    "https://example.com",
    ScrapeOptions.builder().formats(List.of("markdown")).build());

future.thenAccept(doc -> System.out.println(doc.getMarkdown()));
```

## 错误处理

SDK 会抛出非受检异常。

```java
import com.firecrawl.errors.*;

try {
    Document doc = client.scrape("https://example.com");
} catch (AuthenticationException e) {
    // 401 — invalid API key
    System.err.println("Auth failed: " + e.getMessage());
} catch (RateLimitException e) {
    // 429 — too many requests
    System.err.println("Rate limited: " + e.getMessage());
} catch (JobTimeoutException e) {
    // Async job timed out
    System.err.println("Job " + e.getJobId() + " timed out after " + e.getTimeoutSeconds() + "s");
} catch (FirecrawlException e) {
    // All other API errors
    System.err.println("Error " + e.getStatusCode() + ": " + e.getMessage());
}
```

## 配置

```java
FirecrawlClient client = FirecrawlClient.builder()
    .apiKey("fc-your-api-key")            // Required (or set FIRECRAWL_API_KEY env var)
    .apiUrl("https://api.firecrawl.dev")  // Optional (or set FIRECRAWL_API_URL env var)
    .timeoutMs(300_000)                   // HTTP timeout: 5 min default
    .maxRetries(3)                        // Auto-retries for transient failures
    .backoffFactor(0.5)                   // Exponential backoff factor (seconds)
    .asyncExecutor(myExecutor)            // Custom executor for async methods
    .build();
```

## 从源码构建

### 克隆仓库并构建项目

```bash
# Clone the repository (if you haven't already)
git clone https://github.com/firecrawl/firecrawl.git
cd firecrawl/apps/java-sdk

# Build the project
gradle build
```

### 生成 JAR 文件

```bash
gradle jar
# Output: build/libs/firecrawl-java-1.20.0.jar
```

### 安装到本地

```bash
gradle publishToMavenLocal
# Now available as: com.firecrawl:firecrawl-java:1.20.0 in local Maven repository
```

## 运行测试

SDK 包含单元测试和端到端（E2E）集成测试。

### 单元测试（无需 API 密钥）

单元测试用于验证 SDK 的功能，不会实际调用 API。

```bash
gradle test
```

### 端到端（E2E）集成测试（需要 API 密钥）

E2E 测试会实际调用 API，因此需要有效的 API 密钥。为避免这些测试被**跳过**，请设置环境变量 `FIRECRAWL_API_KEY`。

```bash
# Set your API key
export FIRECRAWL_API_KEY="fc-your-api-key-here"

# Run all tests including E2E
gradle test
```

### 运行指定测试

```bash
# Run only scrape tests
gradle test --tests "*testScrape*"

# Run only E2E tests
gradle test --tests "*E2E"

# Run specific test class
gradle test --tests "com.firecrawl.FirecrawlClientTest"
```

### 查看测试结果

测试完成后，可用以下命令查看详细报告。

```bash
open build/reports/tests/test/index.html  # macOS
xdg-open build/reports/tests/test/index.html  # Linux
```

## 开发环境设置

如果你要为 SDK 贡献代码或测试本地改动，请按以下步骤操作。

1. **安装所需工具**（参见上文的“准备工作”）

2. **设置环境变量**
   ```bash
   export FIRECRAWL_API_KEY="fc-your-api-key"
   # Optional: use local API server
   export FIRECRAWL_API_URL="http://localhost:3002"
   ```

3. **构建并测试**
   ```bash
   gradle clean build test
   ```

4. **修改代码并重新测试**
   ```bash
   # Quick compilation check
   gradle compileJava
   
   # Run tests
   gradle test --tests "*testYourFeature*"
   ```
