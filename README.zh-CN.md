<h3 align="center">
  <a name="readme-top"></a>
  <img
    src="https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/firecrawl_logo.png"
    height="200"
  >
</h3>

<div align="center">
  <a href="https://github.com/firecrawl/firecrawl/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/firecrawl/firecrawl" alt="License">
  </a>
  <a href="https://pepy.tech/project/firecrawl-py">
    <img src="https://static.pepy.tech/badge/firecrawl-py" alt="Downloads">
  </a>
  <a href="https://GitHub.com/firecrawl/firecrawl/graphs/contributors">
    <img src="https://img.shields.io/github/contributors/firecrawl/firecrawl.svg" alt="GitHub Contributors">
  </a>
  <a href="https://firecrawl.dev">
    <img src="https://img.shields.io/badge/Visit-firecrawl.dev-orange" alt="访问 firecrawl.dev">
  </a>
</div>

<div>
  <p align="center">
    <a href="https://twitter.com/firecrawl">
      <img src="https://img.shields.io/badge/Follow%20on%20X-000000?style=for-the-badge&logo=x&logoColor=white" alt="在 X 上关注" />
    </a>
    <a href="https://www.linkedin.com/company/104100957">
      <img src="https://img.shields.io/badge/Follow%20on%20LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white" alt="在 LinkedIn 上关注" />
    </a>
    <a href="https://discord.gg/firecrawl">
      <img src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="加入我们的 Discord" />
    </a>
  </p>
</div>

---

# **🔥 Firecrawl**

**知识基础设施，让你的 Agent 更聪明。**

Firecrawl 把你的 Agent 连到 Web，以及连到 [Alexandria](#alexandria)——我们其余一切数据的库。在 Web 上，你的 Agent 可以搜索、读取任何页面并对其行动。在 Alexandria 里，它调用数据提供商获取公司备案、法院记录、研究论文等，并直接从来源拿到答案。一个 key，且在你 Agent 已在用的工具里就能工作。

你可以通过三种方式使用 Firecrawl。本仓库包含 Firecrawl Local 与自托管服务器的代码，以及适用于全部三者的 SDK。

- **[Firecrawl Local](#firecrawl-local)。** 你自己机器上的一个二进制。干净的 Markdown、给你 Agent 的 MCP 服务器，以及 localhost 上的 Firecrawl API。
- **[Firecrawl Cloud](#firecrawl-cloud)。** Local 能做的一切，规模化，且无需运维。Cloud 增加搜索与 [Alexandria](https://alexandria.firecrawl.dev)。
- **[自托管](#self-hosting)。** 在你自己的基础设施上从 `apps/api` 部署完整 Firecrawl 服务器。

现在就来试，无需注册或 API key：

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_嘿，说你呢，来当我们的 star 用户 :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub stars">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud 以规模化方式运行 Firecrawl Local 的一切，无需你自己的浏览器或机器。它还通过单一 API 增加搜索、[Alexandria](#alexandria)、Interact 与 Agent。

- **在真实 Web 上工作。** 处理重 JavaScript 页面与动态应用。
- **快。** 为实时 AI Agent 而建。
- **来自来源。** 有了 [Alexandria](#alexandria)，你的 Agent 调用数据提供商获取公司备案、法院记录、研究论文等。
- **干净 Markdown 或结构化数据。** 外加截图等，让你的 AI Agent 少耗 token。

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) 无需 API key 或注册即可跨 MCP、CLI 与 API 使用，按 IP 每日限额。免费账户每月增加 1,000 credits。要 API key，请在 [firecrawl.dev](https://firecrawl.dev) 注册并在 [playground](https://firecrawl.dev/playground) 试用。

### Search

搜索 Web 并从结果获得完整内容。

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
-H 'Authorization: Bearer fc-YOUR_API_KEY' \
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

从任何页面获得干净 Markdown、结构化 JSON、截图等。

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
-H 'Authorization: Bearer fc-YOUR_API_KEY' \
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

Firecrawl 帮助 AI Agent 搜索、抓取并与 Web 交互。

## 功能
- Search：在整个 Web 上查找信息
- Scrape：从任何页面获取干净数据
- Interact：点击、导航并操作页面
- Agent：自主数据采集
```

### Interact

抓取页面，然后用 AI 提示或代码与之交互。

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
# 1. 抓取页面
curl -X POST 'https://api.firecrawl.dev/v2/scrape' \
-H 'Authorization: Bearer fc-YOUR_API_KEY' \
-H 'Content-Type: application/json' \
-d '{"url": "https://amazon.com"}'

# 2. 与页面交互（使用第 1 步的 scrapeId）
curl -X POST 'https://api.firecrawl.dev/v2/scrape/SCRAPE_ID/interact' \
-H 'Authorization: Bearer fc-YOUR_API_KEY' \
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

描述你的需求，我们的 AI Agent 会搜索、导航并检索它，无需 URL。

```bash
curl -X POST 'https://api.firecrawl.dev/v2/agent' \
  -H 'Authorization: Bearer fc-YOUR_API_KEY' \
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

传入 schema 即可返回结构化数据。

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

[Agent 文档](https://docs.firecrawl.dev/features/agent) 涵盖起始 URL、effort 级别与 `spark-2` 模型。

### Crawl

爬取整个网站并获得所有页面的内容。

```bash
curl -X POST 'https://api.firecrawl.dev/v2/crawl' \
  -H 'Authorization: Bearer fc-YOUR_API_KEY' \
  -H 'Content-Type: application/json' \
  -d '{
    "url": "https://docs.firecrawl.dev",
    "limit": 100,
    "scrapeOptions": {
      "formats": ["markdown"]
    }
  }'
```

它返回一个 job ID，[SDK](#sdks) 会替你轮询直到爬取完成。

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

即时发现网站上的所有 URL。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# 返回按与 "pricing" 相关性排序的 URL
```

### Batch Scrape

一次抓取多个 URL。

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) 是你的 Agent 可调用的数据提供商库。在 Firecrawl Cloud 上可用。最好的答案通常就在来源处——公司的备案、法院的意见、研究论文或航班的实时状态。所以你的 Agent 去来源本身，而不是关于它的页面，且每个答案都显示来源。数据提供商在 Agent 使用其数据时获得报酬。一切都跑在你已有的 Firecrawl 账户、key 与 credits 上。已在用 Firecrawl 插件或 MCP？那你已经拥有 Alexandria。

你的 Agent 发现一个数据工具，检查其输入与价格，然后运行它。发现是免费的，运行工具消耗其上列出的 credits。从 [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev) 安装到你的 AI Agent，或见 [Alexandria 文档](https://docs.firecrawl.dev/features/alexandria) 了解 CLI、MCP、SDK 与 API 用法。Firecrawl Local 在你用 `firecrawl-local login` 登录后即可使用它。

### 连接你的 AI Agent

Firecrawl CLI 用一条命令给你的 AI Agent 每个 Cloud 工具。它适用于 [Claude Code](https://claude.ai/code)、[Antigravity](https://antigravity.google)、[OpenCode](https://opencode.ai) 等，安装后请重启你的 Agent。

```bash
npx -y firecrawl-cli@latest init --all --browser
```

任何 MCP 客户端都可用此配置连接。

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

AI Agent 可以通过获取 onboarding skill 为其用户注册并获得 API key。

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

见 [Skill 与 CLI 文档](https://docs.firecrawl.dev/sdks/cli) 了解每条命令，[firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) 了解 MCP。

### SDK

SDK 覆盖每个 Firecrawl 特性并替你轮询异步 job。它们适用于 Firecrawl Cloud，以及把 API URL 设为 `http://localhost:3002` 后的 Firecrawl Local。

#### Python

```bash
pip install firecrawl
```

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

# 抓取单个 URL
doc = app.scrape("https://firecrawl.dev", formats=["markdown"])
print(doc.markdown)

# 用 Agent 做自主数据采集
result = app.agent(prompt="Find the founders of Stripe")
print(result.data)

# 爬取网站（自动等待完成）
docs = app.crawl("https://docs.firecrawl.dev", limit=50)
for doc in docs.data:
    print(doc.metadata.source_url, doc.markdown[:100])

# 搜索 Web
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

// 抓取单个 URL
const doc = await app.scrape('https://firecrawl.dev', { formats: ['markdown'] });
console.log(doc.markdown);

// 用 Agent 做自主数据采集
const result = await app.agent({ prompt: 'Find the founders of Stripe' });
console.log(result.data);

# 爬取网站（自动等待完成）
const docs = await app.crawl('https://docs.firecrawl.dev', { limit: 50 });
docs.data.forEach(doc => {
    console.log(doc.metadata.sourceURL, doc.markdown.substring(0, 100));
});

# 搜索 Web
const results = await app.search('best AI data tools 2024', { limit: 10 });
results.data.web.forEach(result => {
    console.log(`${result.title}: ${result.url}`);
});
```

#### 更多语言

| 语言 | 安装 | 指南 |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | 来自 Maven Central 的 `com.firecrawl:firecrawl-java` | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `mix.exs` 中 `{:firecrawl, "~> 1.0"}` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### 集成

**AI Agent 与工具**
- [Firecrawl Skills Catalog](https://github.com/firecrawl/skills)，用 `npx skills add firecrawl/skills` 安装
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

把 Firecrawl 集成进产品代码的 build skills 在本仓库 [`skills/`](./skills) 下，CI 会把它们镜像进目录。要贡献 skill：CLI skills（含 research 与 developer index skills）发给 [`firecrawl/cli`](https://github.com/firecrawl/cli)，build 与 SDK skills 进本仓库 `skills/` 目录，workflow skills 进 [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows)。[`firecrawl/skills`](https://github.com/firecrawl/skills) 的目录是只读的，切勿直接对其开 PR。

**平台**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[查看全部集成 →](https://www.firecrawl.dev/integrations)

**缺你最喜欢的工具？** [开一个 issue](https://github.com/firecrawl/firecrawl/issues) 告诉我们！

### 资源

- [文档](https://docs.firecrawl.dev)
- [API 参考](https://docs.firecrawl.dev/api-reference/introduction)
- [Playground](https://firecrawl.dev/playground)
- [Changelog](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) 在你自己的机器上抓取、爬取与 map，无需数据库、队列或容器，并在你的 AI Agent 需要搜索或 Alexandria 时 reaching Firecrawl Cloud。它从 crates.io 安装。你需要 Rust 与 C 编译器——macOS 上即 `xcode-select --install`，Debian 或 Ubuntu 上即 `build-essential`。

```bash
cargo install firecrawl-local
```

没有 Rust 的话，[Firecrawl Cloud](#firecrawl-cloud) 无需 build 与注册即可运行同样的抓取。

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

抓取页面并打印其 markdown。

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

爬取站点并为每页保存一个 markdown 文件。

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

列出站点上每个 URL。

```bash
firecrawl-local map https://firecrawl.dev
```

需要 JavaScript 的页面在你机器上已有的 Chrome 或 Chromium 中渲染，PDF 与 Office 文档也在本地解析。没有浏览器时静态页面仍工作，而需要浏览器的页面会带警告返回。

### 把它加入你的 AI Agent

`init` 在你机器上找到 Claude Code、Claude Desktop、Cursor、Windsurf、Gemini CLI 与 Codex，并把 Firecrawl Local 作为 MCP 服务器加入每一个。它先备份每个配置文件，且 MCP 服务器本身需要 Node.js 22 或更新。

```bash
firecrawl-local init
```

之后重启你的 AI 工具。它的 scrape、crawl、map 与 batch scrape 工具在你机器上运行，其余 Firecrawl 工具走 Firecrawl Cloud。

### 在 localhost 运行 Firecrawl API

`serve` 在 3002 端口应答 Firecrawl v2 API，因此为 Firecrawl 写的代码可 unchanged 地对其运行，且本地路由无需 API key。

```bash
firecrawl-local serve
```

通过设置 API URL 把任何 Firecrawl SDK 指向它。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

[Firecrawl Local README](apps/local) 涵盖每条命令与选项、`serve` 的安全默认值以及在 Docker 中运行。需要结构化 JSON、Interact、Agent 或超出单机的规模时转向 [Firecrawl Cloud](#firecrawl-cloud)。

---

## 什么在哪里运行

| 特性 | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown、HTML、原始 HTML 与链接 | 增加结构化 JSON、摘要、截图与浏览器动作 |
| [Crawl](#crawl)、[Map](#map) 与 [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDF 与 Office 文档 | ✅ | ✅，外加上传文件的 [Parse](https://docs.firecrawl.dev/features/parse) |
| [Search](#search) | 通过 Firecrawl Cloud，无需账户 | ✅ |
| [Alexandria](#alexandria) | `firecrawl-local login` 后通过 Firecrawl Cloud | ✅ |
| [Interact](#interact)、[Agent](#agent) 与 [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

抓取、爬取与 map 在你机器上运行。默认情况下，单机页抓取在其上加载失败时改由 Firecrawl Cloud 获取，并在结果中标记 `"source": "firecrawl-cloud"`。这些 Cloud 调用无需账户、以受限速率工作，`firecrawl-local login` 把它们放到你的 Firecrawl 账户上。设 `FIRECRAWL_CLOUD=off` 可让一切留在你机器上。

---

## 自托管

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) 是自己运行 Firecrawl 的最简方式。如果你真想要带自己队列、worker 与数据库的完整 Firecrawl 服务器，它仍 lives 在本仓库，且可在你自己的基础设施上运行。如果你不想自己运维任何事物，[Firecrawl Cloud](#firecrawl-cloud) 给你每个特性且无需 setup。

服务器用 Docker Compose 与 Redis、PostgreSQL 及浏览器服务一起运行，[自托管指南](https://docs.firecrawl.dev/contributing/self-host) 带你从 checkout 到第一次抓取。

[SELF_HOST.md](SELF_HOST.md) 列出你所 checkout 修订的服务与设置，更大的部署可从 [Kubernetes manifests](examples/kubernetes/cluster-install) 或 [Helm chart](examples/kubernetes/firecrawl-helm) 开始。Alexandria 运行在 Firecrawl Cloud 上，因此自托管服务器不包含它。

---

## Contributing

Firecrawl 是开源的，因为 Agent 所依赖的基础设施应当开放。欢迎 Issues 与 Pull Requests。开之前请阅读 [Contributing Guide](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md)。

### Contributors

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## 许可

本项目主要采用 GNU Affero General Public License v3.0 (AGPL-3.0) 许可。SDK 与部分 UI 组件采用 MIT 许可。详见各目录中的 LICENSE 文件。

---

**抓取时尊重网站政策是最终用户的 sole 责任。** 建议用户遵守适用的隐私政策与使用条款。默认情况下 Firecrawl 尊重 robots.txt 指令。使用 Firecrawl 即表示你同意遵守这些条件。

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ 回到顶部 ↑
  </a>
</p>