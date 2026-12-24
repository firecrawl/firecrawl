<p align="center">
  <a href="https://www.firecrawl.dev">
    <img src="https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/firecrawl_logo.png" alt="Firecrawl logo" height="80">
  </a>
</p>

<h3 align="center">将任意网站转换为 LLM 就绪的 Markdown</h3>

<p align="center">
  <a href="https://firecrawl.dev">Firecrawl</a> 是一个 API 服务，可以抓取、爬取并搜索任意网站，并将其转换为干净、结构化的 Markdown，供 LLM 使用。详情请参阅 <a href="https://docs.firecrawl.dev">文档</a>。
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@mendable/firecrawl-js"><img src="https://img.shields.io/npm/v/@mendable/firecrawl-js.svg" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/@mendable/firecrawl-js"><img src="https://img.shields.io/npm/dm/@mendable/firecrawl-js.svg" alt="npm downloads"></a>
  <a href="https://pypi.org/project/firecrawl-py/"><img src="https://img.shields.io/pypi/v/firecrawl-py.svg" alt="PyPI version"></a>
  <a href="https://pypi.org/project/firecrawl-py/"><img src="https://img.shields.io/pypi/dm/firecrawl-py.svg" alt="PyPI downloads"></a>
  <a href="https://github.com/firecrawl/firecrawl/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" alt="License"></a>
</p>

<p align="center">
  <a href="README.md">English</a> | <strong>简体中文</strong>
</p>

---

## 目录

- [功能特性](#功能特性)
- [快速开始](#快速开始)
- [安装](#安装)
- [基本用法](#基本用法)
- [抓取](#抓取)
- [爬取](#爬取)
- [搜索](#搜索)
- [提取](#提取)
- [自托管](#自托管)
- [贡献](#贡献)
- [许可证](#许可证)

---

## 功能特性

- **抓取**：将单个 URL 转换为 Markdown、HTML 或结构化数据。
- **爬取**：自动发现并抓取网站上的所有 URL。
- **搜索** (云端/云端路由)：搜索网页并获取完整页面内容。
- **提取** (云端/云端路由)：使用 LLM 从页面中提取结构化数据。
- **LLM 就绪输出**：生成干净、结构化的 Markdown，适合直接输入给 LLM。
- **处理复杂页面**：支持 JavaScript 渲染、PDF、图片和动态内容。
- **可自托管**：可在本地或你自己的基础设施上运行（支持核心抓取和爬取功能）。

---

## 快速开始

你可以无需注册账号或 API 密钥即可通过 Firecrawl Keyless 直接免费体验服务；若需要更高配额与速率限制，可选择注册账号获取 API 密钥：

1. **Firecrawl Keyless（无需注册/无密钥）**：直接在 SDK 或 API 请求中免去 API 密钥，无需注册账号即可开启体验（受速率与配额限制）。
2. **获取 API 密钥（可选）**：在 [firecrawl.dev](https://firecrawl.dev) 注册账号并从控制台获取 API 密钥，以提升速率与配额限制。
3. **开始使用**：选择下方任意 SDK 或直接调用 REST API 开始集成。

---

## 安装

### Python

```bash
pip install firecrawl-py
```

### Node.js

```bash
npm install @mendable/firecrawl-js
```

### REST API

```bash
curl -X POST https://api.firecrawl.dev/v2/scrape \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://example.com"}'
```

---

## 基本用法

### Python

```python
from firecrawl import Firecrawl

firecrawl = Firecrawl(api_key="YOUR_API_KEY")

# 抓取单个页面
result = firecrawl.scrape("https://example.com", formats=["markdown"])
print(result.markdown)
```

### Node.js

```javascript
import Firecrawl from "@mendable/firecrawl-js";

const firecrawl = new Firecrawl({ apiKey: "YOUR_API_KEY" });

// 抓取单个页面
const result = await firecrawl.scrape("https://example.com", {
  formats: ["markdown"],
});
console.log(result.markdown);
```

---

## 抓取

抓取单个 URL，并以你需要的格式返回内容。

### Python

```python
result = firecrawl.scrape(
    "https://example.com",
    formats=["markdown", "html"],
)
```

### Node.js

```javascript
const result = await firecrawl.scrape("https://example.com", {
  formats: ["markdown", "html"],
});
```

支持的格式包括 `markdown`、`html`、`rawHtml`、`links`、`screenshot` 和 `json`。

---

## 爬取

爬取整个网站，并获取每个页面的内容。

### Python

```python
crawl = firecrawl.crawl("https://example.com", limit=100)
for page in crawl.data:
    print(page.markdown)
```

### Node.js

```javascript
const crawl = await firecrawl.crawl("https://example.com", {
  limit: 100,
});

for (const page of crawl.data) {
  console.log(page.markdown);
}
```

---

## 搜索

搜索网页并获取完整页面内容。

### Python

```python
results = firecrawl.search("Firecrawl 是什么", limit=5)
for result in results.web or []:
    print(result.url)
```

### Node.js

```javascript
const results = await firecrawl.search("Firecrawl 是什么", {
  limit: 5,
});

for (const result of results.web || []) {
  console.log(result.url);
}
```

---

## 提取

使用 LLM 从页面中提取结构化数据。

### Python

```python
result = firecrawl.scrape(
    "https://example.com",
    formats=[
        {
            "type": "json",
            "schema": {
                "type": "object",
                "properties": {"title": {"type": "string"}},
            },
        }
    ],
)
print(result.json)
```

### Node.js

```javascript
const result = await firecrawl.scrape("https://example.com", {
  formats: [
    {
      type: "json",
      schema: {
        type: "object",
        properties: { title: { type: "string" } },
      },
    },
  ],
});
console.log(result.json);
```

---

## 自托管

Firecrawl 可以自托管。请参阅 [SELF_HOST.md](SELF_HOST.md) 了解详细说明。

---

## 贡献

欢迎贡献！请阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 了解如何参与。

---

## 许可证

Firecrawl 项目核心服务（API 和后端）采用 AGPL-3.0 开源许可证。而所有 SDK 及 UI 组件均采用 MIT 许可证，相关许可证文件位于各自组件的目录中：

- **Firecrawl API / 后端**: [AGPL-3.0](LICENSE)
- **Python SDK**: [MIT](apps/python-sdk/LICENSE)
- **Node.js SDK**: [MIT](apps/js-sdk/LICENSE)