# Firecrawl Java SDK

[Firecrawl](https://firecrawl.dev) 是让你的智能体更聪明的知识基础设施。它将你的智能体连接到网络，以及 Alexandria——我们汇集其他一切内容的资料库。在网络上，你的智能体可以搜索、阅读任意页面并在页面上执行操作。在 Alexandria 中，它会调用数据提供方，获取公司申报文件、法院记录、研究论文等内容，并从源头拿到答案。一个账户、一把密钥，即可在你已经使用的工具中工作。

这是 Java SDK。你可以用它搜索、抓取、解析、爬取、映射网站并与之交互，运行 Agent 和 Monitor 任务，并通过 Agent 运行使用 Firecrawl Alexandria 数据提供方。Alexandria 在 Firecrawl Cloud 上提供。

## 前置条件

在使用 Java SDK 之前，请确保已安装以下软件：

### Java 开发工具包（JDK）

- **要求：** Java 11 或更高版本
- **安装（macOS）：**
  ```bash
  brew install openjdk
  ```
  
  然后将 Java 添加到 PATH：
  ```bash
  echo 'export PATH="/opt/homebrew/opt/openjdk/bin:$PATH"' >> ~/.zshrc
  source ~/.zshrc
  ```

- **安装（Linux）：**
  ```bash
  # Ubuntu/Debian
  sudo apt-get update
  sudo apt-get install openjdk-11-jdk
  
  # Fedora/RHEL
  sudo dnf install java-11-openjdk-devel
  ```

- **验证安装：**
  ```bash
  java --version
  ```

### Gradle（用于从源码构建）

- **要求：** Gradle 8+ 
- **安装（macOS）：**
  ```bash
  brew install gradle
  ```

- **安装（Linux）：**
  ```bash
  # Ubuntu/Debian
  sudo apt-get install gradle
  
  # Or use SDKMAN
  curl -s "https://get.sdkman.io" | bash
  sdk install gradle
  ```

- **验证安装：**
  ```bash
  gradle --version
  ```

### API 密钥设置

1. 从 [Firecrawl 控制台](https://firecrawl.dev) 获取你的 API 密钥
2. 将其设置为环境变量：
   ```bash
   export FIRECRAWL_API_KEY="fc-your-api-key-here"
   ```

3. **或者**将其添加到 shell 配置文件中以便持久保存：
   ```bash
   # For Zsh (macOS/Linux)
   echo 'export FIRECRAWL_API_KEY="fc-your-api-key-here"' >> ~/.zshrc
   source ~/.zshrc
   
   # For Bash
   echo 'export FIRECRAWL_API_KEY="fc-your-api-key-here"' >> ~/.bashrc
   source ~/.bashrc
   ```

## 安装

### Gradle（Kotlin DSL）

```kotlin
implementation("com.firecrawl:firecrawl-java:1.20.0")
```

### Gradle（Groovy）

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

## 快速开始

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

或者从环境变量创建客户端：

```java
// export FIRECRAWL_API_KEY=fc-your-api-key
FirecrawlClient client = FirecrawlClient.fromEnv();
```

## API 参考

### 抓取（Scrape）

抓取单个 URL，并以各种格式获取内容。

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

### 视频提取

在受支持的视频 URL（包括 YouTube 和 TikTok）上使用 `video` 格式。返回的 `video` 字段是提取出的视频文件的签名 URL。

```java
Document doc = client.scrape("https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    ScrapeOptions.builder()
        .formats(List.of("video"))
        .build());

System.out.println(doc.getVideo());
```

如需限制视频版本高度，在 `formats` 中传入 `VideoFormat.builder().maxResolution(VideoFormat.MaxResolution.P480).build()`，而不是 `"video"`。不设置 `maxResolution` 即为最佳质量。

### 解析上传的文件

通过 multipart 表单数据上传本地文件（`html`、`pdf`、`docx` 等）并同步解析。
解析选项有意排除了仅限浏览器使用的功能，如变更跟踪、截图、品牌提取、音频、视频、actions、waitFor、location 和 mobile。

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

如需查看 API 接受哪些上传类型，调用 `getParseFormats()`。每个条目包含 `format`、`kind`（`document` 或 `image`）、其 `extensions` 和 `mimeTypes`，以及在当前部署上是否 `available`（图片格式需要启用图片 OCR）。

```java
import com.firecrawl.models.ParseFormat;

for (ParseFormat format : client.getParseFormats()) {
    System.out.println(format.getFormat() + " " + format.getKind()
        + " " + format.getExtensions() + " available=" + format.isAvailable());
}
```

#### JSON 提取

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

#### 产品提取

使用 `product` 格式从产品页面获取结构化的产品数据（标题、品牌和变体，每个变体有各自的价格和库存状态），可通过文档的 `getProduct()` 获取。它是 LLM 驱动的 `json` 格式的确定性对应方案。

```java
Document doc = client.scrape("https://example.com/product",
    ScrapeOptions.builder()
        .formats(List.of("product"))
        .build());

System.out.println(doc.getProduct());
```

#### 菜单提取

使用 `menu` 格式从餐厅和菜单页面获取结构化的菜单数据（商家资料加有序的分类，每个分类包含各自价格、供应状态和图片的菜品），可通过文档的 `getMenu()` 获取。

```java
Document doc = client.scrape("https://example.com/menu",
    ScrapeOptions.builder()
        .formats(List.of("menu"))
        .build());

System.out.println(doc.getMenu());
```

#### 绑定抓取的交互会话

针对抓取任务捕获的页面上下文运行浏览器自动化：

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

### 爬取（Crawl）

爬取整个网站。`crawl()` 方法会轮询直至完成。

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

### 批量抓取

并行抓取多个 URL。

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

### 映射（Map）

发现网站上的所有 URL。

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

搜索网络，并可选择抓取搜索结果。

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

### 开发者搜索

搜索公开仓库、GitHub issue、已合并的 pull request、README 和代码文档。它取代了研究索引中的 GitHub 搜索，后者已于 2026-11-03 后移除。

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

### Agent

运行 AI 驱动的智能体，从网络上研究并提取数据。

```java
AgentStatusResponse result = client.agent(
    AgentOptions.builder()
        .prompt("Find the pricing plans for Firecrawl and compare them")
        .build());

System.out.println(result.getData());
```

如需让智能体使用连接到你团队的 Exchange（Alexandria）数据提供方，传入 `exchange`。`toolkits` 通过 slug 固定最多 5 个提供方；省略则允许全部提供方。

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

### 用量与指标

```java
ConcurrencyCheck conc = client.getConcurrency();
System.out.println("Concurrency: " + conc.getConcurrency() + "/" + conc.getMaxConcurrency());

CreditUsage credits = client.getCreditUsage();
System.out.println("Remaining credits: " + credits.getRemainingCredits());
```

## 异步支持

所有方法都有返回 `CompletableFuture` 的异步变体：

```java
import java.util.concurrent.CompletableFuture;

CompletableFuture<Document> future = client.scrapeAsync(
    "https://example.com",
    ScrapeOptions.builder().formats(List.of("markdown")).build());

future.thenAccept(doc -> System.out.println(doc.getMarkdown()));
```

## 错误处理

SDK 抛出非受检异常：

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

### 克隆并构建

```bash
# Clone the repository (if you haven't already)
git clone https://github.com/firecrawl/firecrawl.git
cd firecrawl/apps/java-sdk

# Build the project
gradle build
```

### 生成 JAR

```bash
gradle jar
# Output: build/libs/firecrawl-java-1.20.0.jar
```

### 本地安装

```bash
gradle publishToMavenLocal
# Now available as: com.firecrawl:firecrawl-java:1.20.0 in local Maven repository
```

## 运行测试

SDK 包含单元测试和 E2E 集成测试。

### 单元测试（无需 API 密钥）

单元测试在不发出实际 API 调用的情况下验证 SDK 功能：

```bash
gradle test
```

### E2E 集成测试（需要 API 密钥）

E2E 测试会发出真实的 API 调用，需要有效的 API 密钥。如果未设置 `FIRECRAWL_API_KEY`，这些测试将被**跳过**：

```bash
# Set your API key
export FIRECRAWL_API_KEY="fc-your-api-key-here"

# Run all tests including E2E
gradle test
```

### 运行特定测试

```bash
# Run only scrape tests
gradle test --tests "*testScrape*"

# Run only E2E tests
gradle test --tests "*E2E"

# Run specific test class
gradle test --tests "com.firecrawl.FirecrawlClientTest"
```

### 查看测试结果

运行测试后，查看详细报告：

```bash
open build/reports/tests/test/index.html  # macOS
xdg-open build/reports/tests/test/index.html  # Linux
```

## 开发环境设置

如果你正在为 SDK 做贡献或测试本地更改：

1. **安装前置条件**（见上方前置条件部分）

2. **设置环境变量：**
   ```bash
   export FIRECRAWL_API_KEY="fc-your-api-key"
   # Optional: use local API server
   export FIRECRAWL_API_URL="http://localhost:3002"
   ```

3. **构建并测试：**
   ```bash
   gradle clean build test
   ```

4. **修改并重新测试：**
   ```bash
   # Quick compilation check
   gradle compileJava
   
   # Run tests
   gradle test --tests "*testYourFeature*"
   ```
