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
    <img src="https://img.shields.io/badge/Visit-firecrawl.dev-orange" alt="Visit firecrawl.dev">
  </a>
</div>

<div>
  <p align="center">
    <a href="https://twitter.com/firecrawl">
      <img src="https://img.shields.io/badge/Follow%20on%20X-000000?style=for-the-badge&logo=x&logoColor=white" alt="Follow on X" />
    </a>
    <a href="https://www.linkedin.com/company/104100957">
      <img src="https://img.shields.io/badge/Follow%20on%20LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white" alt="Follow on LinkedIn" />
    </a>
    <a href="https://discord.gg/firecrawl">
      <img src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Join our Discord" />
    </a>
  </p>
</div>

---

# **🔥 Firecrawl**

**让你的代理更智能的知识基础设施。**

Firecrawl 将你的代理连接到网络，以及 [Alexandria](#alexandria)——我们的其他一切内容库。在网络上，你的代理可以搜索、阅读任何页面并对其进行操作。在 Alexandria 中，它调用数据提供商获取公司文件、法庭记录、研究论文等，并从源头获取答案。只需一个密钥，即可在你的代理已使用的工具中工作。

你可以通过三种方式使用 Firecrawl。此仓库包含 Firecrawl Local 和自托管服务器的代码，以及与所有三种方式兼容的 SDK。

- **[Firecrawl Local](#firecrawl-local)。** 你自己机器上的一个二进制文件。干净的 Markdown、为你的代理提供的 MCP 服务器，以及 localhost 上的 Firecrawl API。
- **[Firecrawl Cloud](#firecrawl-cloud)。** Local 所做的一切，大规模运行，无需运行任何内容。Cloud 增加了搜索和 [Alexandria](https://alexandria.firecrawl.dev)。
- **[自托管](#self-hosting)。** 在你自己的基础设施上从 `apps/api` 部署完整的 Firecrawl 服务器。

立即试用，无需注册或 API 密钥：

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_嘘。嘿，你，加入我们的 stargazers 吧 :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub stars">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud 大规模运行 Firecrawl Local 所做的一切，无需你自己的浏览器或机器来照看。它还通过单一 API 添加了搜索、[Alexandria](#alexandria)、Interact 和 Agent。

- **在真实网络上工作。** 处理 JavaScript 密集型页面和动态应用。
- **快速。** 为实时 AI 代理构建。
- **从源头获取。** 通过 [Alexandria](#alexandria)，你的代理调用数据提供商获取公司文件、法庭记录、研究论文等。
- **干净的 Markdown 或结构化数据。** 加上截图等，让你的 AI 代理花费更少的 token。

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) 在 MCP、CLI 和 API 上无需 API 密钥或注册即可工作，每个 IP 地址每天有上限。免费账户每月增加 1,000 积分。如需 API 密钥，请在 [firecrawl.dev](https://firecrawl.dev) 注册并在[游乐场](https://firecrawl.dev/playground)试用。

### 搜索

搜索网络并获取结果的完整内容。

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
    "markdown": "将网站转化为..."
  },
  {
    "url": "https://docs.firecrawl.dev",
    "title": "Firecrawl 文档",
    "markdown": "# 入门指南..."
  }
]
```

### 抓取

从任何页面获取干净的 Markdown、结构化 JSON、截图等。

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

Firecrawl 帮助 AI 代理搜索、抓取和与网络交互。

## 功能
- 搜索：在网络上查找信息
- 抓取：从任何页面清理数据
- 交互：点击、导航和操作页面
- 代理：自主数据收集
```

### 交互

抓取页面，然后使用 AI 提示或代码与其交互。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.scrape("https://amazon.com")
scrape_id = result.metadata.scrape_id

app.interact(scrape_id, prompt="搜索'机械键盘'")
app.interact(scrape_id, prompt="点击第一个结果")
```

<details>
<summary><b>Node.js / cURL / CLI</b></summary>

**Node.js**
```javascript
import { Firecrawl } from 'firecrawl';

const app = new Firecrawl({apiKey: "fc-YOUR_API_KEY"});

const result = await app.scrape("https://amazon.com");

await app.interact(result.metadata.scrapeId, {
  prompt: "搜索'机械键盘'"
});
await app.interact(result.metadata.scrapeId, {
  prompt: "点击第一个结果"
});
```

**cURL**
```bash
# 1. 抓取页面
curl -X POST 'https://api.firecrawl.dev/v2/scrape' \
-H 'Authorization: Bearer fc-YOUR_API_KEY' \
-H 'Content-Type: application/json' \
-d '{"url": "https://amazon.com"}'

# 2. 与页面交互（使用步骤 1 中的 scrapeId）
curl -X POST 'https://api.firecrawl.dev/v2/scrape/SCRAPE_ID/interact' \
-H 'Authorization: Bearer fc-YOUR_API_KEY' \
-H 'Content-Type: application/json' \
-d '{"prompt": "搜索机械键盘"}'
```

**CLI**
```bash
firecrawl scrape https://amazon.com
firecrawl interact exec --prompt "搜索'机械键盘'"
firecrawl interact exec --prompt "点击第一个结果"
```
</details>

```json
{
  "success": true,
  "output": "键盘售价 $100",
  "liveViewUrl": "https://liveview.firecrawl.dev/..."
}
```

### 代理

描述你需要什么，我们的 AI 代理会搜索、导航并检索它，无需 URL。

```bash
curl -X POST 'https://api.firecrawl.dev/v2/agent' \
  -H 'Authorization: Bearer fc-YOUR_API_KEY' \
  -H 'Content-Type: application/json' \
  -d '{
    "prompt": "查找 Notion 的定价计划"
  }'
```

```json
{
  "success": true,
  "data": {
    "result": "Notion 提供以下定价计划：\n\n1. 免费 - $0/月...\n2. Plus - $10/座位/月...\n3. Business - $18/座位/月...",
    "sources": ["https://www.notion.so/pricing"]
  }
}
```

传递 schema 以获取结构化数据。

```python
from firecrawl import Firecrawl
from pydantic import BaseModel, Field
from typing import List, Optional

app = Firecrawl(api_key="fc-YOUR_API_KEY")

class Founder(BaseModel):
    name: str = Field(description="创始人全名")
    role: Optional[str] = Field(None, description="角色或职位")

class FoundersSchema(BaseModel):
    founders: List[Founder] = Field(description="创始人列表")

result = app.agent(
    prompt="查找 Firecrawl 的创始人",
    schema=FoundersSchema
)

print(result.data)
```

[代理文档](https://docs.firecrawl.dev/features/agent)涵盖了起始 URL、努力级别和 `spark-2` 模型。

### 爬取

爬取整个网站并获取所有页面的内容。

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

它返回一个作业 ID，[SDK](#sdks) 会为你轮询直到爬取完成。

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### 映射

立即发现网站上的所有 URL。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# 返回与"pricing"相关的 URL，按相关性排序
```

### 批量抓取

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) 是你的代理可以调用的数据提供商库。在 Firecrawl Cloud 上可用。最佳答案通常存在于源头，如公司文件、法庭意见、研究论文或航班实时状态。因此你的代理前往源头而不是关于它的页面，并且每个答案都显示其来源。数据提供商在代理使用其数据时获得报酬。这一切都在你已有的 Firecrawl 账户、密钥和积分上运行。已经在使用 Firecrawl 插件或 MCP？你已经拥有 Alexandria。

你的代理发现数据工具，检查其输入和价格，然后运行它。发现是免费的，运行工具使用其上列出的积分。从 [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev) 在你的 AI 代理中安装它，或查看 [Alexandria 文档](https://docs.firecrawl.dev/features/alexandria)了解 CLI、MCP、SDK 和 API 用法。Firecrawl Local 在你使用 `firecrawl-local login` 登录后可以使用它。

### 连接你的 AI 代理

Firecrawl CLI 通过一条命令为你的 AI 代理提供每个 Cloud 工具。它与 [Claude Code](https://claude.ai/code)、[Antigravity](https://antigravity.google)、[OpenCode](https://opencode.ai) 等兼容，安装后请重启你的代理。

```bash
npx -y firecrawl-cli@latest init --all --browser
```

任何 MCP 客户端都可以使用此配置连接。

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

AI 代理可以通过获取入职技能来注册其用户并获取 API 密钥。

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

查看[技能和 CLI 文档](https://docs.firecrawl.dev/sdks/cli)了解每个命令，以及 [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) 了解 MCP。

### SDK

SDK 涵盖每个 Firecrawl 功能并为你轮询异步作业。它们与 Firecrawl Cloud 兼容，一旦你将 API URL 设置为 `http://localhost:3002`，也与 Firecrawl Local 兼容。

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

# 使用代理进行自主数据收集
result = app.agent(prompt="查找 Stripe 的创始人")
print(result.data)

# 爬取网站（自动等待完成）
docs = app.crawl("https://docs.firecrawl.dev", limit=50)
for doc in docs.data:
    print(doc.metadata.source_url, doc.markdown[:100])

# 搜索网络
results = app.search("2024 年最佳 AI 数据工具", limit=10)
print(results)
```

#### Node.js

```bash
npm install firecrawl
```

```javascript
import { Firecrawl } from 'firecrawl';

const app = new Firecrawl({ apiKey: "fc-YOUR_API_KEY" });

// 抓取单个 URL
const doc = await app.scrape('https://firecrawl.dev', { formats: ['markdown'] });
console.log(doc.markdown);

// 使用代理进行自主数据收集
const result = await app.agent({ prompt: '查找 Stripe 的创始人' });
console.log(result.data);

// 爬取网站（自动等待完成）
const docs = await app.crawl('https://docs.firecrawl.dev', { limit: 50 });
docs.data.forEach(doc => {
    console.log(doc.metadata.sourceURL, doc.markdown.substring(0, 100));
});

// 搜索网络
const results = await app.search('2024 年最佳 AI 数据工具', { limit: 10 });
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
| Elixir | `{:firecrawl, "~> 1.0"}` 在 `mix.exs` 中 | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### 集成

**AI 代理和工具**
- [Firecrawl 技能目录](https://github.com/firecrawl/skills)，使用 `npx skills add firecrawl/skills` 安装
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

将 Firecrawl 集成到产品代码中的构建技能位于此仓库的 [`skills/`](./skills) 下，CI 会将它们镜像到目录中。要贡献技能，请将 CLI 技能（包括研究和开发者索引技能）发送到 [`firecrawl/cli`](https://github.com/firecrawl/cli)，将构建和 SDK 技能发送到此仓库的 `skills/` 文件夹，将工作流技能发送到 [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows)。[`firecrawl/skills`](https://github.com/firecrawl/skills) 的目录是只读的，因此永远不要直接对其打开 PR。

**平台**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[查看所有集成 →](https://www.firecrawl.dev/integrations)

**缺少你最喜欢的工具？** [开设 issue](https://github.com/firecrawl/firecrawl/issues) 并告诉我们！

### 资源

- [文档](https://docs.firecrawl.dev)
- [API 参考](https://docs.firecrawl.dev/api-reference/introduction)
- [游乐场](https://firecrawl.dev/playground)
- [更新日志](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) 从你自己的机器抓取、爬取和映射，无需数据库、队列或容器，当你的 AI 代理需要搜索或 Alexandria 时，它会连接到 Firecrawl Cloud。它从 crates.io 安装。你需要 Rust 和 C 编译器，在 macOS 上意味着 `xcode-select --install`，在 Debian 或 Ubuntu 上意味着 `build-essential`。

```bash
cargo install firecrawl-local
```

如果你没有 Rust，[Firecrawl Cloud](#firecrawl-cloud) 运行相同的抓取，无需构建和注册。

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

抓取页面并打印其 markdown。

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

爬取网站并为每页保存一个 markdown 文件。

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

列出网站上的每个 URL。

```bash
firecrawl-local map https://firecrawl.dev
```

需要 JavaScript 的页面在你机器上已有的 Chrome 或 Chromium 中渲染，PDF 和 Office 文档也在本地解析。没有浏览器，静态页面仍然工作，需要浏览器的页面会返回警告。

### 将其添加到你的 AI 代理

`init` 在你的机器上查找 Claude Code、Claude Desktop、Cursor、Windsurf、Gemini CLI 和 Codex，并将 Firecrawl Local 作为 MCP 服务器添加到每个工具中。它首先备份每个配置文件，MCP 服务器本身需要 Node.js 22 或更新版本。

```bash
firecrawl-local init
```

之后重启你的 AI 工具。其抓取、爬取、映射和批量抓取工具在你的机器上运行，其他 Firecrawl 工具连接到 Firecrawl Cloud。

### 在 localhost 上运行 Firecrawl API

`serve` 在端口 3002 上响应 Firecrawl v2 API，因此为 Firecrawl 编写的代码无需更改即可对其运行，本地路由无需 API 密钥。

```bash
firecrawl-local serve
```

通过设置 API URL 将任何 Firecrawl SDK 指向它。

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

[Firecrawl Local README](apps/local) 涵盖每个命令和选项、`serve` 的安全默认值以及在 Docker 中运行它。当你需要结构化 JSON、Interact、代理或超出一台机器的规模时，请迁移到 [Firecrawl Cloud](#firecrawl-cloud)。

---

## 什么在哪里运行

| 功能 | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [抓取](#scrape) | Markdown、HTML、原始 HTML 和链接 | 添加结构化 JSON、摘要、截图和浏览器操作 |
| [爬取](#crawl)、[映射](#map) 和 [批量抓取](#batch-scrape) | ✅ | ✅ |
| PDF 和 Office 文档 | ✅ | ✅，加上用于上传文件的 [Parse](https://docs.firecrawl.dev/features/parse) |
| [搜索](#search) | 通过 Firecrawl Cloud，无需账户 | ✅ |
| [Alexandria](#alexandria) | 通过 `firecrawl-local login` 后的 Firecrawl Cloud | ✅ |
| [Interact](#interact)、[Agent](#agent) 和 [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

抓取、爬取和映射在你的机器上运行。默认情况下，无法在那里加载的单页抓取将由 Firecrawl Cloud 获取，并在结果中标记为 `"source": "firecrawl-cloud"`。这些 Cloud 调用无需账户即可按有限速率工作，`firecrawl-local login` 将它们放在你的 Firecrawl 账户上。设置 `FIRECRAWL_CLOUD=off` 以将所有内容保留在你的机器上。

---

## 自托管

![开源与 Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) 是自己运行 Firecrawl 的最简单方法。如果你真的想要带有自己的队列、工作进程和数据库的完整 Firecrawl 服务器，所有这些仍然在此仓库中，你可以在自己的基础设施上运行它。如果你宁愿自己什么都不运行，[Firecrawl Cloud](#firecrawl-cloud) 为你提供每个功能，无需设置。

服务器使用 Docker Compose 与 Redis、PostgreSQL 和浏览器服务一起运行，[自托管指南](https://docs.firecrawl.dev/contributing/self-host) 带你从检出到第一次抓取。

[SELF_HOST.md](SELF_HOST.md) 列出了你检出的修订版的服务和设置，较大的部署可以从 [Kubernetes 清单](examples/kubernetes/cluster-install) 或 [Helm 图表](examples/kubernetes/firecrawl-helm) 开始。Alexandria 在 Firecrawl Cloud 上运行，因此自托管服务器不包含它。

---

## 贡献

Firecrawl 是开源的，因为代理所依赖的基础设施应该是开放的。欢迎 issue 和 pull request。请在打开之前阅读[贡献指南](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md)。

### 贡献者

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## 许可证

本项目主要根据 GNU Affero General Public License v3.0 (AGPL-3.0) 获得许可。SDK 和一些 UI 组件根据 MIT 许可证获得许可。有关详细信息，请参阅特定目录中的 LICENSE 文件。

---

**最终用户有责任在抓取时尊重网站的政策。** 建议用户遵守适用的隐私政策和使用条款。默认情况下，Firecrawl 尊重 robots.txt 指令。使用 Firecrawl 即表示你同意遵守这些条件。

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ 返回顶部 ↑
  </a>
</p>
