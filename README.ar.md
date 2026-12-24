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

**بنية تحتية معرفية تجعل وكلاءك أذكياء.**

يربط Firecrawl وكلاءك بالويب، وبـ [Alexandria](#alexandria)، مكتبتنا لكل شيء آخر. على الويب، يمكن لوكيلك البحث وقراءة أي صفحة والعمل عليها. في Alexandria، يستدعي مقدمي البيانات للإيداعات الحكومية، والسجلات القضائية، والأوراق البحثية، والمزيد، ويحصل على الإجابة من المصدر. إنها مفتاح واحد، ويعمل في الأدوات التي يستخدمها وكلاءك بالفعل.

يمكنك استخدام Firecrawl بثلاث طرق. يحتوي هذا المستودع على كود Firecrawl Local والخادم المستضاف ذاتيًا، إلى جانب SDKs تعمل مع الطرق الثلاثة جميعها.

- **[Firecrawl Local](#firecrawl-local).** ثنائي واحد على جهازك الخاص. Markdown نظيف، وخادم MCP لوكيلك، وواجهة Firecrawl API على localhost.
- **[Firecrawl Cloud](#firecrawl-cloud).** كل ما يفعله Local، على نطاق واسع، دون أي شيء للتشغيل. يضيف Cloud البحث و[Alexandria](https://alexandria.firecrawl.dev).
- **[Self-hosting](#self-hosting).** انشر خادم Firecrawl الكامل من `apps/api` على البنية التحتية الخاصة بك.

جربه الآن، دون تسجيل أو مفتاح API:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_بس.嘿，你，انضم إلى مجموعتنا :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub stars">
</a>

---

## Firecrawl Cloud

يعمل Firecrawl Cloud كل ما يفعله Firecrawl Local على نطاق واسع، دون متصفح أو جهاز خاص بك للعناية به. كما يضيف البحث، و[Alexandria](#alexandria)، وInteract، وAgent، جميعها من خلال واجهة API واحدة.

- **يعمل على الويب الحقيقي.** يتعامل مع الصفحات الغنية بـ JavaScript والتطبيقات الديناميكية.
- **سريع.** مبني لوكلاء الذكاء الاصطناعي في الوقت الفعلي.
- **من المصدر.** مع [Alexandria](#alexandria)، يستدعي وكيلك مقدمي البيانات للإيداعات الحكومية، والسجلات القضائية، والأوراق البحثية، والمزيد.
- **Markdown نظيف أو بيانات مهيكلة.** بالإضافة إلى لقطات الشاشة والمزيد، بحيث يقضي وكلاء الذكاء الاصطناعي لديك رموزًا أقل.

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) يعمل دون مفتاح API أو تسجيل عبر MCP و CLI و API، بحد أقصى لكل عنوان IP في اليوم. يضيف الحساب المجاني 1,000 رصيد في الشهر. للحصول على مفتاح API، سجل في [firecrawl.dev](https://firecrawl.dev) وجربه في [playground](https://firecrawl.dev/playground).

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

###Scraper

احصل على Markdown نظيف، و JSON مهيكّل، ولقطات شاشة، والمزيد من أي صفحة.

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

### التفاعل

اقطف صفحة، ثم تفاعل معها باستخدام مطالبات الذكاء الاصطناعي أو الكود.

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

### الوكيل

صف ما تحتاجه، ووكيل الذكاء الاصطناعي الخاص بنا يبحث ويتنقل ويسترد دون الحاجة إلى عناوين URL.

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

مرر مخططًا للحصول على بيانات مهيكّلة.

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

تغطي [وثائق الوكيل](https://docs.firecrawl.dev/features/agent) عناوين URL البدء، ومستويات الجهد، ونموذج `spark-2`.

### الزحف

ازحف موقعًا بأكمله واحصل على المحتوى من جميع الصفحات.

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

إنه يعيد معرف وظيفة، و[SDKs](#sdks) تستعلم عنه نيابة عنك حتى يكتمل الزحف.

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### الخريطة

اكتشف جميع عناوين URL على موقع الويب فورًا.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Returns URLs ordered by relevance to "pricing"
```

### القطة المجمعة

اقطف عناوين URL عديدة دفعة واحدة.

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

### الإسكندرية

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) هي مكتبة من مقدمي البيانات التي يمكن لوكلائك استدعاؤها. متاحة على Firecrawl Cloud. أفضل إجابة تعيش عادةً في المصدر، مثل إيداعات شركة، أو رأي محكمة، أو ورقة بحثية، أو حالة رحلة مباشرة. لذا يذهب وكيلك إلى المصدر بدلاً من صفحة عنها، وكل إجابة تُظهر من أين جاءت. يدفع لمقدمي البيانات عندما يستخدم الوكلاء بياناتهم. كل ذلك يعمل على حساب Firecrawl ومفتاحه وأرصدتك التي لديك بالفعل. هل تستخدم بالفعل إضافة Firecrawl أو MCP؟ لديك بالفعل Alexandria.

يكتشف وكيلك أداة بيانات، ويتحقق من مدخلاتها وسعرها، ثم يشغلها. الاكتشاف مجاني، وتشغيل الأداة يستخدم الأرصدة المدرجة عليها. ثبتها في وكيل الذكاء الاصطناعي الخاص بك من [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev)، أو راجع [وثائق Alexandria](https://docs.firecrawl.dev/features/alexandria) لاستخدام CLI و MCP و SDK و API. يمكن لـ Firecrawl Local استخدامها بعد تسجيل الدخول باستخدام `firecrawl-local login`.

###-connect وكيل الذكاء الاصطناعي الخاص بك

يعطي Firecrawl CLI وكيل الذكاء الاصطناعي الخاص بك كل أداة Cloud بأمر واحد. إنه يعمل مع [Claude Code](https://claude.ai/code)، و[Antigravity](https://antigravity.google)، و[OpenCode](https://opencode.ai)، والمزيد، لذا أعد تشغيل وكيلك بعد التثبيت.

```bash
npx -y firecrawl-cli@latest init --all --browser
```

أي عميل MCP يمكنه الاتصال بهذا التكوين.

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

يمكن لوكيل الذكاء الاصطناعي تسجيل مستخدمه والحصول على مفتاح API من خلال جلب مهارة الإعداد الأولي.

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

راجع [وثائق Skill و CLI](https://docs.firecrawl.dev/sdks/cli) لكل أمر، و[firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) لـ MCP.

### SDKs

تغطي SDKs كل ميزة من ميزات Firecrawl وتستعلم عن المهام غير المتزامنة نيابة عنك. إنها تعمل مع Firecrawl Cloud، ومع Firecrawl Local بمجرد تعيين عنوان API إلى `http://localhost:3002`.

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

#### لغات أخرى

| اللغة | التثبيت | الدليل |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | `com.firecrawl:firecrawl-java` from Maven Central | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `{:firecrawl, "~> 1.0"}` in `mix.exs` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### التكاملات

**وكلاء وأدوات الذكاء الاصطناعي**
- [Firecrawl Skills Catalog](https://github.com/firecrawl/skills)، مثبتة مع `npx skills add firecrawl/skills`
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

مهارات البناء لتكامل Firecrawl في كود المنتج توجد في هذا المستودع تحت [`skills/`](./skills)، و CI يعكسها في الكتالوج. للمساهمة في مهارة، أرسل مهارات CLI (بما في ذلك مهارات البحث وفهرس المطورين) إلى [`firecrawl/cli`](https://github.com/firecrawl/cli)، ومهارات البناء و SDK إلى مجلد `skills/` في هذا المستودع، ومهارات سير العمل إلى [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows). الكتالوج في [`firecrawl/skills`](https://github.com/firecrawl/skills) للقراءة فقط، لذا لا تفتح PR ضده مباشرة أبدًا.

**المنصات**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[عرض جميع التكاملات →](https://www.firecrawl.dev/integrations)

**تفتقد أداتك المفضلة؟** [افتح مشكلة](https://github.com/firecrawl/firecrawl/issues) وأخبرنا!

### الموارد

- [التوثيق](https://docs.firecrawl.dev)
- [مرجع API](https://docs.firecrawl.dev/api-reference/introduction)
- [Playground](https://firecrawl.dev/playground)
- [سجل التغييرات](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) يقطف ويزحف ويرسم من جهازك الخاص دون قاعدة بيانات أو قائمة أو حاوية، ويصل إلى Firecrawl Cloud عندما يحتاج وكلاء الذكاء الاصطناعي الخاص بك إلى البحث أو Alexandria. يُثبت من crates.io. تحتاج إلى Rust ومترجم C، مما يعني على macOS `xcode-select --install` وعلى Debian أو Ubuntu يعني `build-essential`.

```bash
cargo install firecrawl-local
```

إذا لم يكن لديك Rust، [Firecrawl Cloud](#firecrawl-cloud) يشغل نفس القطة دون أي شيء للبناء ودون تسجيل.

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

اقطف صفحة واطبع markdown الخاص بها.

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

ازحف موقعًا واحفظ ملف markdown واحد لكل صفحة.

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

اذكر كل عنوان URL على موقع.

```bash
firecrawl-local map https://firecrawl.dev
```

الصفحات التي تحتاج إلى JavaScript تعرض في Chrome أو Chromium الموجود بالفعل على جهازك، و PDFs و مستندات Office يتم تحليلها محليًا أيضًا. بدون متصفح، الصفحات الثابتة تعمل仍然، والصفحة التي احتاجت إلى واحد تأتي مع تحذير.

### أضفه إلى وكيل الذكاء الاصطناعي الخاص بك

`init` يجد Claude Code، و Claude Desktop، و Cursor، و Windsurf، و Gemini CLI، و Codex على جهازك ويضيف Firecrawl Local إلى كل واحد كخادم MCP. إنه ينسخ احتياطيًا كل ملف تكوين أولاً، وخادم MCP نفسه يحتاج إلى Node.js 22 أو أحدث.

```bash
firecrawl-local init
```

أعد تشغيل أداة الذكاء الاصطناعي الخاصة بك بعد ذلك. أدوات القطة والزحف والخريطة والقطة المجمعة الخاصة بها تعمل على جهازك، وأدوات Firecrawl الأخرى تذهب إلى Firecrawl Cloud.

### تشغيل Firecrawl API على localhost

`serve` يجيب على Firecrawl v2 API على المنفذ 3002، بحيث يتم تشغيل الكود المكتوب لـ Firecrawl ضده دون تغيير والمسارات المحلية لا تحتاج إلى مفتاح API.

```bash
firecrawl-local serve
```

وجه أي SDK من Firecrawl إليه عن طريق تعيين عنوان API.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

يغطي [README Firecrawl Local](apps/local) كل أمر وخيار، والإعدادات الافتراضية للأمان لـ `serve` وتشغيله في Docker. انتقل إلى [Firecrawl Cloud](#firecrawl-cloud) عندما تحتاج إلى JSON مهيكّل، و Interact، و Agent، أو النطاق الذي يتجاوز جهازًا واحدًا.

---

## ما يعمل أين

| الميزة | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown، HTML، HTML خام والروابط | يضيف JSON مهيكّل، وملخصات، ولقطات شاشة، وإجراءات المتصفح |
| [Crawl](#crawl)، [Map](#map) و [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDFs و مستندات Office | ✅ | ✅، بالإضافة إلى [Parse](https://docs.firecrawl.dev/features/parse) للملفات المحمولة |
| [Search](#search) | من خلال Firecrawl Cloud، دون حاجة إلى حساب | ✅ |
| [Alexandria](#alexandria) | من خلال Firecrawl Cloud بعد `firecrawl-local login` | ✅ |
| [Interact](#interact)، [Agent](#agent) و [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

القطة والزحف والرسم تعمل على جهازك. افتراضيًا، قطة الصفحة الواحدة التي لن تحمّل هناك يتم جلبها من قبل Firecrawl Cloud بدلاً من ذلك وتُعلم `"source": "firecrawl-cloud"` في النتيجة. تعمل تلك النداءات السحابية دون حساب بمعدل محدود، و `firecrawl-local login` ي puts them على حساب Firecrawl الخاص بك. عين `FIRECRAWL_CLOUD=off` للحفاظ على كل شيء على جهازك.

---

## الاستضافة الذاتية

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) هو أسهل طريقة لتشغيل Firecrawl بنفسك. إذا كنت تريد حقًا خادم Firecrawl الكامل مع قوائمه وعماله وقواعد بياناته، فكل شيء لا يزال يعيش في هذا المستودع ويمكنك تشغيله على البنية التحتية الخاصة بك. إذا كنت تفضل عدم تشغيل أي شيء بنفسك، [Firecrawl Cloud](#firecrawl-cloud) يعطيك كل ميزة دون إعداد.

يعمل الخادم مع Docker Compose إلى جانب Redis، و PostgreSQL، وخدمة متصفح، و[دليل الاستضافة الذاتية](https://docs.firecrawl.dev/contributing/self-host) يأخذك من checkout إلى أول قطة لك.

[SELF_HOST.md](SELF_HOST.md) يدرج الخدمات والإعدادات للإصدار الذي قمت بتحديثه، والنشر الأكبر يمكن أن يبدأ من [ manifests Kubernetes](examples/kubernetes/cluster-install) أو [مخطط Helm](examples/kubernetes/firecrawl-helm). يعمل Alexandria على Firecrawl Cloud، لذا لا يتضمن الخادم المستضاف ذاتيًا него.

---

## المساهمة

Firecrawl هو مفتوح المصدر لأن البنية التحتية التي يعتمد عليها الوكلاء يجب أن تكون مفتوحة. المشكلات وطلبات السحب مرحب بها. يرجى قراءة [دليل المساهمة](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md) قبل أن تفتح واحدًا.

### المساهمون

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## الترخيص

هذا المشروع مرخص بشكل أساسي تحت رخصة GNU Affero General Public License v3.0 (AGPL-3.0). SDKs وبعض مكونات UI مرخصة تحت رخصة MIT. راجع ملفات LICENSE في directories محددة للتفاصيل.

---

**إنه من مسؤولية المستخدمين النهائيين احترام سياسات مواقع الويب عند القطة.** يُنصح المستخدمون بالامتثال لسياسات الخصوصية المطبقة وشروط الاستخدام. افتراضيًا، يحترم Firecrawl توجيهات robots.txt. باستخدام Firecrawl، أنت توافق على الامتثال لهذه الشروط.

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ العودة إلى الأعلى ↑
  </a>
</p>