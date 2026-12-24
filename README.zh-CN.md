<h3 align="center">
  <a name="readme-top"></a>
  <img
    src="https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/firecrawl_logo.png"
    height="200"
    alt="Firecrawl logo"
  >
</h3>

<div align="center">
  <a href="https://github.com/firecrawl/firecrawl/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/firecrawl/firecrawl" alt="许可证">
  </a>
  <a href="https://pepy.tech/project/firecrawl-py">
    <img src="https://static.pepy.tech/badge/firecrawl-py" alt="下载量">
  </a>
  <a href="https://GitHub.com/firecrawl/firecrawl/graphs/contributors">
    <img src="https://img.shields.io/github/contributors/firecrawl/firecrawl.svg" alt="GitHub 贡献者">
  </a>
  <a href="https://firecrawl.dev">
    <img src="https://img.shields.io/badge/访问-firecrawl.dev-orange" alt="访问 firecrawl.dev">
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

**让代理更聪明的知识基础设施。**

Firecrawl 将你的代理连接到网络，以及 [Alexandria](#alexandria)——我们其余一切的图书馆。在网络上，你的代理可以搜索、阅读任何页面并对其采取行动。在 Alexandria 中，它调用数据提供商获取公司备案、法院记录、研究论文等，并从源头得到答案。它是一把钥匙，工作在你的代理已经使用的工具中。

你可以通过三种方式使用 Firecrawl。本仓库包含 Firecrawl Local 和自托管服务器的代码，以及适用于三者的 SDK。

- **[Firecrawl Local](#firecrawl-local).** 你自己机器上的一个二进制文件。干净的 Markdown、给你的代理的 MCP 服务器，以及 localhost 上的 Firecrawl API。
- **[Firecrawl Cloud](#firecrawl-cloud).** Local 所做的一切，规模化，无需运行任何东西。Cloud 增加搜索和 [Alexandria](https://alexandria.firecrawl.dev)。
- **[自托管](#自托管).** 在你自己的基础设施上从 `apps/api` 部署完整的 Firecrawl 服务器。

现在试试，无需注册或 API 密钥：

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_喂。嘿，你，加入我们的追星者 :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub 星星">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud 以规模运行 Firecrawl Local 所做的一切，没有你自己的浏览器或机器要照顾。它还增加搜索、[Alexandria](#alexandria)、Interact 和 Agent，全部通过单一 API。

- **在真实网络上工作。** 处理重 JavaScript 页面和动态应用。
- **快。** 为实时 AI 代理构建。
- **来自源头。** 用 [Alexandria](#alexandria)，你的代理调用数据提供商获取公司备案、法院记录、研究论文等。
- **干净 Markdown 或结构化数据。** 加上截图等，让你的 AI 代理花更少的 token。

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) 无需 API 密钥或注册即可跨 MCP、CLI 和 API 工作，每 IP 每天限额。免费账户每月增加 1,000 信用。要 API 密钥，在 [firecrawl.dev](https://firecrawl.dev) 注册并在[操场](https://firecrawl.dev/playground)试用。

### 搜索

搜索网络并从结果获得完整内容。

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

Firecrawl helps AI agents search, scrape, and interact with the web.

## Features
- Search: Find information across the web
- Scrape: Clean data from any page
- Interact: Click, navigate, and operate pages
- Agent: Autonomous data gathering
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
# 1. Scrape the page
curl -X POST 'https://api.firecrawl.dev/v2/scrape' \
-H 'Authorization: Bearer fc-YOUR_API_KEY' \
-H 'Content-Type: application/json' \
-d '{"url": "https://amazon.com"}'

# 2. Interact with the page (use scrapeId from step 1)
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

描述你需要什么，我们的 AI 代理搜索、导航并检索它，无需 URL。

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

传入 schema 以获取结构化数据。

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

[Agent 文档](https://docs.firecrawl.dev/features/agent)涵盖起始 URL、努力级别和 `spark-2` 模型。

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

它返回作业 ID，[SDK](#sdk) 为你轮询直到爬取完成。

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
# Returns URLs ordered by relevance to "pricing"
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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) 是你的代理可以调用的数据提供商图书馆。可在 Firecrawl Cloud 获得。最好的答案通常住在源头，比如公司的备案、法院的意见、研究论文或航班的实时状态。所以你的代理去源头而不是关于它的一页，每个答案显示它来自哪里。数据提供商在代理使用其数据时获得报酬。它全部运行在你已有的 Firecrawl 账户、密钥和信用上。已经在使用 Firecrawl 插件或 MCP？你已经有 Alexandria 了。

你的代理发现一个数据工具，检查其输入和价格，然后运行它。发现是免费的，运行工具使用其上列出的信用。从 [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev) 安装到你的 AI 代理，或看 [Alexandria 文档](https://docs.firecrawl.dev/features/alexandria)了解 CLI、MCP、SDK 和 API 用法。Firecrawl Local 在你用 `firecrawl-local login` 登录后可以使用它。

### 连接你的 AI 代理

Firecrawl CLI 用一条命令给你的 AI 代理每个 Cloud 工具。它兼容 [Claude Code](https://claude.ai/code)、[Antigravity](https://antigravity.google)、[OpenCode](https://opencode.ai) 等，所以安装后重启你的代理。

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

AI 代理可以通过获取 onboarding skill 为其用户注册并获得 API 密钥。

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

看 [Skill 和 CLI 文档](https://docs.firecrawl.dev/sdks/cli)了解每个命令，和 [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server)了解 MCP。

### SDK

SDK 涵盖每个 Firecrawl 功能并为你轮询异步作业。它们works with Firecrawl Cloud，以及当你把 API URL 设为 `http://localhost:3002` 时的 Firecrawl Local。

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

#### 更多语言

| 语言 | 安装 | 指南 |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | `com.firecrawl:firecrawl-java` 来自 Maven Central | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `{:firecrawl, "~> 1.0"}` 在 `mix.exs` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### 集成

**AI 代理和工具**
- [Firecrawl Skills 目录](https://github.com/firecrawl/skills)，用 `npx skills add firecrawl/skills` 安装
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

用于将 Firecrawl 集成到产品代码的构建 skill   resides 在本仓库 [`skills/`](./skills) 下，CI 将它们镜像到目录。要贡献 skill，把 CLI skill（包括研究和开发者索引 skill）发到 [`firecrawl/cli`](https://github.com/firecrawl/cli)，构建和 SDK skill 发到本仓库的 `skills/` 文件夹，工作流 skill 发到 [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows)。[`firecrawl/skills`](https://github.com/firecrawl/skills) 的目录是只读的，所以永远不要直接对它开 PR。

**平台**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[查看所有集成 →](https://www.firecrawl.dev/integrations)

**缺少你 favorite 的工具？** [打开一个 issue](https://github.com/firecrawl/firecrawl/issues) 告诉我们！

### 资源

- [文档](https://docs.firecrawl.dev)
- [API 参考](https://docs.firecrawl.dev/api-reference/introduction)
- [操场](https://firecrawl.dev/playground)
- [变更日志](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) 从你自己的机器抓取、爬取和映射，没有数据库、队列或容器，并在你的 AI 代理需要搜索或 Alexandria 时到达 Firecrawl Cloud。它从 crates.io 安装。你需要 Rust 和 C 编译器，这在 macOS 上意味着 `xcode-select --install`，在 Debian 或 Ubuntu 上意味着 `build-essential`。

```bash
cargo install firecrawl-local
```

如果你没有 Rust，[Firecrawl Cloud](#firecrawl-cloud) 运行同样的抓取，没有东西要构建，没有注册。

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

抓取页面并打印其 markdown。

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

爬取站点并每页保存一个 markdown 文件。

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

列出站点上每个 URL。

```bash
firecrawl-local map https://firecrawl.dev
```

需要 JavaScript 的页面在你机器上已有的 Chrome 或 Chromium 中渲染，PDF 和 Office 文档也在本地解析。没有浏览器，静态页面仍工作，需要浏览器的页面带着警告回来。

### 把它添加到你的 AI 代理

`init` 在你机器上找到 Claude Code、Claude Desktop、Cursor、Windsurf、Gemini CLI 和 Codex 并把 Firecrawl Local 作为 MCP 服务器添加到每个。它先备份每个配置文件，MCP 服务器本身需要 Node.js 22 或更新。

```bash
firecrawl-local init
```

之后重启你的 AI 工具。它的抓取、爬取、映射和批量抓取工具在你机器上运行，其他 Firecrawl 工具去 Firecrawl Cloud。

### 在 localhost 运行 Firecrawl API

`serve` 在端口 3002 回答 Firecrawl v2 API，所以为 Firecrawl 编写的代码对它不变运行，本地路由不需要 API 密钥。

```bash
firecrawl-local serve
```

通过设置 API URL 把任何 Firecrawl SDK 指向它。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

[Firecrawl Local README](apps/local) 涵盖每个命令和选项、`serve` 的安全默认值和 Docker 中运行它。当你需要结构化 JSON、Interact、Agent 或超过一台机器的规模时转到 [Firecrawl Cloud](#firecrawl-cloud)。

---

## 什么在哪里运行

| 功能 | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown、HTML、原始 HTML 和链接 | 增加结构化 JSON、摘要、截图和浏览器动作 |
| [Crawl](#crawl)、[Map](#map) 和 [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDF 和 Office 文档 | ✅ | ✅，加上上传文件的 [Parse](https://docs.firecrawl.dev/features/parse) |
| [搜索](#搜索) | 通过 Firecrawl Cloud，无需账户 | ✅ |
| [Alexandria](#alexandria) | 通过 Firecrawl Cloud 在 `firecrawl-local login` 之后 | ✅ |
| [Interact](#interact)、[Agent](#agent) 和 [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

抓取、爬取和映射在你机器上运行。默认一个单页抓取在那里不加载时由 Firecrawl Cloud  替代获取并在结果中标记 `"source": "firecrawl-cloud"`。这些 Cloud 调用无需账户以有限速率工作，`firecrawl-local login` 把它们放在你的 Firecrawl 账户上。设置 `FIRECRAWL_CLOUD=off` 把所有东西留在你机器上。

---

## 自托管

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) 是自己运行 Firecrawl 的最简单方式。如果你真的想要带自己队列、工人和数据库的完整 Firecrawl 服务器，所有这些仍  resides 在本仓库，你可以在你自己的基础设施上运行它。如果你宁愿不自己运行任何东西，[Firecrawl Cloud](#firecrawl-cloud) 给你每个功能无需设置。

服务器与 Docker Compose 一起运行，旁边是 Redis、PostgreSQL 和浏览器服务，[自托管指南](https://docs.firecrawl.dev/contributing/self-host) 带你从 checkout 到第一次抓取。

[SELF_HOST.md](SELF_HOST.md) 列出你 checkout 的修订的服务和设置，更大的部署可以从 [Kubernetes 清单](examples/kubernetes/cluster-install) 或 [Helm chart](examples/kubernetes/firecrawl-helm) 开始。Alexandria 在 Firecrawl Cloud 上运行，所以自托管服务器不包括它。

---

## 贡献

Firecrawl 是开源的，因为代理依赖的基础设施应该是开放的。Issues 和 pull requests 欢迎。开一个之前请读[贡献指南](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md)。

### 贡献者

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="贡献者" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## 许可证

本项目主要根据 GNU Affero General Public License v3.0 (AGPL-3.0) 许可。SDK 和一些 UI 组件根据 MIT 许可。看特定目录中的 LICENSE 文件了解细节。

---

**最终用户尊重网站政策时 scraping 是其 sole 责任。** 建议用户遵守适用的隐私政策和使用条款。默认，Firecrawl 尊重 robots.txt 指令。使用 Firecrawl，你同意遵守这些条件。

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ 回到顶部 ↑
  </a>
</p>