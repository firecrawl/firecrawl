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

**بنية معرفية لجعل وكلائك أذكى.**

Firecrawl يربط وكلائك بالويب، وبـ [Alexandria](#alexandria)، مكتبتنا لكل شيء آخر. على الويب، يمكن لوكيلك البحث، وقراءة أي صفحة والعمل عليها. في Alexandria، يستدعي موفري البيانات للحصول على إيداعات الشركات، وسجلات المحاكم، والأوراق البحثية والمزيد، ويحصل على الإجابة من المصدر. إنه مفتاح واحد، ويعمل في الأدوات التي يستخدمها وكلائك بالفعل.

يمكنك استخدام Firecrawl بثلاث طرق. يحتوي هذا المستودع على الكود لـ Firecrawl Local والخادم المستضاف ذاتياً، إلى جانب حزم SDK التي تعمل مع جميع الثلاثة.

- **[Firecrawl Local](#firecrawl-local).** ملف تنفيذي واحد على جهازك. Markdown نظيف، خادم MCP لوكيلك، وواجهة API لـ Firecrawl على localhost.
- **[Firecrawl Cloud](#firecrawl-cloud).** كل ما يفعله Local، على نطاق واسع، دون تشغيل أي شيء. Cloud يضيف البحث و [Alexandria](https://alexandria.firecrawl.dev).
- **[الاستضافة الذاتية](#self-hosting).** نشر خادم Firecrawl الكامل من `apps/api` على بنيتك التحتية الخاصة.

جرّبه الآن، دون تسجيل أو مفتاح API:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_مرحباً، انضم إلى نجومنا :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub stars">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud يشغّل كل ما يفعله Firecrawl Local على نطاق واسع، دون متصفح أو جهاز خاص بك للعناية به. كما يضيف البحث و [Alexandria](#alexandria) و Interact و Agent، كل ذلك من خلال API واحد.

- **يعمل على الويب الحقيقي.** يعالج الصفحات المعتمدة على JavaScript والتطبيقات الديناميكية.
- **سريع.** مصمم لوكلاء AI في الوقت الفعلي.
- **من المصدر.** مع [Alexandria](#alexandria)، يطلب وكيلك من موفري البيانات إيداعات الشركات، وسجلات المحاكم، والأوراق البحثية والمزيد.
- **Markdown نظيف أو بيانات منظمة.** بالإضافة إلى لقطات الشاشة والمزيد، حتى ينفق وكلاء AI الخاص بك رموزاً أقل.

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) يعمل دون مفتاح API أو تسجيل عبر MCP و CLI و API، مع حد أقصى لكل عنوان IP يومياً. الحساب المجاني يضيف 1,000 رصيد شهرياً. للحصول على مفتاح API، سجّل في [firecrawl.dev](https://firecrawl.dev) وجربه في [playground](https://firecrawl.dev/playground).

### البحث

ابحث في الويب واحصل على المحتوى الكامل من النتائج.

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

### Scraping

احصل على Markdown نظيف، أو JSON منظم، أو لقطات شاشة والمزيد من أي صفحة.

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

قم بـ scraping لصفحة، ثم تفاعل معها باستخدام prompts AI أو كود.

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

صف ما تحتاجه، وسيبحث وكيلنا AI ويتنقل ويسترجعه دون الحاجة إلى URLs.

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

مرّر schema للحصول على بيانات منظمة.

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

تغطي [توثيق Agent](https://docs.firecrawl.dev/features/agent) URLs البداية ومستويات الجهد ونموذج `spark-2`.

### Crawl

قم بـ crawl لموقع ويب كامل واحصل على المحتوى من جميع الصفحات.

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

يعيد job ID، وتقوم [حزم SDK](#sdks) بالاستعلام عنه حتى اكتمال الـ crawl.

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

اكتشف جميع URLs على موقع ويب فوراً.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Returns URLs ordered by relevance to "pricing"
```

### Batch Scrape

قم بـ scrape للعديد من URLs في وقت واحد.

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) هي مكتبة من موفري البيانات التي يمكن لوكائك استدعاؤها. متاحة على Firecrawl Cloud. أفضل إجابة عادةً تأتي من المصدر، مثل إيداعات شركة، أو رأي محكمة، أو ورقة بحثية، أو حالة رحلة مباشرة. لذلك يذهب وكيلك إلى المصدر بدلاً من صفحة حوله، وكل إجابة تُظهر من أين جاءت. يُدفع لموفري البيانات عندما يستخدم الوكلاء بياناتهم. كل ذلك يعمل على حساب Firecrawl ومفتاحه والرصيد الذي لديك بالفعل. تستخدم بالفعل plugin Firecrawl أو MCP؟ لديك بالفعل Alexandria.

يكتشف وكيلك أداة بيانات، ويتحقق من مدخلاتها وسعرها، ثم يشغّلها. الاكتشاف مجاني، وتشغيل أداة يستخدم الرصيد المُدرج فيها. ثبّتها في وكيل AI الخاص بك من [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev)، أو راجع [توثيق Alexandria](https://docs.firecrawl.dev/features/alexandria) للاستخدام عبر CLI و MCP و SDK و API. يمكن لـ Firecrawl Local استخدامها بمجرد تسجيل الدخول بـ `firecrawl-local login`.

### Connect your AI agent

CLI الخاص بـ Firecrawl يمنح وكيل AI الخاص بك كل أداة Cloud بأمر واحد. يعمل مع [Claude Code](https://claude.ai/code) و [Antigravity](https://antigravity.google) و [OpenCode](https://opencode.ai) والمزيد، لذا أعد تشغيل وكيلك بعد التثبيت.

```bash
npx -y firecrawl-cli@latest init --all --browser
```

يمكن لأي عميل MCP الاتصال بهذا التكوين.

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

يمكن لوكيل AI تسجيل مستخدمهAndGet مفتاح API بجلب skill التأهيل.

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

راجع [توثيق Skill و CLI](https://docs.firecrawl.dev/sdks/cli) لكل أمر، و [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) لـ MCP.

### SDKs

تغطي حزم SDK كل ميزة في Firecrawl وتستعلم عن المهام غير المتزامنة نيابةً عنك. تعمل مع Firecrawl Cloud، ومع Firecrawl Local بمجرد تعيين URL لـ API إلى `http://localhost:3002`.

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

#### More languages

| Language | Install | Guide |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | `com.firecrawl:firecrawl-java` from Maven Central | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `{:firecrawl, "~> 1.0"}` in `mix.exs` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### Integrations

**AI agents and tools**
- [Firecrawl Skills Catalog](https://github.com/firecrawl/skills)، مثبتة بـ `npx skills add firecrawl/skills`
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

مهارات البناء لدمج Firecrawl في كود المنتج موجودة في هذا المستودع تحت [`skills/`](./skills)، و CI ينسخها إلى الكتالوج. للمساهمة في skill، أرسل CLI skills (بما في ذلك skills البحث وفهرس المطور) إلى [`firecrawl/cli`](https://github.com/firecrawl/cli)، و build و SDK skills إلى مجلد `skills/` في هذا المستودع، و workflow skills إلى [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows). الكتالوج في [`firecrawl/skills`](https://github.com/firecrawl/skills) للقراءة فقط، لذا لا تفتح PR ضده مباشرة.

**Platforms**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[عرض جميع التكاملات →](https://www.firecrawl.dev/integrations)

**Missing your favorite tool?** [فتح issue](https://github.com/firecrawl/firecrawl/issues) وأخبرنا!

### Resources

- [التوثيق](https://docs.firecrawl.dev)
- [مرجع API](https://docs.firecrawl.dev/api-reference/introduction)
- [Playground](https://firecrawl.dev/playground)
- [Changelog](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) performs scraping، crawling and mapping from your own machine without a database، queue or container، and it reaches Firecrawl Cloud when your AI agents need search or Alexandria. It installs from crates.io. You need Rust and a C compiler، which on macOS means `xcode-select --install` and on Debian or Ubuntu means `build-essential`.

```bash
cargo install firecrawl-local
```

If you don't have Rust، [Firecrawl Cloud](#firecrawl-cloud) runs the same scrape with nothing to build and no signup.

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

Scrape a page and print its markdown.

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

Crawl a site and save one markdown file per page.

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

List every URL on a site.

```bash
firecrawl-local map https://firecrawl.dev
```

Pages that need JavaScript render in the Chrome or Chromium already on your machine، and PDFs and Office documents are parsed locally too. Without a browser، static pages still work and a page that needed one comes back with a warning.

### Add it to your AI agent

`init` finds Claude Code، Claude Desktop، Cursor، Windsurf، Gemini CLI and Codex on your machine and adds Firecrawl Local to each one as an MCP server. It backs up every config file first، and the MCP server itself needs Node.js 22 or newer.

```bash
firecrawl-local init
```

Restart your AI tool afterwards. Its scrape، crawl، map and batch scrape tools run on your machine، and the other Firecrawl tools go to Firecrawl Cloud.

### Run the Firecrawl API on localhost

`serve` answers the Firecrawl v2 API on port 3002، so code written for Firecrawl runs against it unchanged and local routes need no API key.

```bash
firecrawl-local serve
```

Point any Firecrawl SDK at it by setting the API URL.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

The [Firecrawl Local README](apps/local) covers every command and option، the security defaults for `serve` and running it in Docker. Move to [Firecrawl Cloud](#firecrawl-cloud) when you need structured JSON، Interact، the Agent or scale beyond one machine.

---

## What runs where

| Feature | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown، HTML، raw HTML and links | Adds structured JSON، summaries، screenshots and browser actions |
| [Crawl](#crawl)، [Map](#map) and [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDFs and Office documents | ✅ | ✅، plus [Parse](https://docs.firecrawl.dev/features/parse) for uploaded files |
| [Search](#search) | Through Firecrawl Cloud، no account needed | ✅ |
| [Alexandria](#alexandria) | Through Firecrawl Cloud after `firecrawl-local login` | ✅ |
| [Interact](#interact)، [Agent](#agent) and [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

Scraping، crawling and mapping run on your machine. By default a single-page scrape that won't load there is fetched by Firecrawl Cloud instead and marked `"source": "firecrawl-cloud"` in the result. Those Cloud calls work without an account at a limited rate، and `firecrawl-local login` puts them on your Firecrawl account. Set `FIRECRAWL_CLOUD=off` to keep everything on your machine.

---

## Self-hosting

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) is the easiest way to run Firecrawl yourself. If you really want the full Firecrawl server with its own queues، workers and databases، all of it still lives in this repo and you can run it on your own infrastructure. If you'd rather not run anything yourself، [Firecrawl Cloud](#firecrawl-cloud) gives you every feature with no setup.

The server runs with Docker Compose alongside Redis، PostgreSQL and a browser service، and the [self-hosting guide](https://docs.firecrawl.dev/contributing/self-host) takes you from checkout to your first scrape.

[SELF_HOST.md](SELF_HOST.md) lists the services and settings for the revision you checked out، and larger deployments can start from the [Kubernetes manifests](examples/kubernetes/cluster-install) or the [Helm chart](examples/kubernetes/firecrawl-helm). Alexandria runs on Firecrawl Cloud، so the self-hosted server does not include it.

---

## Contributing

Firecrawl is open source because the infrastructure agents depend on should be open. Issues and pull requests are welcome. Please read the [Contributing Guide](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md) before you open one.

### Contributors

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl" />
</a>

---

## License

This project is primarily licensed under the GNU Affero General Public License v3.0 (AGPL-3.0). The SDKs and some UI components are licensed under the MIT License. See the LICENSE files in specific directories for details.

---

**It is the sole responsibility of end users to respect websites' policies when scraping.** Users are advised to adhere to applicable privacy policies and terms of use. By default، Firecrawl respects robots.txt directives. By using Firecrawl، you agree to comply with these conditions.

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ Back to Top ↑
  </a>
</p>
EOF
echo "created"