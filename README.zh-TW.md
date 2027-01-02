<h3 align="center">
  <a name="readme-top"></a>
  <img
    src="https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/firecrawl_logo.png"
    height="200"
  >
</h3>

<div align="center">
  <a href="https://github.com/firecrawl/firecrawl/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/firecrawl/firecrawl" alt="許可證">
  </a>
  <a href="https://pepy.tech/project/firecrawl-py">
    <img src="https://static.pepy.tech/badge/firecrawl-py" alt="下載量">
  </a>
  <a href="https://GitHub.com/firecrawl/firecrawl/graphs/contributors">
    <img src="https://img.shields.io/github/contributors/firecrawl/firecrawl.svg" alt="GitHub 貢獻者">
  </a>
  <a href="https://firecrawl.dev">
    <img src="https://img.shields.io/badge/訪問-firecrawl.dev-orange" alt="訪問 firecrawl.dev">
  </a>
</div>

<div>
  <p align="center">
    <a href="https://twitter.com/firecrawl">
      <img src="https://img.shields.io/badge/Follow%20on%20X-000000?style=for-the-badge&logo=x&logoColor=white" alt="在 X 上關注" />
    </a>
    <a href="https://www.linkedin.com/company/104100957">
      <img src="https://img.shields.io/badge/Follow%20on%20LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white" alt="在 LinkedIn 上關注" />
    </a>
    <a href="https://discord.gg/firecrawl">
      <img src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="加入我們的 Discord" />
    </a>
  </p>
</div>

---

# **🔥 Firecrawl**

**讓代理更聰明的知識基礎設施。**

Firecrawl 將你的代理連線到網路，以及 [Alexandria](#alexandria)——我們其餘一切的圖書館。在網路上，你的代理可以搜尋、閱讀任何頁面並對其採取行動。在 Alexandria 中，它呼叫資料提供商獲取公司備案、法院記錄、研究論文等，並從源頭得到答案。它是一把鑰匙，工作在你的代理已經使用的工具中。

你可以透過三種方式使用 Firecrawl。本倉庫包含 Firecrawl Local 和自託管伺服器的程式碼，以及適用於三者的 SDK。

- **[Firecrawl Local](#firecrawl-local).** 你自己機器上的一個二進位制檔案。乾淨的 Markdown、給你的代理的 MCP 伺服器，以及 localhost 上的 Firecrawl API。
- **[Firecrawl Cloud](#firecrawl-cloud).** Local 所做的一切，規模化，無需執行任何東西。Cloud 增加搜尋和 [Alexandria](https://alexandria.firecrawl.dev)。
- **[自託管](#self-hosting).** 在你自己的基礎設施上從 `apps/api` 部署完整的 Firecrawl 伺服器。

現在試試，無需註冊或 API 金鑰：

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_喂。嘿，你，加入我們的追星者 :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub 星星">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud 以規模執行 Firecrawl Local 所做的一切，沒有你自己的瀏覽器或機器要照顧。它還增加搜尋、[Alexandria](#alexandria)、Interact 和 Agent，全部透過單一 API。

- **在真實網路上工作。** 處理重 JavaScript 頁面和動態應用。
- **快。** 為實時 AI 代理構建。
- **來自源頭。** 用 [Alexandria](#alexandria)，你的代理呼叫資料提供商獲取公司備案、法院記錄、研究論文等。
- **乾淨 Markdown 或結構化資料。** 加上截圖等，讓你的 AI 代理花更少的 token。

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) 無需 API 金鑰或註冊即可跨 MCP、CLI 和 API 工作，每 IP 每天限額。免費賬戶每月增加 1,000 信用。要 API 金鑰，在 [firecrawl.dev](https://firecrawl.dev) 註冊並在[操場](https://firecrawl.dev/playground)試用。

### 搜尋

搜尋網路並從結果獲得完整內容。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

search_result = app.search("firecrawl", limit=5)
```

<details>
<summary><b>Node.js / cURL / CLI</b></summary>

**Node.js**
```javascript
import { Firecrawl } from 'firecrawl';

const app = new Firecrawl({apiKey: "fc-YOUR_API_KEY"});

app.search("firecrawl", { limit: 5 })
```

**cURL**
```bash
curl -X POST 'https://api.firecrawl.dev/v2/search' \
-H 'Authorization: Bearer ***' \
-H 'Content-Type: application/json' \
-d '{
  "query": "firecrawl",
  "limit": 5
}'
```

**CLI**
```bash
firecrawl search "firecrawl" --limit 5
```
</details>

```json
[
  {
    "url": "https://firecrawl.dev",
    "title": "Firecrawl",
    "markdown": "Turn websites into..."
  },
  {
    "url": "https://docs.firecrawl.dev",
    "title": "Firecrawl Docs",
    "markdown": "# Getting Started..."
  }
]
```

### Scrape

從任何頁面獲得乾淨 Markdown、結構化 JSON、截圖等。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.scrape('firecrawl.dev')
```

<details>
<summary><b>Node.js / cURL / CLI</b></summary>

**Node.js**
```javascript
import { Firecrawl } from 'firecrawl';

const app = new Firecrawl({ apiKey: "fc-YOUR_API_KEY" });

app.scrape('firecrawl.dev')
```

**cURL**
```bash
curl -X POST 'https://api.firecrawl.dev/v2/scrape' \
-H 'Authorization: Bearer ***' \
-H 'Content-Type: application/json' \
-d '{
  "url": "firecrawl.dev"
}'
```

**CLI**
```bash
firecrawl scrape https://firecrawl.dev
firecrawl https://firecrawl.dev --only-main-content
```
</details>

```
# Firecrawl

Firecrawl helps AI agents search, scrape, and interact with the web.

## Features
- Search: Find information across the web
- Scrape: Clean data from any page
- Interact: Click, navigate, and operate pages
- Agent: Autonomous data gathering
```

### Interact

抓取頁面，然後用 AI 提示或程式碼與之互動。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.scrape("https://amazon.com")
scrape_id = result.metadata.scrape_id

app.interact(scrape_id, prompt="Search for 'mechanical keyboard'")
app.interact(scrape_id, prompt="Click the first result")
```

<details>
<summary><b>Node.js / cURL / CLI</b></summary>

**Node.js**
```javascript
import { Firecrawl } from 'firecrawl';

const app = new Firecrawl({apiKey: "fc-YOUR_API_KEY"});

const result = await app.scrape("https://amazon.com");

await app.interact(result.metadata.scrapeId, {
  prompt: "Search for 'mechanical keyboard'"
});
await app.interact(result.metadata.scrapeId, {
  prompt: "Click the first result"
});
```

**cURL**
```bash
# 1. Scrape the page
curl -X POST 'https://api.firecrawl.dev/v2/scrape' \
-H 'Authorization: Bearer ***' \
-H 'Content-Type: application/json' \
-d '{"url": "https://amazon.com"}'

# 2. Interact with the page (use scrapeId from step 1)
curl -X POST 'https://api.firecrawl.dev/v2/scrape/SCRAPE_ID/interact' \
-H 'Authorization: Bearer ***' \
-H 'Content-Type: application/json' \
-d '{"prompt": "Search for mechanical keyboard"}'
```

**CLI**
```bash
firecrawl scrape https://amazon.com
firecrawl interact exec --prompt "Search for 'mechanical keyboard'"
firecrawl interact exec --prompt "Click the first result"
```
</details>

```json
{
  "success": true,
  "output": "Keyboard available at $100",
  "liveViewUrl": "https://liveview.firecrawl.dev/..."
}
```

### Agent

描述你需要什麼，我們的 AI 代理搜尋、導航並檢索它，無需 URL。

```bash
curl -X POST 'https://api.firecrawl.dev/v2/agent' \
  -H 'Authorization: Bearer ***' \
  -H 'Content-Type: application/json' \
  -d '{
    "prompt": "Find the pricing plans for Notion"
  }'
```

```json
{
  "success": true,
  "data": {
    "result": "Notion offers the following pricing plans:\n\n1. Free - $0/month...\n2. Plus - $10/seat/month...\n3. Business - $18/seat/month...",
    "sources": ["https://www.notion.so/pricing"]
  }
}
```

傳入 schema 以獲取結構化資料。

```python
from firecrawl import Firecrawl
from pydantic import BaseModel, Field
from typing import List, Optional

app = Firecrawl(api_key="fc-YOUR_API_KEY")

class Founder(BaseModel):
    name: str = Field(description="Full name of the founder")
    role: Optional[str] = Field(None, description="Role or position")

class FoundersSchema(BaseModel):
    founders: List[Founder] = Field(description="List of founders")

result = app.agent(
    prompt="Find the founders of Firecrawl",
    schema=FoundersSchema
)

print(result.data)
```

[Agent 文件](https://docs.firecrawl.dev/features/agent)涵蓋起始 URL、努力級別和 `spark-2` 模型。

### Crawl

爬取整個網站並獲得所有頁面的內容。

```bash
curl -X POST 'https://api.firecrawl.dev/v2/crawl' \
  -H 'Authorization: Bearer ***' \
  -H 'Content-Type: application/json' \
  -d '{
    "url": "https://docs.firecrawl.dev",
    "limit": 100,
    "scrapeOptions": {
      "formats": ["markdown"]
    }
  }'
```

它返回作業 ID，[SDK](#sdks) 為你輪詢直到爬取完成。

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

即時發現網站上的所有 URL。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Returns URLs ordered by relevance to "pricing"
```

### Batch Scrape

一次抓取多個 URL。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

job = app.batch_scrape([
    "https://firecrawl.dev",
    "https://docs.firecrawl.dev",
    "https://firecrawl.dev/pricing"
], formats=["markdown"])

for doc in job.data:
    print(doc.metadata.source_url)
```

### Alexandria

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) 是你的代理可以呼叫的資料提供商圖書館。可在 Firecrawl Cloud 獲得。最好的答案通常住在源頭，比如公司的備案、法院的意見、研究論文或航班的實時狀態。所以你的代理去源頭而不是關於它的一頁，每個答案顯示它來自哪裡。資料提供商在代理使用其資料時獲得報酬。它全部執行在你已有的 Firecrawl 賬戶、金鑰和信用上。已經在使用 Firecrawl 外掛或 MCP？你已經有 Alexandria 了。

你的代理發現一個資料工具，檢查其輸入和價格，然後執行它。發現是免費的，執行工具使用其上列出的信用。從 [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev) 安裝到你的 AI 代理，或看 [Alexandria 文件](https://docs.firecrawl.dev/features/alexandria)瞭解 CLI、MCP、SDK 和 API 用法。Firecrawl Local 在你用 `firecrawl-local login` 登入後可以使用它。

### 連線你的 AI 代理

Firecrawl CLI 用一條命令給你的 AI 代理每個 Cloud 工具。它works with [Claude Code](https://claude.ai/code)、[Antigravity](https://antigravity.google)、[OpenCode](https://opencode.ai) 等，所以安裝後重啟你的代理。

```bash
npx -y firecrawl-cli@latest init --all --browser
```

任何 MCP 客戶端都可用此配置連線。

```json
{
  "mcpServers": {
    "firecrawl-mcp": {
      "command": "npx",
      "args": ["-y", "firecrawl-mcp"],
      "env": {
        "FIRECRAWL_API_KEY": "fc-YOUR_API_KEY"
      }
    }
  }
}
```

AI 代理可以透過獲取 onboarding skill 為其使用者註冊並獲得 API 金鑰。

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

看 [Skill 和 CLI 文件](https://docs.firecrawl.dev/sdks/cli)瞭解每個命令，和 [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server)瞭解 MCP。

### SDK

SDK 涵蓋每個 Firecrawl 功能併為你輪詢非同步作業。它們works with Firecrawl Cloud，以及當你把 API URL 設為 `http://localhost:3002` 時的 Firecrawl Local。

#### Python

```bash
pip install firecrawl
```

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

# Scrape a single URL
doc = app.scrape("https://firecrawl.dev", formats=["markdown"])
print(doc.markdown)

# Use the Agent for autonomous data gathering
result = app.agent(prompt="Find the founders of Stripe")
print(result.data)

# Crawl a website (automatically waits for completion)
docs = app.crawl("https://docs.firecrawl.dev", limit=50)
for doc in docs.data:
    print(doc.metadata.source_url, doc.markdown[:100])

# Search the web
results = app.search("best AI data tools 2024", limit=10)
print(results)
```

#### Node.js

```bash
npm install firecrawl
```

```javascript
import { Firecrawl } from 'firecrawl';

const app = new Firecrawl({ apiKey: 'fc-YOUR_API_KEY' });

// Scrape a single URL
const doc = await app.scrape('https://firecrawl.dev', { formats: ['markdown'] });
console.log(doc.markdown);

// Use the Agent for autonomous data gathering
const result = await app.agent({ prompt: 'Find the founders of Stripe' });
console.log(result.data);

// Crawl a website (automatically waits for completion)
const docs = await app.crawl('https://docs.firecrawl.dev', { limit: 50 });
docs.data.forEach(doc => {
    console.log(doc.metadata.sourceURL, doc.markdown.substring(0, 100));
});

// Search the web
const results = await app.search('best AI data tools 2024', { limit: 10 });
results.data.web.forEach(result => {
    console.log(`${result.title}: ${result.url}`);
});
```

#### 更多語言

| 語言 | 安裝 | 指南 |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | `com.firecrawl:firecrawl-java` 來自 Maven Central | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `{:firecrawl, "~> 1.0"}` 在 `mix.exs` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### 整合

**AI 代理和工具**
- [Firecrawl Skills 目錄](https://github.com/firecrawl/skills)，用 `npx skills add firecrawl/skills` 安裝
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

用於將 Firecrawl 整合到產品程式碼的構建 skill  lives 在本倉庫 [`skills/`](./skills) 下，CI 將它們映象到目錄。要貢獻 skill，把 CLI skill（包括研究和開發者索引 skill）發到 [`firecrawl/cli`](https://github.com/firecrawl/cli)，構建和 SDK skill 發到本倉庫的 `skills/` 資料夾，工作流 skill 發到 [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows)。[`firecrawl/skills`](https://github.com/firecrawl/skills) 的目錄是隻讀的，所以永遠不要直接對它開 PR。

**平臺**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[檢視所有整合 →](https://www.firecrawl.dev/integrations)

**缺少你 favorite 的工具？** [開啟一個 issue](https://github.com/firecrawl/firecrawl/issues) 告訴我們！

### 資源

- [文件](https://docs.firecrawl.dev)
- [API 參考](https://docs.firecrawl.dev/api-reference/introduction)
- [操場](https://firecrawl.dev/playground)
- [變更日誌](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) 從你自己的機器抓取、爬取和對映，沒有資料庫、佇列或容器，並在你的 AI 代理需要搜尋或 Alexandria 時到達 Firecrawl Cloud。它從 crates.io 安裝。你需要 Rust 和 C 編譯器，這在 macOS 上意味著 `xcode-select --install`，在 Debian 或 Ubuntu 上意味著 `build-essential`。

```bash
cargo install firecrawl-local
```

如果你沒有 Rust，[Firecrawl Cloud](#firecrawl-cloud) 執行同樣的抓取，沒有東西要構建，沒有註冊。

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

抓取頁面並列印其 markdown。

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

爬取站點並每頁儲存一個 markdown 檔案。

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

列出站點上每個 URL。

```bash
firecrawl-local map https://firecrawl.dev
```

需要 JavaScript 的頁面在你機器上已有的 Chrome 或 Chromium 中渲染，PDF 和 Office 文件也在本地解析。沒有瀏覽器，靜態頁面仍工作，需要瀏覽器的頁面帶著警告回來。

### 把它新增到你的 AI 代理

`init` 在你機器上找到 Claude Code、Claude Desktop、Cursor、Windsurf、Gemini CLI 和 Codex 並把 Firecrawl Local 作為 MCP 伺服器新增到每個。它先備份每個配置檔案，MCP 伺服器本身需要 Node.js 22 或更新。

```bash
firecrawl-local init
```

之後重啟你的 AI 工具。它的抓取、爬取、對映和批次抓取工具在你機器上執行，其他 Firecrawl 工具去 Firecrawl Cloud。

### 在 localhost 執行 Firecrawl API

`serve` 在埠 3002 回答 Firecrawl v2 API，所以為 Firecrawl 編寫的程式碼對它不變執行，本地路由不需要 API 金鑰。

```bash
firecrawl-local serve
```

透過設定 API URL 把任何 Firecrawl SDK 指向它。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

[Firecrawl Local README](apps/local) 涵蓋每個命令和選項、`serve` 的安全預設值和 Docker 中執行它。當你需要結構化 JSON、Interact、Agent 或超過一臺機器的規模時轉到 [Firecrawl Cloud](#firecrawl-cloud)。

---

## 什麼在哪裡執行

| 功能 | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown、HTML、原始 HTML 和連結 | 增加結構化 JSON、摘要、截圖和瀏覽器動作 |
| [Crawl](#crawl)、[Map](#map) 和 [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDF 和 Office 文件 | ✅ | ✅，加上上傳檔案的 [Parse](https://docs.firecrawl.dev/features/parse) |
| [搜尋](#search) | 透過 Firecrawl Cloud，無需賬戶 | ✅ |
| [Alexandria](#alexandria) | 透過 Firecrawl Cloud 在 `firecrawl-local login` 之後 | ✅ |
| [Interact](#interact)、[Agent](#agent) 和 [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

抓取、爬取和對映在你機器上執行。預設一個單頁抓取在那裡不載入時由 Firecrawl Cloud  instead 獲取並在結果中標記 `"source": "firecrawl-cloud"`。這些 Cloud 呼叫無需賬戶以有限速率工作，`firecrawl-local login` 把它們放在你的 Firecrawl 賬戶上。設定 `FIRECRAWL_CLOUD=off` 把所有東西留在你機器上。

---

## 自託管

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) 是自己執行 Firecrawl 的最簡單方式。如果你真的想要帶自己佇列、工人和資料庫的完整 Firecrawl 伺服器，所有這些仍 lives 在本倉庫，你可以在你自己的基礎設施上執行它。如果你寧願不自己執行任何東西，[Firecrawl Cloud](#firecrawl-cloud) 給你每個功能無需設定。

伺服器與 Docker Compose 一起執行，旁邊是 Redis、PostgreSQL 和瀏覽器服務，[自託管指南](https://docs.firecrawl.dev/contributing/self-host) 帶你從 checkout 到第一次抓取。

[SELF_HOST.md](SELF_HOST.md) 列出你 checkout 的修訂的服務和設定，更大的部署可以從 [Kubernetes 清單](examples/kubernetes/cluster-install) 或 [Helm chart](examples/kubernetes/firecrawl-helm) 開始。Alexandria 在 Firecrawl Cloud 上執行，所以自託管伺服器不包括它。

---

## 貢獻

Firecrawl 是開源的，因為代理依賴的基礎設施應該是開放的。Issues 和 pull requests 歡迎。開一個之前請讀[貢獻指南](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md)。

### 貢獻者

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="貢獻者" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## 許可證

本專案主要根據 GNU Affero General Public License v3.0 (AGPL-3.0) 許可。SDK 和一些 UI 元件根據 MIT 許可。看特定目錄中的 LICENSE 檔案瞭解細節。

---

**終端使用者尊重網站政策時 scraping 是其 sole 責任。** 建議使用者遵守適用的隱私政策和使用條款。預設，Firecrawl 尊重 robots.txt 指令。使用 Firecrawl，你同意遵守這些條件。

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ 回到頂部 ↑
  </a>
</p>