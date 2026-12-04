<div align="center">
  <a name="readme-top"></a>
  <img
    src="https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/firecrawl_logo.png"
    alt="Firecrawl logo"
    height="180"
  />

  <h1>🔥 Firecrawl</h1>
  <p><strong>Knowledge infrastructure to make your agents smarter.</strong></p>

  <p>
    <a href="https://github.com/firecrawl/firecrawl/blob/main/LICENSE">
      <img src="https://img.shields.io/github/license/firecrawl/firecrawl" alt="License" />
    </a>
    <a href="https://pepy.tech/project/firecrawl-py">
      <img src="https://static.pepy.tech/badge/firecrawl-py" alt="PyPI Downloads" />
    </a>
    <a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
      <img src="https://img.shields.io/github/contributors/firecrawl/firecrawl.svg" alt="GitHub Contributors" />
    </a>
    <a href="https://github.com/firecrawl/firecrawl">
      <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub stars" />
    </a>
  </p>

  <p>
    <a href="https://firecrawl.dev">
      <img src="https://img.shields.io/badge/Visit-firecrawl.dev-FF4C00?style=for-the-badge" alt="Visit firecrawl.dev" />
    </a>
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

  <p>
    <a href="#firecrawl-cloud">Cloud</a> ·
    <a href="#firecrawl-local">Local</a> ·
    <a href="#what-runs-where">Feature Matrix</a> ·
    <a href="#self-hosting">Self-Hosting</a> ·
    <a href="#sdks">SDKs</a> ·
    <a href="#integrations--skills">Integrations</a> ·
    <a href="#repository-structure">Repo Structure</a> ·
    <a href="#contributing">Contributing</a>
  </p>
</div>

---

Firecrawl connects your AI agents to the web and to [Alexandria](#alexandria), our library of primary data providers. On the web, your agent can search, read any page as clean Markdown or structured data, and interact with live pages. In Alexandria, it calls data providers for company filings, court records, research papers, and more — directly from the source.

You can run Firecrawl in three ways. This monorepo contains **Firecrawl Local**, the **self-hosted server** (`apps/api`), and the **official SDKs** that work across all three:

| Mode | What it is | Best for |
| --- | --- | --- |
| **[Firecrawl Cloud](#firecrawl-cloud)** | Fully managed API with Search, Alexandria, Interact, Agent, Monitor, and Parse | Production scale, zero infra, and Cloud-only capabilities |
| **[Firecrawl Local](#firecrawl-local)** | Single Rust binary (`firecrawl-local`) with local scraping, crawling, mapping, MCP, and `localhost:3002` API | Fast local runs with no database, queue, or containers |
| **[Self-Hosting](#self-hosting)** | Full open-source API & workers (`apps/api`) via Docker Compose or Kubernetes | Running the queue/worker stack on your own infrastructure |

Try it immediately with no signup or API key:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

---

## Firecrawl Cloud

Firecrawl Cloud runs everything Firecrawl Local does at scale — with no local browser or infrastructure to manage — and adds **Search**, **[Alexandria](#alexandria)**, **Interact**, **Agent**, **Monitor**, and specialized search indexes through a single API.

- **Works on the real web:** Handles JavaScript-heavy sites, dynamic apps, PDFs, and Office documents.
- **Built for AI agents:** Clean Markdown, structured JSON, screenshots, and live browser interaction so agents spend fewer tokens.
- **Direct from the source:** With [Alexandria](#alexandria), agents call verified data providers with source attribution.
- **Keyless free tier:** [Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) includes 1,000 free credits/month with no signup or API key across MCP, the CLI, and the API. Get an API key at [firecrawl.dev](https://firecrawl.dev) or test in the [playground](https://firecrawl.dev/playground).

### Search

Search the web and optionally scrape full content from results.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

results = app.search("firecrawl", limit=5)
for item in results.web or []:
    print(item.title, item.url)
```

<details>
<summary><b>Node.js / cURL / CLI</b></summary>

**Node.js**
```javascript
import { Firecrawl } from "firecrawl";

const app = new Firecrawl({ apiKey: "fc-YOUR_API_KEY" });

const results = await app.search("firecrawl", { limit: 5 });
for (const item of results.web ?? []) {
  console.log(item.title, item.url);
}
```

**cURL**
```bash
curl -X POST "https://api.firecrawl.dev/v2/search" \
  -H "Authorization: Bearer fc-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "firecrawl",
    "limit": 5,
    "scrapeOptions": {
      "formats": ["markdown"]
    }
  }'
```

**CLI**
```bash
firecrawl search "firecrawl" --limit 5
```

</details>

```json
{
  "success": true,
  "data": {
    "web": [
      {
        "url": "https://firecrawl.dev",
        "title": "Firecrawl",
        "description": "Turn websites into LLM-ready data...",
        "markdown": "Turn websites into..."
      }
    ]
  }
}
```

### Scrape

Get clean Markdown, HTML, structured JSON, screenshots, branding, product/menu data, and more from any URL.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

doc = app.scrape("https://firecrawl.dev", formats=["markdown"])
print(doc.markdown)
```

<details>
<summary><b>Node.js / cURL / CLI</b></summary>

**Node.js**
```javascript
import { Firecrawl } from "firecrawl";

const app = new Firecrawl({ apiKey: "fc-YOUR_API_KEY" });

const doc = await app.scrape("https://firecrawl.dev", {
  formats: ["markdown"],
});
console.log(doc.markdown);
```

**cURL**
```bash
curl -X POST "https://api.firecrawl.dev/v2/scrape" \
  -H "Authorization: Bearer fc-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://firecrawl.dev",
    "formats": ["markdown"]
  }'
```

**CLI**
```bash
firecrawl scrape https://firecrawl.dev
firecrawl https://firecrawl.dev --only-main-content
```

</details>

```markdown
# Firecrawl

Firecrawl helps AI agents search, scrape, and interact with the web.

## Features
- Search: Find information across the web
- Scrape: Clean data from any page
- Interact: Click, navigate, and operate pages
- Agent: Autonomous data gathering
```

### Interact

Scrape a page, then continue interacting with its browser session using natural-language prompts or Playwright code.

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
import { Firecrawl } from "firecrawl";

const app = new Firecrawl({ apiKey: "fc-YOUR_API_KEY" });

const result = await app.scrape("https://amazon.com");

await app.interact(result.metadata.scrapeId, {
  prompt: "Search for 'mechanical keyboard'",
});
await app.interact(result.metadata.scrapeId, {
  prompt: "Click the first result",
});
```

**cURL**
```bash
# 1. Scrape the page
curl -X POST "https://api.firecrawl.dev/v2/scrape" \
  -H "Authorization: Bearer fc-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://amazon.com"}'

# 2. Interact with the page (use metadata.scrapeId from step 1)
curl -X POST "https://api.firecrawl.dev/v2/scrape/SCRAPE_ID/interact" \
  -H "Authorization: Bearer fc-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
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

Describe what you need and Firecrawl's autonomous agent searches, navigates, and extracts it — no starting URLs required.

```bash
curl -X POST "https://api.firecrawl.dev/v2/agent" \
  -H "Authorization: Bearer fc-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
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

Pass a Pydantic or JSON/Zod schema to get structured data back:

```python
from typing import List, Optional
from pydantic import BaseModel, Field
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

class Founder(BaseModel):
    name: str = Field(description="Full name of the founder")
    role: Optional[str] = Field(None, description="Role or position")

class FoundersSchema(BaseModel):
    founders: List[Founder] = Field(description="List of founders")

result = app.agent(
    prompt="Find the founders of Firecrawl",
    schema=FoundersSchema,
)
print(result.data)
```

See the [Agent documentation](https://docs.firecrawl.dev/features/agent) for starting URLs, effort levels, and the `spark-2` model.

### Crawl

Crawl an entire website and retrieve content from all discovered pages.

```bash
curl -X POST "https://api.firecrawl.dev/v2/crawl" \
  -H "Authorization: Bearer fc-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://docs.firecrawl.dev",
    "limit": 100,
    "scrapeOptions": {
      "formats": ["markdown"]
    }
  }'
```

The endpoint returns a job ID, and the [SDKs](#sdks) handle polling (and pagination) automatically until the crawl finishes:

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

Discover all URLs on a website instantly.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Returns links ordered by relevance to "pricing"
```

### Batch Scrape

Scrape multiple URLs concurrently in a single job.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

job = app.batch_scrape(
    [
        "https://firecrawl.dev",
        "https://docs.firecrawl.dev",
        "https://firecrawl.dev/pricing",
    ],
    formats=["markdown"],
)

for doc in job.data:
    print(doc.metadata.source_url)
```

### More Cloud & API Capabilities

- **[Parse](https://docs.firecrawl.dev/features/parse):** Upload local PDFs, Office documents, HTML, and images via `POST /v2/parse` (also available in `apps/api` and all SDKs).
- **[Monitor](https://docs.firecrawl.dev/features/monitoring):** Schedule recurring checks on URLs with diffs and alerts.
- **Specialized Indexes (SDKs & Cloud):** Dedicated `research` (paper abstracts), `developer_search` / `developerSearch` (repositories, issues, PRs, docs), and `gov_search` / `govSearch` (US law and regulatory material) endpoints.

### Alexandria

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) is a library of data providers your agents can call on Firecrawl Cloud. Instead of scraping secondary summaries, your agent queries primary sources — company filings, court opinions, research papers, live flight status, and more — with source attribution on every answer.

Your agent discovers a tool, checks its inputs and credit price, and runs it using your existing Firecrawl account and key (discovery is free). Install it from [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev) or read the [Alexandria documentation](https://docs.firecrawl.dev/features/alexandria). `firecrawl-local` can also call Alexandria once you sign in with `firecrawl-local login`.

### Connect your AI agent

Give your AI coding agent every Firecrawl Cloud tool with one command (works with [Claude Code](https://claude.ai/code), [Antigravity](https://antigravity.google), [OpenCode](https://opencode.ai), and more — restart your agent afterwards):

```bash
npx -y firecrawl-cli@latest init --all --browser
```

Or connect any MCP client directly:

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

An AI agent can also onboard its user and obtain an API key via the onboarding skill:

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

See the [CLI documentation](https://docs.firecrawl.dev/sdks/cli) and [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) for full options.

---

## Firecrawl Local

[Firecrawl Local](apps/local/README.md) (`apps/local`) is a single Rust binary that scrapes, crawls, and maps websites on your own machine with no database, queue, or containers, and forwards search or Alexandria requests to Firecrawl Cloud when needed.

**Prerequisites:** Rust and a C compiler (`xcode-select --install` on macOS, `build-essential` on Debian/Ubuntu).

```bash
cargo install firecrawl-local
```

> Don't have Rust? Run the same scrape through [Firecrawl Cloud](#firecrawl-cloud) with zero setup: `npx -y firecrawl-cli@latest scrape https://firecrawl.dev`.

**Common commands:**

```bash
# Scrape a page and print clean Markdown
firecrawl-local scrape https://firecrawl.dev --markdown

# Crawl a site and save one Markdown file per page
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages

# Discover all URLs on a site
firecrawl-local map https://firecrawl.dev
```

Pages requiring JavaScript render in the Chrome or Chromium installed on your machine, and PDFs and Office documents (`.docx`, `.xlsx`, `.pptx`, `.odt`, `.rtf`, `.epub`) are parsed locally. Without Chrome, static pages still work and JS-required pages return with a warning.

### Add it to your AI agent

`init` detects **Claude Code**, **Claude Desktop**, **Cursor**, **Windsurf**, **Gemini CLI**, and **Codex**, backs up each config file, and registers `firecrawl-local mcp` as a stdio MCP server (requires Node.js 22+ for `firecrawl-mcp`):

```bash
firecrawl-local init
```

Restart your AI tool afterwards. `scrape`, `crawl`, `map`, and `batch_scrape` run locally on your machine, while other Firecrawl tools route to Firecrawl Cloud.

### Run the Firecrawl v2 API on localhost

`serve` exposes the Firecrawl v2 HTTP API on port `3002` with no API key required for local routes:

```bash
firecrawl-local serve
```

Point any Firecrawl SDK at it by setting the API URL:

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

See the [Firecrawl Local README](apps/local/README.md) for all commands (`find-tools`, `data`, `login`, `search`), security defaults (`--allow-private`, `--public-only`, `--token`), environment variables, and Docker seccomp details.

---

## What runs where

| Feature | Firecrawl Local (`apps/local`) | Self-Hosted (`apps/api`) | Firecrawl Cloud |
| --- | --- | --- | --- |
| **[Scrape](#scrape)** | Markdown, HTML, raw HTML, links, and screenshots (with Chrome) | Markdown, HTML, raw HTML, links, screenshots, actions, plus JSON/summary with an LLM key | Adds branding, product/menu, audio/video, change tracking, and managed stealth proxies |
| **[Crawl](#crawl), [Map](#map), [Batch Scrape](#batch-scrape)** | ✅ In-memory jobs | ✅ Redis / RabbitMQ / NuQ PostgreSQL (or FoundationDB) | ✅ Managed at scale |
| **PDFs & Office documents** | ✅ Local parsing | ✅ Local parsing + `/v2/parse` uploads | ✅ + Cloud OCR & [Parse](https://docs.firecrawl.dev/features/parse) |
| **[Search](#search)** | Via Firecrawl Cloud (no account needed) | Optional via self-hosted SearXNG (`SEARXNG_ENDPOINT`) | ✅ Managed web, news & image search |
| **[Alexandria](#alexandria)** | Via Firecrawl Cloud after `firecrawl-local login` | ❌ Cloud-only | ✅ |
| **[Interact](#interact), [Agent](#agent), [Monitor](https://docs.firecrawl.dev/features/monitoring)** | Via Firecrawl Cloud (via `serve` / `mcp`) | ❌ Cloud-only | ✅ |

In Firecrawl Local, scraping, crawling, and mapping run on your machine. By default, if a single-page scrape is blocked locally, it falls back to Firecrawl Cloud (marked `"source": "firecrawl-cloud"`). Run `firecrawl-local login` to bill Cloud calls to your account, or set `FIRECRAWL_CLOUD=off` to keep all traffic strictly on your machine.

---

## Self-hosting

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

If you want to run the full open-source API and worker stack on your own infrastructure, everything lives in [`apps/api`](apps/api) and [`docker-compose.yaml`](docker-compose.yaml).

The default Docker Compose stack runs:
- **`api`** (`apps/api`) — API server & workers (published on port `3002`)
- **`playwright-service`** (`apps/playwright-service-ts`) — headless browser rendering
- **`redis`** & **`rabbitmq`** — rate limiting, caching, and messaging
- **`nuq-postgres`** (`apps/nuq-postgres`) — default NuQ job queue database (with optional experimental FoundationDB via `NUQ_BACKEND=fdb`)

Start with the [official self-hosting guide](https://docs.firecrawl.dev/contributing/self-host) and review [SELF_HOST.md](SELF_HOST.md) for revision-aligned configuration, production checklists, and admin routes. Larger deployments can start from the [Kubernetes manifests](examples/kubernetes/cluster-install) or the [Helm chart](examples/kubernetes/firecrawl-helm).

> **Note:** Cloud-only services such as [Alexandria](#alexandria), [Agent](#agent), [Interact](#interact), and Monitor are not included in the self-hosted open-source server.

---

## SDKs

The official SDKs cover Firecrawl v2 APIs and automatically poll async jobs (`crawl`, `batch_scrape`, `agent`). They work with **Firecrawl Cloud**, **Firecrawl Local**, and **self-hosted Firecrawl** (by setting `api_url` / `apiUrl` to `http://localhost:3002` or your server URL).

### Python ([`apps/python-sdk`](apps/python-sdk))

```bash
pip install firecrawl
# Also published as: pip install firecrawl-py
```

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

# Scrape a single URL
doc = app.scrape("https://firecrawl.dev", formats=["markdown"])
print(doc.markdown)

# Use Agent for autonomous data gathering
result = app.agent(prompt="Find the founders of Stripe")
print(result.data)

# Crawl a website (automatically waits for completion)
docs = app.crawl("https://docs.firecrawl.dev", limit=50)
for doc in docs.data:
    print(doc.metadata.source_url, (doc.markdown or "")[:100])

# Search the web
results = app.search("best AI data tools", limit=10)
for item in results.web or []:
    print(item.title, item.url)
```

### Node.js / TypeScript ([`apps/js-sdk`](apps/js-sdk))

```bash
npm install firecrawl
# Also published as: @mendable/firecrawl-js and @mendable/firecrawl
```

```javascript
import { Firecrawl } from "firecrawl";

const app = new Firecrawl({ apiKey: "fc-YOUR_API_KEY" });

// Scrape a single URL
const doc = await app.scrape("https://firecrawl.dev", { formats: ["markdown"] });
console.log(doc.markdown);

// Use Agent for autonomous data gathering
const result = await app.agent({ prompt: "Find the founders of Stripe" });
console.log(result.data);

// Crawl a website (automatically waits for completion)
const docs = await app.crawl("https://docs.firecrawl.dev", { limit: 50 });
docs.data.forEach((page) => {
  console.log(page.metadata?.sourceURL, page.markdown?.slice(0, 100));
});

// Search the web
const results = await app.search("best AI data tools", { limit: 10 });
results.web?.forEach((item) => {
  console.log(`${item.title}: ${item.url}`);
});
```

### All Official SDKs

| Language | Install | Source | Docs |
| --- | --- | --- | --- |
| **Python** | `pip install firecrawl` (`firecrawl-py`) | [`apps/python-sdk`](apps/python-sdk) | [Python SDK](https://docs.firecrawl.dev/sdks/python) |
| **Node.js / TS** | `npm install firecrawl` (`@mendable/firecrawl-js`) | [`apps/js-sdk`](apps/js-sdk) | [Node SDK](https://docs.firecrawl.dev/sdks/node) |
| **Go** | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [`apps/go-sdk`](apps/go-sdk) | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| **Java** | `com.firecrawl:firecrawl-java` (Maven Central) | [`apps/java-sdk`](apps/java-sdk) | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| **Rust** | `cargo add firecrawl` | [`apps/rust-sdk`](apps/rust-sdk) | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| **Ruby** | `gem install firecrawl-sdk` | [`apps/ruby-sdk`](apps/ruby-sdk) | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| **.NET** | `dotnet add package firecrawl-sdk` | [`apps/dot-net-sdk`](apps/dot-net-sdk) | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| **PHP** | `composer require firecrawl/firecrawl-sdk` | [`apps/php-sdk`](apps/php-sdk) | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| **Elixir** | `{:firecrawl, "~> 2.0"}` in `mix.exs` | [`apps/elixir-sdk`](apps/elixir-sdk) | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

---

## Integrations & Skills

### AI Agents & Skills

- **[Firecrawl Skills Catalog](https://github.com/firecrawl/skills):** Install with `npx skills add firecrawl/skills`.
- **[Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli):** Official CLI ([`firecrawl/cli`](https://github.com/firecrawl/cli)).
- **[Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server):** Model Context Protocol server for AI clients.

The **build skills** for integrating Firecrawl into application code live in [`skills/`](./skills) and are automatically mirrored by CI into [`firecrawl/skills`](https://github.com/firecrawl/skills). To contribute skills:
- Build & SDK integration skills → this repo's [`skills/`](./skills) directory
- CLI & index skills → [`firecrawl/cli`](https://github.com/firecrawl/cli)
- Workflow skills → [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows)

*(The [`firecrawl/skills`](https://github.com/firecrawl/skills) catalog repository is a read-only mirror — do not open PRs against it directly.)*

### Platforms

- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)
- [Microsoft Sentinel SIEM](apps/siem/azure-sentinel) (deployment artifacts in `apps/siem`)

[View all integrations →](https://www.firecrawl.dev/integrations) — missing your favorite tool? [Open an issue](https://github.com/firecrawl/firecrawl/issues).

---

## Repository Structure

```text
firecrawl/
├── apps/
│   ├── api/                      # Self-hosted Firecrawl v2 API, workers, and Rust native core
│   ├── local/                    # Firecrawl Local (Rust CLI, MCP launcher, localhost v2 server)
│   ├── playwright-service-ts/    # Headless browser microservice for dynamic pages
│   ├── nuq-postgres/             # PostgreSQL schema & image for the NuQ job queue
│   ├── go-html-to-md-service/    # Go HTML-to-Markdown conversion microservice
│   ├── siem/                     # Microsoft Sentinel SIEM ingestion templates
│   ├── test-site/                # Local fixture site used by integration/eval tests
│   └── *-sdk/                    # Official SDKs (python, js, go, java, rust, ruby, dot-net, php, elixir)
├── skills/                       # Source of truth for Firecrawl build agent skills
├── examples/                     # Example apps, AI recipes, Kubernetes manifests, and Helm chart
├── docker-compose.yaml           # Self-hosted Docker Compose stack
├── SELF_HOST.md                  # Self-hosting baseline, env vars, and admin routes
└── CONTRIBUTING.md               # Local development, test harness, and PR workflow
```

---

## Resources

- [Documentation](https://docs.firecrawl.dev)
- [API Reference](https://docs.firecrawl.dev/api-reference/introduction)
- [Playground](https://firecrawl.dev/playground)
- [Changelog](https://firecrawl.dev/changelog)

---

## Contributing

Firecrawl is open source because the infrastructure AI agents depend on should be open. Issues and pull requests are welcome!

Please read the [Contributing Guide](CONTRIBUTING.md) before opening a PR — it covers local setup, running the API test harness (`pnpm harness pnpm test:snips`), core unit tests (`pnpm test:core`), and PR expectations.

### Contributors

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="Contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl" />
</a>

---

## License

This project is primarily licensed under the [GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE). The SDKs and some UI components are licensed under the MIT License. See the `LICENSE` files in individual directories for details.

---

> **Responsible Scraping:** End users are solely responsible for respecting website policies, privacy policies, and terms of service when scraping. By default, Firecrawl respects `robots.txt` directives. By using Firecrawl, you agree to comply with these conditions.

<p align="right">
  <a href="#readme-top"><strong>↑ Back to Top ↑</strong></a>
</p>
