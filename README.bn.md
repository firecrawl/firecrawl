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

<p align="center">[English](README.md) | বাংলা</p>

---

# **🔥 Firecrawl**

**আপনার agent-দের আরও স্মার্ট করে তোলার জ্ঞান-অবকাঠামো।**

Firecrawl আপনার agent-দের ওয়েবের সঙ্গে, আর [Alexandria](#alexandria)-র সঙ্গেও যুক্ত করে দেয়: বাকি সবকিছুর জন্য আমাদের লাইব্রেরি ওটা। ওয়েবে agent সার্চ করতে পারে, যেকোনো পেজ পড়তে পারে, সেই পেজে কাজও চালাতে পারে। Alexandria-তে সে কোম্পানির ফাইলিং, আদালতের রেকর্ড, গবেষণাপত্রের মতো জিনিসের জন্য সরাসরি data provider-দের কল করে, উত্তরটাও আসে একদম উৎস থেকে। Key লাগবে একটাই, আর আপনার agent যেসব টুলে আগে থেকেই কাজ করে, সেখানেই এটা চলে।

Firecrawl ব্যবহারের উপায় তিনটে। এই repo-তেই পাবেন Firecrawl Local আর self-hosted server-এর কোড, সঙ্গে SDK-গুলোও, যেগুলো তিনটের সঙ্গেই কাজ করে।

- **[Firecrawl Local](#firecrawl-local)**। নিজের মেশিনের জন্য একটাই binary। পরিষ্কার Markdown, আপনার agent-এর জন্য একটি MCP server, আর localhost-এ Firecrawl API।
- **[Firecrawl Cloud](#firecrawl-cloud)**। Local-এর সবকিছুই, তবে বড় স্কেলে, আর নিজে কিছু চালানোর ঝামেলা নেই। Cloud-এ সার্চ আর [Alexandria](https://alexandria.firecrawl.dev) বাড়তি পাচ্ছেন।
- **[Self-hosting](#self-hosting)**। নিজের infrastructure-এ `apps/api` থেকে পুরো Firecrawl server-টা deploy করুন।

সাইনআপ বা API key ছাড়াই এখনই চালিয়ে দেখুন:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_এই, আমাদের stargazer-দের দলে যোগ দিন না :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub stars">
</a>

---

## Firecrawl Cloud

Local যা যা করে, Cloud-এ তার সবই পাবেন বড় স্কেলে, নিজের browser বা মেশিন সামলানোর ঝামেলা ছাড়া। সার্চ, [Alexandria](#alexandria), Interact আর Agent-ও আছে, সবই একটাই API দিয়ে।

- **আসল ওয়েবে কাজ করে।** JavaScript-নির্ভর পেজ আর dynamic app, দুটোই সামলে নেয়।
- **দ্রুত।** Real-time AI agent-দের জন্য তৈরি।
- **সরাসরি উৎস থেকে।** [Alexandria](#alexandria) দিয়ে আপনার agent কোম্পানির ফাইলিং, আদালতের রেকর্ড, গবেষণাপত্রসহ আরও অনেক কিছুর জন্য data provider-দের কল করে।
- **পরিষ্কার Markdown বা structured data।** Screenshot-সহ আরও অনেক কিছুও আছে, যাতে agent-দের token খরচ কম পড়ে।

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) MCP, CLI আর API, তিন জায়গাতেই API key বা সাইনআপ ছাড়া চলে; শুধু প্রতি IP address-এ দিনে একটা সীমা আছে। ফ্রি অ্যাকাউন্ট খুললে মাসে আরও 1,000 credits। API key লাগলে [firecrawl.dev](https://firecrawl.dev)-এ সাইনআপ করে [Playground](https://firecrawl.dev/playground)-এ নিজে পরখ করে দেখুন।

### Search

ওয়েবে সার্চ করে ফলাফলগুলোর পুরো কনটেন্টটাই পেয়ে যাবেন।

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

যেকোনো পেজ থেকে পরিষ্কার Markdown, structured JSON, screenshot, আরও যা যা লাগে।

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

প্রথমে একটা পেজ scrape করুন, তারপর AI prompt বা কোড দিয়ে সেটার সঙ্গে interact করুন।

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

কী লাগবে শুধু বলে দিন, URL ছাড়াই আমাদের AI agent সার্চ করে, পেজ ঘেঁটে সেটা খুঁজে আনবে।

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

Structured data চাইলে schema-টা পাঠিয়ে দিন।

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

শুরুর URL, effort level আর `spark-2` মডেল নিয়ে বিস্তারিত জানতে [Agent ডকুমেন্টেশন](https://docs.firecrawl.dev/features/agent) দেখুন।

### Crawl

পুরো একটা ওয়েবসাইট crawl করে সব পেজের কনটেন্ট তুলে আনুন।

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

ফেরত আসবে একটা job ID, crawl শেষ না হওয়া পর্যন্ত [SDKs](#sdks) আপনার হয়ে সেটাই poll করে যাবে।

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

একটা ওয়েবসাইটের সব URL খুঁজে পাবেন নিমেষে।

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Returns URLs ordered by relevance to "pricing"
```

### Batch Scrape

একবারে অনেকগুলো URL scrape করা যায়।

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) data provider-দের একটা লাইব্রেরি, আপনার agent-রা সরাসরি তাদের কল করতে পারে। পাওয়া যায় Firecrawl Cloud-এ। সেরা উত্তরটা বেশিরভাগ সময় উৎসেই থাকে, ধরুন কোনো কোম্পানির ফাইলিং, আদালতের রায়, গবেষণাপত্র, কিংবা কোনো ফ্লাইট এখন কোথায় আছে। তাই সেটা নিয়ে লেখা পেজে না গিয়ে agent সোজা উৎসে যায়, আর প্রতিটা উত্তরের সঙ্গে উৎসটাও দেখিয়ে দেয়। Agent-রা data ব্যবহার করলেই provider-রা টাকা পান। আপনার হাতে থাকা Firecrawl অ্যাকাউন্ট, key আর credits দিয়েই সব চলবে। Firecrawl plugin বা MCP আগে থেকেই ব্যবহার করছেন? তাহলে Alexandria আপনার কাছে আছেই।

Agent প্রথমে একটা data tool খুঁজে নেয়, input আর দামটা দেখে, তারপর চালায়। খোঁজাটা ফ্রি; টুল চালালে গায়ে লেখা credits-টাই কাটে। [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev) থেকে আপনার AI agent-এ ইনস্টল করে নিন, কিংবা CLI, MCP, SDK আর API দিয়ে কীভাবে ব্যবহার করবেন, সেটা [Alexandria ডকুমেন্টেশন](https://docs.firecrawl.dev/features/alexandria)-এ দেখুন। `firecrawl-local login` দিয়ে সাইন ইন করা থাকলে Local দিয়েও চলবে।

### আপনার AI agent-কে যুক্ত করুন

একটামাত্র কমান্ডেই Firecrawl CLI আপনার AI agent-কে সব Cloud tool দিয়ে দেয়। [Claude Code](https://claude.ai/code), [Antigravity](https://antigravity.google), [OpenCode](https://opencode.ai)-সহ আরও অনেক টুলের সঙ্গে চলে, ইনস্টল হয়ে গেলে agent-টা restart করে নিলেই হবে।

```bash
npx -y firecrawl-cli@latest init --all --browser
```

MCP client যেটাই হোক, এই config দিয়েই যুক্ত হবে।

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

Onboarding skill-টা fetch করে AI agent নিজের ব্যবহারকারীকে সাইনআপ করিয়ে API key-ও জোগাড় করে নিতে পারে।

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

সব কমান্ডের তালিকা [Skill ও CLI ডকুমেন্টেশন](https://docs.firecrawl.dev/sdks/cli)-এ, MCP-র ব্যাপারটা [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server)-এ পাবেন।

### SDKs

Firecrawl-এর সব ফিচারই SDK-গুলোতে আছে, async job-গুলোও আপনার হয়ে poll করে দেয়। Cloud-এর সঙ্গে তো চলেই; API URL-এ `http://localhost:3002` বসালে Local-এর সঙ্গেও চলবে।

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

#### আরও ভাষা

| ভাষা | ইনস্টল | গাইড |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | Maven Central থেকে `com.firecrawl:firecrawl-java` | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `mix.exs`-এ `{:firecrawl, "~> 1.0"}` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### Integrations

**AI agent ও টুল**
- [Firecrawl Skills Catalog](https://github.com/firecrawl/skills), `npx skills add firecrawl/skills` দিয়ে ইনস্টল করা যায়
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

Product code-এ Firecrawl integrate করার build skill-গুলো থাকে এই repo-র [`skills/`](./skills) ফোল্ডারে, CI সেখান থেকে catalog-এ mirror করে দেয়। Skill contribute করতে চাইলে জায়গাটা নির্ভর করে ধরনের ওপর: CLI skill (research আর developer index-সহ) যাবে [`firecrawl/cli`](https://github.com/firecrawl/cli)-তে, build আর SDK skill এই repo-র `skills/` ফোল্ডারে, workflow skill [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows)-এ। [`firecrawl/skills`](https://github.com/firecrawl/skills)-এর catalog-টা read-only, ওখানে সরাসরি PR খুলবেন না কখনোই।

**প্ল্যাটফর্ম**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[সব integration দেখুন →](https://www.firecrawl.dev/integrations)

**আপনার পছন্দের টুলটা নেই?** [একটা issue খুলে](https://github.com/firecrawl/firecrawl/issues) আমাদের জানান!

### Resources

- [ডকুমেন্টেশন](https://docs.firecrawl.dev)
- [API রেফারেন্স](https://docs.firecrawl.dev/api-reference/introduction)
- [Playground](https://firecrawl.dev/playground)
- [Changelog](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) database, queue, container, কিছুই ছাড়া নিজের মেশিন থেকেই scrape, crawl আর map করে। Agent-দের সার্চ বা Alexandria লাগলে তখন Firecrawl Cloud-এর সাহায্য নেয়। ইনস্টল হয় crates.io থেকে, লাগবে Rust আর একটা C compiler: macOS-এ `xcode-select --install`, Debian বা Ubuntu-তে `build-essential`।

```bash
cargo install firecrawl-local
```

Rust না থাকলে build বা সাইনআপ ছাড়াই [Firecrawl Cloud](#firecrawl-cloud) দিয়ে একই scrape চালাতে পারবেন।

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

একটা পেজ scrape করে markdown-টা ছাপতে:

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

সাইট crawl করে প্রতি পেজের জন্য আলাদা markdown ফাইল সেভ করতে:

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

সাইটের সব URL-এর তালিকা দেখতে:

```bash
firecrawl-local map https://firecrawl.dev
```

যেসব পেজে JavaScript লাগে, সেগুলো মেশিনে আগে থেকে থাকা Chrome বা Chromium-এই render হয়। PDF আর Office document-ও parse হয় লোকালেই। Browser না থাকলে static পেজ ঠিকই চলবে, যেগুলোতে browser লাগত সেগুলো warning-সহ ফেরত আসবে।

### আপনার AI agent-এ যোগ করুন

`init` মেশিনে Claude Code, Claude Desktop, Cursor, Windsurf, Gemini CLI আর Codex খুঁজে প্রতিটাতে Firecrawl Local-কে MCP server হিসেবে বসিয়ে দেয়। আগে প্রতিটা config ফাইলের backup নিয়ে রাখে। MCP server-টার জন্য Node.js 22 বা তার চেয়ে নতুন version লাগবে।

```bash
firecrawl-local init
```

হয়ে গেলে AI টুলটা restart করুন। Scrape, crawl, map আর batch scrape চলবে আপনার মেশিনে, বাকি Firecrawl টুলগুলো যাবে Cloud-এ।

### localhost-এ Firecrawl API চালান

`serve` চালালে port 3002-এ Firecrawl v2 API উঠে আসে। Firecrawl-এর জন্য লেখা কোড তাই বদল ছাড়াই চলবে, লোকাল route-গুলোতে API key-ও লাগবে না।

```bash
firecrawl-local serve
```

যেকোনো Firecrawl SDK-তে API URL হিসেবে এটাই বসান।

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

সব কমান্ড আর option, `serve`-এর security default, Docker-এ চালানোর নিয়ম, সবই [Firecrawl Local README](apps/local)-তে পাবেন। Structured JSON, Interact, Agent, কিংবা এক মেশিনে যা সম্ভব তার চেয়ে বড় স্কেল লাগলে [Firecrawl Cloud](#firecrawl-cloud)-এ উঠে যান।

---

## কোথায় কী চলে

| ফিচার | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown, HTML, raw HTML আর link | সঙ্গে structured JSON, summary, screenshot, browser action |
| [Crawl](#crawl), [Map](#map) ও [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDF আর Office document | ✅ | ✅, আপলোড করা ফাইলের জন্য [Parse](https://docs.firecrawl.dev/features/parse)-ও আছে |
| [Search](#search) | Firecrawl Cloud-এর মাধ্যমে, অ্যাকাউন্ট লাগে না | ✅ |
| [Alexandria](#alexandria) | `firecrawl-local login`-এর পর Firecrawl Cloud-এর মাধ্যমে | ✅ |
| [Interact](#interact), [Agent](#agent) ও [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

Scrape, crawl, map, তিনটেই চলে আপনার মেশিনে। কোনো single-page scrape মেশিনে লোড না হলে default হিসেবে সেটা Firecrawl Cloud থেকে fetch হয়ে আসে, ফলাফলে `"source": "firecrawl-cloud"` লেখাও থাকে। এই Cloud call-গুলো অ্যাকাউন্ট ছাড়াও চলে, তবে সীমিত হারে; `firecrawl-local login` করলে সেগুলো আপনার অ্যাকাউন্টের হিসেবে ধরা হবে। সবকিছু মেশিনেই আটকে রাখতে চাইলে `FIRECRAWL_CLOUD=off` সেট করে দিন।

---

## Self-hosting

![ওপেন সোর্স বনাম ক্লাউড](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

নিজে চালাতে চাইলে সবচেয়ে সহজ রাস্তা [Firecrawl Local](#firecrawl-local)। নিজস্ব queue, worker, database-সহ গোটা server-টাই সত্যিই লাগলে সেটাও এই repo-তেই আছে, নিজের infrastructure-এ চালানো যাবে। আর কিছুই চালাতে না চাইলে [Firecrawl Cloud](#firecrawl-cloud) আছে, setup ছাড়াই সব ফিচার।

Server চলে Docker Compose দিয়ে, সঙ্গে Redis, PostgreSQL আর একটা browser service। Checkout থেকে প্রথম scrape, পুরো রাস্তাটাই [self-hosting গাইডে](https://docs.firecrawl.dev/contributing/self-host) ধাপে ধাপে দেওয়া আছে।

আপনি যে revision checkout করেছেন, তার service আর setting-এর তালিকা [SELF_HOST.md](SELF_HOST.md)-তে। বড় deployment শুরু করতে পারেন [Kubernetes manifests](examples/kubernetes/cluster-install) বা [Helm chart](examples/kubernetes/firecrawl-helm) দিয়ে। Alexandria চলে Firecrawl Cloud-এ, তাই self-hosted server-এ ওটা পাবেন না।

---

## Contributing

Agent-রা যে infrastructure-এর ওপর দাঁড়িয়ে, সেটা খোলা থাকা উচিত বলেই Firecrawl ওপেন সোর্স। Issue আর pull request দুটোই স্বাগত, শুধু খোলার আগে [অবদান রাখার গাইডটা](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md) একবার পড়ে নিন।

### Contributors

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## License

Project-টা মূলত GNU Affero General Public License v3.0 (AGPL-3.0)-এর আওতায়। SDK-গুলো আর কিছু UI component MIT License-এ। বিস্তারিতের জন্য প্রতিটা directory-র LICENSE ফাইল দেখে নিন।

---

**Scrape করার সময় ওয়েবসাইটের নীতি মেনে চলার দায় পুরোপুরি end user-এর।** প্রযোজ্য privacy policy আর ব্যবহারের শর্ত মেনে চলুন। Default হিসেবে Firecrawl robots.txt-এর নির্দেশ মানে। Firecrawl ব্যবহার করে আপনি এই শর্তগুলো মেনে নিচ্ছেন।

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ উপরে ফিরুন ↑
  </a>
</p>
