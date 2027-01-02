<h3 align="center">
  <a name="readme-top"></a>
  <img
    src="https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/firecrawl_logo.png"
    height="200"
  >
</h3>

<div align="center">
  <a href="https://github.com/firecrawl/firecrawl/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/firecrawl/firecrawl" alt="授權">
  </a>
  <a href="https://pepy.tech/project/firecrawl-py">
    <img src="https://static.pepy.tech/badge/firecrawl-py" alt="下載量">
  </a>
  <a href="https://GitHub.com/firecrawl/firecrawl/graphs/contributors">
    <img src="https://img.shields.io/github/contributors/firecrawl/firecrawl.svg" alt="GitHub 貢獻者">
  </a>
  <a href="https://firecrawl.dev">
    <img src="https://img.shields.io/badge/Visit-firecrawl.dev-orange" alt="訪問 firecrawl.dev">
  </a>
</div>

<div>
  <p align="center">
    <a href="https://twitter.com/firecrawl">
      <img src="https://img.shields.io/badge/Follow%20on%20X-000000?style=for-the-badge&logo=x&logoColor=white" alt="在 X 上跟隨" />
    </a>
    <a href="https://www.linkedin.com/company/104100957">
      <img src="https://img.shields.io/badge/Follow%20on%20LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white" alt="在 LinkedIn 上跟隨" />
    </a>
    <a href="https://discord.gg/firecrawl">
      <img src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="加入我們的 Discord" />
    </a>
  </p>
</div>

---

# **🔥 Firecrawl**

**讓你的 agent 更聰明的知識基礎設施。**

Firecrawl 把你的 agent 連到網路，以及 [Alexandria](#alexandria)——我們其餘一切的函式庫。在網路上，你的 agent 可以搜尋、讀取任何頁面並在其上行動。在 Alexandria 裡，它呼叫資料供應商取得公司檔案、法院記錄、研究論文等，並從來源拿到答案。只是一把 key，且在你 agent 已在用的工具裡就能跑。

你可以用三種方式使用 Firecrawl。本 repo 持有 Firecrawl Local 與自架伺服器的程式碼，以及與三者皆相容的 SDK。

- **[Firecrawl Local](#firecrawl-local).** 你自己機器上的一個二進位。乾淨的 Markdown、給你 agent 的 MCP server，以及 localhost 上的 Firecrawl API。
- **[Firecrawl Cloud](#firecrawl-cloud).** Local 做的一切，規模化，且無須自己跑東西。Cloud 增加搜尋與 [Alexandria](https://alexandria.firecrawl.dev)。
- **[Self-hosting](#self-hosting).** 在你自己的基礎設施上從 `apps/api` 部署完整 Firecrawl 伺服器。

現在就試，無需註冊或 API key：

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_喂。就是你，加入我們的 stargazers :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub stars">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud 規模化執行 Firecrawl Local 的一切，無須你自己的瀏覽器或機器來照料。它還增加搜尋、[Alexandria](#alexandria)、Interact 與 Agent，全部透過單一 API。

- **在真實網路上工作。** 處理重 JavaScript 的頁面與動態應用。
- **快。** 為即時 AI agent 而建。
- **來自來源。** 有了 [Alexandria](#alexandria)，你的 agent 呼叫資料供應商取得公司檔案、法院記錄、研究論文等。
- **乾淨 Markdown 或結構化資料。** 外加截圖等，讓你的 AI agent 少燒 token。

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) 無需 API key 或註冊即可在 MCP、CLI 與 API 上使用，按 IP 每日限額。免費帳號每月加 1,000 credits。要 API key，到 [firecrawl.dev](https://firecrawl.dev) 註冊並在 [playground](https://firecrawl.dev/playground) 試。

### Search

搜尋網路並取得結果的完整內容。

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

從任何頁面取得乾淨 Markdown、結構化 JSON、截圖等。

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

Firecrawl 幫助 AI agent 搜尋、抓取並與網路互動。

## Features
- Search：在整個網路上尋找資訊
- Scrape：從任何頁面取得乾淨資料
- Interact：點擊、導航並操作頁面
- Agent：自主資料收集
```

### Interact

抓取頁面，然後用 AI prompt 或程式碼與它互動。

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

描述你需要什麼，我們的 AI agent 會搜尋、導航並取回，無需 URL。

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

傳入 schema 即可取回結構化資料。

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

[Agent 文件](https://docs.firecrawl.dev/features/agent) 涵蓋起始 URL、努力等級與 `spark-2` 模型。

### Crawl

爬整個網站並取得所有頁面內容。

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

它回傳 job ID，[SDK](#sdks) 會幫你輪詢直到爬完。

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

立即發現網站上所有 URL。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# 回傳依與 "pricing" 相關性排序的 URL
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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) 是你的 agent 可呼叫的資料供應商函式庫。可在 Firecrawl Cloud 上使用。最好的答案通常住在來源裡，像公司檔案、法院意見、研究論文或航班即時狀態。所以你的 agent 前往來源而非關於它的一頁，且每個答案顯示它來自何處。資料供應商在 agent 使用其資料時獲得報酬。一切跑在你已有的 Firecrawl 帳號、key 與 credits 上。已用 Firecrawl plugin 或 MCP？你已有 Alexandria。

你的 agent 發現資料工具、檢查其輸入與價格，然後執行它。發現免費，執行工具使用其上列出的 credits。從 [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev) 安裝到你的 AI agent，或看 [Alexandria 文件](https://docs.firecrawl.dev/features/alexandria) 了解 CLI、MCP、SDK 與 API 用法。Firecrawl Local 在用 `firecrawl-local login` 登入後即可使用。

### 連接你的 AI agent

Firecrawl CLI 用一個命令給你 AI agent 每個 Cloud 工具。它與 [Claude Code](https://claude.ai/code)、[Antigravity](https://antigravity.google)、[OpenCode](https://opencode.ai) 等相容，所以安裝後重啟你的 agent。

```bash
npx -y firecrawl-cli@latest init --all --browser
```

任何 MCP client 都能用此設定連接。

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

AI agent 可以 fetch onboarding skill 來為其用戶註冊並取得 API key。

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

看 [Skill 與 CLI 文件](https://docs.firecrawl.dev/sdks/cli) 了解每個命令，以及 [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) 了解 MCP。

### SDK

SDK 涵蓋每個 Firecrawl 功能並幫你輪詢非同步 job。它們與 Firecrawl Cloud 相容，也在你把 API URL 設為 `http://localhost:3002` 後與 Firecrawl Local 相容。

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
| Java | Maven Central 的 `com.firecrawl:firecrawl-java` | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `mix.exs` 中 `{:firecrawl, "~> 1.0"}` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### 整合

**AI agent 與工具**
- [Firecrawl Skills Catalog](https://github.com/firecrawl/skills)，用 `npx skills add firecrawl/skills` 安裝
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

把 Firecrawl 整合進產品程式碼的 build skills 住在這個 repo 的 [`skills/`](./skills) 下，CI 會把它們鏡像到目錄。要貢獻 skill，把 CLI skills（含 research 與 developer index skills）送到 [`firecrawl/cli`](https://github.com/firecrawl/cli)，build 與 SDK skills 送到本 repo 的 `skills/` 資料夾，workflow skills 送到 [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows)。[`firecrawl/skills`](https://github.com/firecrawl/skills) 的目錄是 read-only，所以切勿直接對它開 PR。

**平台**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[查看所有整合 →](https://www.firecrawl.dev/integrations)

**缺少你最愛工具？** [開個 issue](https://github.com/firecrawl/firecrawl/issues) 告訴我們！

### 資源

- [文件](https://docs.firecrawl.dev)
- [API Reference](https://docs.firecrawl.dev/api-reference/introduction)
- [Playground](https://firecrawl.dev/playground)
- [Changelog](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) 從你自己的機器抓取、爬與映射，無需資料庫、佇列或容器，且當你的 AI agent 需要搜尋或 Alexandria 時連到 Firecrawl Cloud。它從 crates.io 安裝。你需要 Rust 與 C 編譯器，在 macOS 上意味著 `xcode-select --install`，在 Debian 或 Ubuntu 上意味著 `build-essential`。

```bash
cargo install firecrawl-local
```

如果沒有 Rust，[Firecrawl Cloud](#firecrawl-cloud) 無需構建與註冊即可跑同樣的 scrape。

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

抓取頁面並印出其 markdown。

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

爬網站並每頁存一個 markdown 檔。

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

列出網站上每個 URL。

```bash
firecrawl-local map https://firecrawl.dev
```

需要 JavaScript 的頁面在你機器上已有的 Chrome 或 Chromium 中渲染，PDF 與 Office 文件也在本地解析。沒有瀏覽器時，靜態頁面仍可用，而需要瀏覽器回來的頁面會帶警告。

### 加到你的 AI agent

`init` 在你機器上找到 Claude Code、Claude Desktop、Cursor、Windsurf、Gemini CLI 與 Codex，並把 Firecrawl Local 作為 MCP server 加到每個。它先備份每個設定檔，且 MCP server 本身需要 Node.js 22 或更新。

```bash
firecrawl-local init
```

之後重啟你的 AI 工具。它的 scrape、crawl、map 與 batch scrape 工具在你機器上跑，其餘 Firecrawl 工具前往 Firecrawl Cloud。

### 在 localhost 跑 Firecrawl API

`serve` 在埠 3002 回應 Firecrawl v2 API，所以為 Firecrawl 寫的程式碼不改就能對它跑，且本地路由無需 API key。

```bash
firecrawl-local serve
```

透過設定 API URL 把任何 Firecrawl SDK 指向它。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

[Firecrawl Local README](apps/local) 涵蓋每個命令與選項、`serve` 的安全預設與在 Docker 中跑。當你需要結構化 JSON、Interact、Agent 或超過一台機器規模時，轉到 [Firecrawl Cloud](#firecrawl-cloud)。

---

什麼在哪跑

| 功能 | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown、HTML、原始 HTML 與連結 | 增加結構化 JSON、摘要、截圖與瀏覽器動作 |
| [Crawl](#crawl)、[Map](#map) 與 [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDF 與 Office 文件 | ✅ | ✅，外加上傳檔案的 [Parse](https://docs.firecrawl.dev/features/parse) |
| [Search](#search) | 透過 Firecrawl Cloud，無需帳號 | ✅ |
| [Alexandria](#alexandria) | `firecrawl-local login` 後透過 Firecrawl Cloud | ✅ |
| [Interact](#interact)、[Agent](#agent) 與 [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

抓取、爬與映射在你機器上跑。預設下，單頁 scrape 若在那裡載入不起，改由 Firecrawl Cloud 取得並在結果標 `"source": "firecrawl-cloud"`。這些 Cloud 呼叫無需帳號即以有限速率工作，且 `firecrawl-local login` 把它們放到你的 Firecrawl 帳號上。設 `FIRECRAWL_CLOUD=off` 讓一切留在你機器。

---

## Self-hosting

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) 是自己跑 Firecrawl 最簡單的方式。如果你真的想要完整 Firecrawl 伺服器連其佇列、workers 與資料庫，它們仍住在這個 repo，且你可以在自己基礎設施上跑。如果你不想自己跑任何東西，[Firecrawl Cloud](#firecrawl-cloud) 給你每個功能且無 setup。

伺服器與 Redis、PostgreSQL 及瀏覽器服務一起用 Docker Compose 跑，[self-hosting 指南](https://docs.firecrawl.dev/contributing/self-host) 帶你從 checkout 到首次 scrape。

[SELF_HOST.md](SELF_HOST.md) 列出你 checkout 修訂版的服務與設定，更大部署可從 [Kubernetes manifests](examples/kubernetes/cluster-install) 或 [Helm chart](examples/kubernetes/firecrawl-helm) 開始。Alexandria 跑在 Firecrawl Cloud，所以自架伺服器不含它。

---

## 貢獻

Firecrawl 是 open source，因為 agent 依賴的基礎設施應該開放。歡迎 issues 與 pull requests。開一個之前請讀 [貢獻指南](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md)。

### 貢獻者

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## 授權

本專案主要採用 GNU Affero General Public License v3.0 (AGPL-3.0) 授權。SDK 與部分 UI 元件採用 MIT License。細節見各目錄的 LICENSE 檔。

---

**抓取時尊重網站政策是終端用戶的單獨責任。** 建議用戶遵守適用的隱私政策與使用條款。預設下，Firecrawl 尊重 robots.txt 指令。使用 Firecrawl 即同意遵守這些條件。

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ 回到頂部 ↑
  </a>
</p>