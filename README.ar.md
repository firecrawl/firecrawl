<h3 align="center">
  <a name="readme-top"></a>
  <img
    src="https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/firecrawl_logo.png"
    height="200"
  >
</h3>

<div align="center">
  <a href="https://github.com/firecrawl/firecrawl/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/firecrawl/firecrawl" alt="الرخصة">
  </a>
  <a href="https://pepy.tech/project/firecrawl-py">
    <img src="https://static.pepy.tech/badge/firecrawl-py" alt="التنزيلات">
  </a>
  <a href="https://GitHub.com/firecrawl/firecrawl/graphs/contributors">
    <img src="https://img.shields.io/github/contributors/firecrawl/firecrawl.svg" alt="المساهمون على GitHub">
  </a>
  <a href="https://firecrawl.dev">
    <img src="https://img.shields.io/badge/زر-firecrawl.dev-orange" alt="زر firecrawl.dev">
  </a>
</div>

<div>
  <p align="center">
    <a href="https://twitter.com/firecrawl">
      <img src="https://img.shields.io/badge/Follow%20on%20X-000000?style=for-the-badge&logo=x&logoColor=white" alt="تابع على X" />
    </a>
    <a href="https://www.linkedin.com/company/104100957">
      <img src="https://img.shields.io/badge/Follow%20on%20LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white" alt="تابع على LinkedIn" />
    </a>
    <a href="https://discord.gg/firecrawl">
      <img src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="انضم إلى الديسكورد" />
    </a>
  </p>
</div>

---

# **🔥 Firecrawl**

**بنية معرفية تجعل وكلاءك أذكى.**

يصلك Firecrawl بالوكلاء بالويب، وبـ[Alexandria](#alexandria)، مكتبتنا لكل شيء آخر. على الويب يستطيع الوكيل البحث وقراءة أي صفحة والتصرف عليها. في Alexandria يستدعي مزودي البيانات عن إيداعات الشركات والسجلات القضائية والأوراق البحثية وأكثر، ويأخذ الجواب من المصدر. إنها مفتاح واحد، ويعمل في الأدوات التي يستخدمها وكلاؤك بالفعل.

يمكنك استخدام Firecrawl بثلاث طرق. يحتوي هذا المستودع على شيفرة Firecrawl Local والخادم المستضاف ذاتياً، بالإضافة إلى SDKs تعمل مع الثلاثة.

- **[Firecrawl Local](#firecrawl-local).** برنامج واحد على جهازك. Markdown نظيف، وخادم MCP لوكيلك، وواجهة Firecrawl على localhost.
- **[Firecrawl Cloud](#firecrawl-cloud).** كل ما يفعله Local، على نطاق واسع، دون شيء تشغّله. يضيف Cloud البحث و[Alexandria](https://alexandria.firecrawl.dev).
- **[الاستضافة الذاتية](#self-hosting).** انشر خادم Firecrawl الكامل من `apps/api` على بنية تحتية خاصة بك.

جرّبه الآن، دون تسجيل أو مفتاح API:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_همم. أنت، انضم إلى معلّمي النجوم :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="نجوم GitHub">
</a>

---

## Firecrawl Cloud

يشغّل Firecrawl Cloud كل ما يفعله Firecrawl Local على نطاق واسع، دون متصفح أو جهاز خاص بك ترعاه. كما يضيف البحث و[Alexandria](#alexandria) وInteract وAgent، كل ذلك عبر واجهة واحدة.

- **يعمل على الويب الحقيقي.** يتعامل مع الصفحات كثيفة JavaScript والتطبيقات الديناميكية.
- **سريع.** مبني لوكلاء الذكاء الاصطناعي في الزمن الحقيقي.
- **من المصدر.** مع [Alexandria](#alexandria) يستدعي وكيلك مزودي البيانات عن إيداعات الشركات والسجلات القضائية والأوراق البحثية وأكثر.
- **Markdown نظيف أو بيانات منظمة.** بالإضافة إلى لقطات شاشة وأكثر، لتقضي وكلاء الذكاء أقل التوكنز.

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) يعمل دون مفتاح API أو تسجيل عبر MCP وCLI والواجهة، بحد لكل عنوان IP في اليوم. الحساب المجاني يضيف 1000 رصيد شهرياً. لمفتاح API، سجّل في [firecrawl.dev](https://firecrawl.dev) وجرّبه في [الملعب](https://firecrawl.dev/playground).

### البحث

ابحث في الويب واحصل على المحتوى الكامل للنتائج.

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

احصل على Markdown نظيف وJSON منظم ولقطات شاشة وأكثر من أي صفحة.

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

استخرج صفحة ثم تفاعل معها باستخدام مطالبات الذكاء أو الشيفرة.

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

صف ما تحتاجه، ووكيل الذكاء يبحث ويتنقل ويسترجعه دون حاجة إلى URLs.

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

مرّر مخططاً لتحصل على بيانات منظمة.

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

تغطي [وثائق Agent](https://docs.firecrawl.dev/features/agent) عناوين البداية ومستويات الجهد ونموذج `spark-2`.

### Crawl

ازحف موقعاً كاملاً واحصل على محتوى كل الصفحات.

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

يعيد معرف وظيفة، وتستعلم منه الـ[SDKs](#sdks) نيابة عنك حتى ينتهي الزحف.

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

اكتشف كل URLs في موقع فوراً.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Returns URLs ordered by relevance to "pricing"
```

### Batch Scrape

استخرج عدة URLs دفعة واحدة.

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) هي مكتبة من مزودي البيانات يمكن لوكلاءك استدعاءها. متاحة في Firecrawl Cloud. أفضل جواب يعيش عادة في المصدر، مثل إيداعات شركة أو رأي محكمة أو ورقة بحثية أو حالة رحلة حية. فيذهب وكيلك إلى المصدر بدل صفحة عنه، وكل جواب يوضح من أين جاء. يُدفع لمزودي البيانات عندما يستخدم الوكلاء بياناتهم. كل ذلك يعمل على حساب Firecrawl ومفتاحه وأرصدتك التي لديك بالفعل. هل تستخدم إضافة أو MCP الخاص بـ Firecrawl؟ لديك Alexandria بالفعل.

يكتشف وكيلك أداة بيانات، ويفحص مدخلاتها وسعرها، ثم يشغّلها. الاكتشاف مجاني، وتشغيل الأداة يستهلك الرصيد المدون عليها. ثبّتها في وكيل الذكاء من [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev)، أو راجع [وثائق Alexandria](https://docs.firecrawl.dev/features/alexandria) للاستخدام في CLI وMCP وSDK والواجهة. يستطيع Firecrawl Local استخدامها بعد تسجيل الدخول بـ `firecrawl-local login`.

### وصل وكيل الذكاء الخاص بك

تعطي CLI الخاص بـ Firecrawl وكيل الذكاء كل أدوات Cloud بأمر واحد. تعمل مع [Claude Code](https://claude.ai/code) و[Antigravity](https://antigravity.google) و[OpenCode](https://opencode.ai) وأكثر، أعد تشغيل الوكيل بعد التثبيت.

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

يستطيع وكيل الذكاء تسجيل مستخدمه والحصول على مفتاح API بجلب مهارة التهيئة.

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

راجع [وثائق Skill وCLI](https://docs.firecrawl.dev/sdks/cli) لكل أمر، و[firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) لـ MCP.

### SDKs

تغطي SDKs كل ميزة في Firecrawl وتستعلم من الوظائف غير المتزامنة نيابة عنك. تعمل مع Firecrawl Cloud، ومع Firecrawl Local عندما تضبط عنوان API على `http://localhost:3002`.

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
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [SDK لـ Go](https://docs.firecrawl.dev/sdks/go) |
| Java | `com.firecrawl:firecrawl-java` من Maven Central | [SDK لـ Java](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [SDK لـ Rust](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [SDK لـ Ruby](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [SDK لـ .NET](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [SDK لـ PHP](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `{:firecrawl, "~> 1.0"}` في `mix.exs` | [SDK لـ Elixir](https://docs.firecrawl.dev/sdks/elixir) |

### التكاملات

**وكلاء وأدوات الذكاء**
- [كتالوج مهارات Firecrawl](https://github.com/firecrawl/skills)، يُثبَّت بـ `npx skills add firecrawl/skills`
- [CLI الخاص بـ Firecrawl](https://docs.firecrawl.dev/sdks/cli)
- [MCP الخاص بـ Firecrawl](https://github.com/firecrawl/firecrawl-mcp-server)

مهارات البناء لدمج Firecrawl في شيفرة المنتج تعيش في هذا المستودع تحت [`skills/`](./skills)، ويعكسها CI إلى الكتالوج. للمساهمة بمهارة، أرسل مهارات CLI (بما فيها مهارات البحث وفهرس المطور) إلى [`firecrawl/cli`](https://github.com/firecrawl/cli)، ومهارات البناء وSDK إلى مجلد `skills/` في هذا المستودع، ومهارات سير العمل إلى [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows). الكتالوج في [`firecrawl/skills`](https://github.com/firecrawl/skills) للقراءة فقط، فلا تفتح ضده PR مباشرة أبداً.

**المنصات**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[عرض كل التكاملات ←](https://www.firecrawl.dev/integrations)

**ينقصك أداتك المفضلة؟** [افتح issue](https://github.com/firecrawl/firecrawl/issues) وأخبرنا!

### الموارد

- [الوثائق](https://docs.firecrawl.dev)
- [مرجع API](https://docs.firecrawl.dev/api-reference/introduction)
- [الملعب](https://firecrawl.dev/playground)
- [سجل التغييرات](https://firecrawl.dev/changelog)

---

## Firecrawl Local

يستخرج [Firecrawl Local](apps/local) ويزحف ويخطط من جهازك دون قاعدة بيانات أو طابور أو حاوية، ويصل إلى Firecrawl Cloud عندما يحتاج وكلاء الذكاء البحث أو Alexandria. يُثبَّت من crates.io. تحتاج Rust ومترجم C، وهذا على macOS يعني `xcode-select --install` وعلى Debian أو Ubuntu يعني `build-essential`.

```bash
cargo install firecrawl-local
```

إن لم يكن لديك Rust، يشغّل [Firecrawl Cloud](#firecrawl-cloud) نفس الاستخراج دون شيء يُبنى ودون تسجيل.

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

استخرج صفحة واطبع markdown الخاص بها.

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

ازحف موقعاً واحفظ ملف markdown لكل صفحة.

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

عدد كل URLs في موقع.

```bash
firecrawl-local map https://firecrawl.dev
```

الصفحات التي تحتاج JavaScript تُعرض في Chrome أو Chromium الموجود على جهازك بالفعل، وتُحلَّل ملفات PDF ووثائق Office محلياً أيضاً. بدون متصفح تبقى الصفحات الساكنة تعمل، والصفحة التي احتاجت واحداً تعود مع تحذير.

### أضفه إلى وكيل الذكاء

يجد `init` برنامج Claude Code وClaude Desktop وCursor وWindsurf وGemini CLI وCodex على جهازك ويضيف Firecrawl Local لكل واحد كخادم MCP. ينسخ احتياطياً كل ملف تكوين أولاً، وخادم MCP نفسه يحتاج Node.js 22 أو أحدث.

```bash
firecrawl-local init
```

أعد تشغيل أداة الذكاء بعدها. أدواتها للاستخراج والزحف والتخطيط والاستخراج الدفعي تعمل على جهازك، وأدوات Firecrawl الأخرى تذهب إلى Firecrawl Cloud.

### شغّل واجهة Firecrawl على localhost

يجيب `serve` عن واجهة Firecrawl v2 على المنفذ 3002، لذا الشيفرة المكتوبة لـ Firecrawl تعمل ضده دون تغيير، والمسارات المحلية لا تحتاج مفتاح API.

```bash
firecrawl-local serve
```

وجّه أي SDK لـ Firecrawl إليه بضبط عنوان API.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

يغطي [README الخاص بـ Firecrawl Local](apps/local) كل أمر وخيار، وإعدادات الأمان الافتراضية لـ `serve` وتشغيله في Docker. انتقل إلى [Firecrawl Cloud](#firecrawl-cloud) عندما تحتاج JSON منظماً أو Interact أو Agent أو نطاقاً يتجاوز جهازاً واحداً.

---

## ما يعمل أين

| الميزة | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown وHTML وHTML خام وروابط | يضيف JSON منظماً وملخصات ولقطات وأفعال متصفح |
| [Crawl](#crawl) و[Map](#map) و[Batch Scrape](#batch-scrape) | ✅ | ✅ |
| ملفات PDF ووثائق Office | ✅ | ✅، بالإضافة إلى [Parse](https://docs.firecrawl.dev/features/parse) للملفات المرفوعة |
| [البحث](#search) | عبر Firecrawl Cloud، دون حساب | ✅ |
| [Alexandria](#alexandria) | عبر Firecrawl Cloud بعد `firecrawl-local login` | ✅ |
| [Interact](#interact) و[Agent](#agent) و[Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

الاستخراج والزحف والتخطيط تعمل على جهازك. افتراضياً صفحة واحدة لا تحمّل هناك يجلبها Firecrawl Cloud بدلاً منها وتُعلَّم `"source": "firecrawl-cloud"` في النتيجة. هذه النداءات السحابية تعمل دون حساب بمعدل محدود، و`firecrawl-local login` يضعها على حساب Firecrawl. ضبط `FIRECRAWL_CLOUD=off` يبقّي كل شيء على جهازك.

---

## الاستضافة الذاتية

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) هو أسهل طريقة لتشغيل Firecrawl بنفسك. إن أردت حقاً خادم Firecrawl الكامل مع طوابيره وعماله وقواعد بياناته، فكل ذلك لا يزال يعيش في هذا المستودع ويمكنك تشغيله على بنية تحتية خاصة بك. إن أردت ألا تشغّل شيئاً بنفسك، يعطيك [Firecrawl Cloud](#firecrawl-cloud) كل ميزة دون إعداد.

يعمل الخادم مع Docker Compose بجانب Redis وPostgreSQL وخدمة متصفح، و[دليل الاستضافة الذاتية](https://docs.firecrawl.dev/contributing/self-host) يأخذك من الاستنساخ إلى أول استخراج.

[SELF_HOST.md](SELF_HOST.md) يسرد الخدمات والإعدادات للمراجعة التي فحصتها، والنشر الأكبر يمكن أن يبدأ من [بيانات Kubernetes](examples/kubernetes/cluster-install) أو [مخطط Helm](examples/kubernetes/firecrawl-helm). تعيش Alexandria على Firecrawl Cloud، لذا الخادم المستضاف ذاتياً لا يتضمنها.

---

## المساهمة

Firecrawl مفتوح المصدر لأن البنية التي يعتمد عليها الوكلاء يجب أن تكون مفتوحة. Issues وpull requests مرحب بها. اقرأ [دليل المساهمة](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md) قبل فتح واحد.

### المساهمون

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="مساهمون" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## الرخصة

هذا المشروع مرخّص أساساً تحت GNU Affero General Public License v3.0 (AGPL-3.0). الـ SDKs وبعض مكونات الواجهة مرخّصة تحت رخصة MIT. انظر ملفات LICENSE في مجلدات محددة للتفاصيل.

---

**من مسؤولية مستخدمي النهاية وحدهم احترام سياسات المواقع عند الاستخراج.** يُنصح المستخدمون باتبان سياسات الخصوصية وشروط الاستخدام المطبقة. افتراضياً يحترم Firecrawl توجيهات robots.txt. باستخدامك Firecrawl فأنت توافق على الالتزام بهذه الشروط.

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ العودة للأعلى ↑
  </a>
</p>