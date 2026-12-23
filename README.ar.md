<h3 align="center">
  <a name="readme-top"></a>
  <img
    src="https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/firecrawl_logo.png"
    height="200"
  >
</h3>

<div align="center">
  <a href="https://github.com/firecrawl/firecrawl/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/firecrawl/firecrawl" alt="الترخيص">
  </a>
  <a href="https://pepy.tech/project/firecrawl-py">
    <img src="https://static.pepy.tech/badge/firecrawl-py" alt="التنزيلات">
  </a>
  <a href="https://GitHub.com/firecrawl/firecrawl/graphs/contributors">
    <img src="https://img.shields.io/github/contributors/firecrawl/firecrawl.svg" alt="مساهمو GitHub">
  </a>
  <a href="https://firecrawl.dev">
    <img src="https://img.shields.io/badge/Visit-firecrawl.dev-orange" alt="زر firecrawl.dev">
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
      <img src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="انضم إلى Discord" />
    </a>
  </p>
</div>

---

<p align="center"><strong>English</strong> · <a href="README.ar.md">العربية</a></p>

# **🔥 Firecrawl**

**بنية تحتية معرفية تجعل وكلاءك أذكى.**

يصل Firecrawl وكلاءك بالويب وبـ [Alexandria](#alexandria)، مكتبتنا لكل ما عدا ذلك. على الويب يستطيع وكيلك البحث وقراءة أي صفحة والعمل عليها. في Alexandria يستدعي مزودي بيانات للسجلات الشركاتية والسجلات القضائية وأوراق البحث وأكثر، ويأخذ الجواب من المصدر. مفتاح واحد، ويعمل في الأدوات التي يستخدمها وكلاؤك بالفعل.

يمكنك استخدام Firecrawl بثلاث طرق. هذا المستودع يحمل كود Firecrawl Local والخادم المستضاف ذاتيًا، مع SDKs تعمل في الثلاثة.

- **[Firecrawl Local](#firecrawl-local).** ثنائي واحد على جهازك. Markdown نظيف، وخادم MCP لوكيلك، وواجهة Firecrawl API على localhost.
- **[Firecrawl Cloud](#firecrawl-cloud).** كل ما يفعله Local، على نطاق أوسع، دون شيء تشغّله. يضيف Cloud البحث و[Alexandria](https://alexandria.firecrawl.dev).
- **[Self-hosting](#self-hosting).** انشر خادم Firecrawl الكامل من `apps/api` على بنيتك التحتية.

جرّبه الآن، دون تسجيل أو مفتاح API:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_همسة. hey، أنت، انضم إلى ممتathi النجوم :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="نجوم GitHub">
</a>

---

## Firecrawl Cloud

يشغّل Firecrawl Cloud كل ما يفعله Firecrawl Local على نطاق أوسع، دون متصفح أو جهاز خاص بك ترعاه. ويضيف البحث و[Alexandria](#alexandria) وInteract وAgent، كلها عبر API واحدة.

- **يعمل على الويب الحقيقي.** يتعامل مع الصفحات كثيفة JavaScript والتطبيقات الديناميكية.
- **سريع.** مبني لوكلاء AI في الوقت الحقيقي.
- **من المصدر.** مع [Alexandria](#alexandria) يستدعي وكيلك مزودي بيانات للسجلات الشركاتية والسجلات القضائية وأوراق البحث وأكثر.
- **Markdown نظيف أو بيانات مهيكلة.** إضافة إلى لقطات الشاشة وأكثر، كي تنفق وكلاء AI توكينز أقل.

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) يعمل دون مفتاح API أو تسجيل عبر MCP وCLI وAPI، بحد لكل عنوان IP يوميًا. الحساب المجاني يضيف 1,000 رصيد شهريًا. لمفتاح API، سجّل في [firecrawl.dev](https://firecrawl.dev) وجرّبه في [playground](https://firecrawl.dev/playground).

### Search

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
    "markdown": "حوّل مواقع الويب إلى..."
  },
  {
    "url": "https://docs.firecrawl.dev",
    "title": "وثائق Firecrawl",
    "markdown": "# البدء..."
  }
]
```

### Scrape

احصل على Markdown نظيف وJSON مهيكول ولقطات شاشة وأكثر من أي صفحة.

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

يساعد Firecrawl وكلاء AI على البحث والكسب والتفاعل مع الويب.

## الميزات
- Search: وجد المعلومات عبر الويب
- Scrape: بيانات نظيفة من أي صفحة
- Interact: انقر وتتنقل وشغّل الصفحات
- Agent: جمع بيانات ذاتي
```

### Interact

اكسب صفحة ثم تفاعل معها بموجّهات AI أو كود.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.scrape("https://amazon.com")
scrape_id = result.metadata.scrape_id

app.interact(scrape_id, prompt="ابحث عن 'لوحة مفاتيح ميكانيكية'")
app.interact(scrape_id, prompt="انقر على أول نتيجة")
```

<details>
<summary><b>Node.js / cURL / CLI</b></summary>

**Node.js**
```javascript
import { Firecrawl } from 'firecrawl';

const app = new Firecrawl({apiKey: "fc-YOUR_API_KEY"});

const result = await app.scrape("https://amazon.com");

await app.interact(result.metadata.scrapeId, {
  prompt: "ابحث عن 'لوحة مفاتيح ميكانيكية'"
});
await app.interact(result.metadata.scrapeId, {
  prompt: "انقر على أول نتيجة"
});
```

**cURL**
```bash
# 1. اكسب الصفحة
curl -X POST 'https://api.firecrawl.dev/v2/scrape' \
-H 'Authorization: Bearer ***' \
-H 'Content-Type: application/json' \
-d '{"url": "https://amazon.com"}'

# 2. تفاعل مع الصفحة (استخدم scrapeId من الخطوة 1)
curl -X POST 'https://api.firecrawl.dev/v2/scrape/SCRAPE_ID/interact' \
-H 'Authorization: Bearer ***' \
-H 'Content-Type: application/json' \
-d '{"prompt": "ابحث عن لوحة مفاتيح ميكانيكية"}'
```

**CLI**
```bash
firecrawl scrape https://amazon.com
firecrawl interact exec --prompt "ابحث عن 'لوحة مفاتيح ميكانيكية'"
firecrawl interact exec --prompt "انقر على أول نتيجة"
```
</details>

```json
{
  "success": true,
  "output": "اللوحة متوفرة بـ $100",
  "liveViewUrl": "https://liveview.firecrawl.dev/..."
}
```

### Agent

صف ما تحتاجه، ووكيلنا AI يبحث ويتنقل ويسترجعه دون حاجة إلى URLs.

```bash
curl -X POST 'https://api.firecrawl.dev/v2/agent' \
  -H 'Authorization: Bearer ***' \
  -H 'Content-Type: application/json' \
  -d '{
    "prompt": "اعثر على خطط أسعار Notion"
  }'
```

```json
{
  "success": true,
  "data": {
    "result": "تقدم Notion خطط الأسعار التالية:\n\n1. Free - $0/شهر...\n2. Plus - $10/مقعد/شهر...\n3. Business - $18/مقعد/شهر...",
    "sources": ["https://www.notion.so/pricing"]
  }
}
```

مرّر مخططًا لتحصل على بيانات مهيكلة.

```python
from firecrawl import Firecrawl
from pydantic import BaseModel, Field
from typing import List, Optional

app = Firecrawl(api_key="fc-YOUR_API_KEY")

class Founder(BaseModel):
    name: str = Field(description="الاسم الكامل للمؤسس")
    role: Optional[str] = Field(None, description="الدور أو المنصب")

class FoundersSchema(BaseModel):
    founders: List[Founder] = Field(description="قائمة المؤسسين")

result = app.agent(
    prompt="اعثر على مؤسسي Firecrawl",
    schema=FoundersSchema
)

print(result.data)
```

[وثائق Agent](https://docs.firecrawl.dev/features/agent) تغطي عناوين البدء ومستويات الجهد ونموذج `spark-2`.

### Crawl

اكسب موقع ويب كاملاً واحصل على المحتوى من كل صفحة.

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

يعيد معرّف عمل، و[SDKs](#sdks) تستعلم عنه نيابة عنك حتى ينتهي الكراول.

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

اكتشف كل URLs في موقع ويب فورًا.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# يعيد URLs مرتبة حسب الأهمية لـ "pricing"
```

### Batch Scrape

اكسب عدة URLs دفعة واحدة.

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) مكتبة مزودي بيانات يمكن لوكلاءك استدعاءها. متاحة على Firecrawl Cloud. أفضل جواب عادة يعيش في المصدر، كسجلات شركة أو رأي محكمة أو ورقة بحث أو حالة طيران حية. فيذهب وكيلك إلى المصدر بدل صفحة عنه، وكل جواب يبيّن من أين جاء. مزودو البيانات يُدفعون عندما يستخدم الوكلاء بياناتهم. كل ذلك على حساب Firecrawl ومفتاحه وأرصدتك التي لديك بالفعل. هل تستخدم إضافة أو MCP لـ Firecrawl؟ لديك Alexandria بالفعل.

يكتشف وكيلك أداة بيانات، ويتحقق من مدخلاتها وسعرها، ثم يشغّلها. الاكتشاف مجاني، وتشغيل الأداة يستخدم الأرصد المذكورة عليها. ثبّتها في وكيل AI من [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev)، أو راجع [وثائق Alexandria](https://docs.firecrawl.dev/features/alexandria) لاستخدام CLI وMCP وSDK وAPI. يستطيع Firecrawl Local استخدامها بعد تسجيل الدخول بـ `firecrawl-local login`.

### صِل وكيل AI الخاص بك

تعطي CLI الخاصة بـ Firecrawl وكيل AI كل أدوات Cloud بأمر واحد. تعمل مع [Claude Code](https://claude.ai/code) و[Antigravity](https://antigravity.google) و[OpenCode](https://opencode.ai) وأكثر، لذا أعد تشغيل وكيلك بعد التثبيت.

```bash
npx -y firecrawl-cli@latest init --all --browser
```

أي عميل MCP يمكنه الاتصال بهذا الإعداد.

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

يستطيع وكيل AI تسجيل مستخدمه والحصول على مفتاح API بجلب مهارة التهيئة.

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

راجع [وثائق Skill وCLI](https://docs.firecrawl.dev/sdks/cli) لكل أمر، و[firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) لـ MCP.

### SDKs

تغطي SDKs كل ميزة في Firecrawl وتستعلم عن الأعمال غير المتزامنة نيابة عنك. تعمل مع Firecrawl Cloud، ومع Firecrawl Local بعد ضبط عنوان API على `http://localhost:3002`.

#### Python

```bash
pip install firecrawl
```

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

# اكسب URL واحد
doc = app.scrape("https://firecrawl.dev", formats=["markdown"])
print(doc.markdown)

# استخدم Agent لجمع بيانات ذاتي
result = app.agent(prompt="اعثر على مؤسسي Stripe")
print(result.data)

# اكسب موقعًا (ينتظر الإكمال تلقائيًا)
docs = app.crawl("https://docs.firecrawl.dev", limit=50)
for doc in docs.data:
    print(doc.metadata.source_url, doc.markdown[:100])

# ابحث في الويب
results = app.search("أفضل أدوات بيانات AI 2024", limit=10)
print(results)
```

#### Node.js

```bash
npm install firecrawl
```

```javascript
import { Firecrawl } from 'firecrawl';

const app = new Firecrawl({ apiKey: 'fc-YOUR_API_KEY' });

// اكسب URL واحد
const doc = await app.scrape('https://firecrawl.dev', { formats: ['markdown'] });
console.log(doc.markdown);

// استخدم Agent لجمع بيانات ذاتي
const result = await app.agent({ prompt: 'اعثر على مؤسسي Stripe' });
console.log(result.data);

// اكسب موقعًا (ينتظر الإكمال تلقائيًا)
const docs = await app.crawl('https://docs.firecrawl.dev', { limit: 50 });
docs.data.forEach(doc => {
    console.log(doc.metadata.sourceURL, doc.markdown.substring(0, 100));
});

// ابحث في الويب
const results = await app.search('أفضل أدوات بيانات AI 2024', { limit: 10 });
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

**وكلاء وأدوات AI**
- [كتالوج مهارات Firecrawl](https://github.com/firecrawl/skills)، يُثبَّت بـ `npx skills add firecrawl/skills`
- [CLI لـ Firecrawl](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

مهارات البناء لدمج Firecrawl في كود المنتج تعيش في هذا المستودع تحت [`skills/`](./skills)، وCI يعكسها إلى الكتالوج. للمساهمة بمهارة، أرسل مهارات CLI (بما فيها مهارات البحث وفهرس المطورين) إلى [`firecrawl/cli`](https://github.com/firecrawl/cli)، ومهارات البناء وSDK إلى مجلد `skills/` في هذا المستودع، ومهارات سير العمل إلى [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows). الكتالوج في [`firecrawl/skills`](https://github.com/firecrawl/skills) للقراءة فقط، فلا تفتح PR ضده مباشرة أبدًا.

**منصات**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[عرض كل التكاملات ←](https://www.firecrawl.dev/integrations)

**تنقصك أداتك المفضلة؟** [افتح issue](https://github.com/firecrawl/firecrawl/issues) وأخبرنا!

### الموارد

- [الوثائق](https://docs.firecrawl.dev)
- [مرجع API](https://docs.firecrawl.dev/api-reference/introduction)
- [Playground](https://firecrawl.dev/playground)
- [Changelog](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) يكسب ويكراول ويخطط من جهازك دون قاعدة بيانات أو طابور أو حاوية، ويصل إلى Firecrawl Cloud عندما تحتاج وكلاءك البحث أو Alexandria. يُثبَّت من crates.io. تحتاج Rust ومترجم C، وعلى macOS يعني `xcode-select --install` وعلى Debian أو Ubuntu يعني `build-essential`.

```bash
cargo install firecrawl-local
```

إن لم يكن لديك Rust، [Firecrawl Cloud](#firecrawl-cloud) يشغّل نفس الكسب دون شيء يُبنى ودون تسجيل.

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

اكسب صفحة واطبع markdown الخاص بها.

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

اكسب موقعًا واحفظ ملف markdown لكل صفحة.

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

اسرد كل URLs في موقع.

```bash
firecrawl-local map https://firecrawl.dev
```

الصفحات التي تحتاج JavaScript تُرسم في Chrome أو Chromium الموجود على جهازك بالفعل، وPDF ومستندات Office تُفسَّر محليًا أيضًا. دون متصفح، الصفحات الثابتة تعمل، والصفحة التي تحتاج متصفحًا تعود مع تحذير.

### أضفه إلى وكيل AI

يوجد `init` لـ Claude Code وClaude Desktop وCursor وWindsurf وGemini CLI وCodex على جهازك ويضيف Firecrawl Local إلى كل منها كخادم MCP. ينسخ احتياطيًا كل ملف إعداد أولًا، وخادم MCP نفسه يحتاج Node.js 22 أو أحدث.

```bash
firecrawl-local init
```

أعد تشغيل أدات AI بعدها. أدوات الكسب والكراول والتخطيط والكسب الدفعي تعمل على جهازك، وأدوات Firecrawl الأخرى تذهب إلى Firecrawl Cloud.

### شغّل Firecrawl API على localhost

يجيب `serve` عن Firecrawl v2 API على المنفذ 3002، لذا الكود المكتوب لـ Firecrawl يعمل ضده دون تغيير، والمسارات المحلية لا تحتاج مفتاح API.

```bash
firecrawl-local serve
```

وجّه أي SDK لـ Firecrawl إليه بضبط عنوان API.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

[README لـ Firecrawl Local](apps/local) يغطي كل أمر وخيار، وإعدادات الأمان الافتراضية لـ `serve` وتشغيله في Docker. انتقل إلى [Firecrawl Cloud](#firecrawl-cloud) عندما تحتاج JSON مهيكولًا أو Interact أو Agent أو نطاقًا يتجاوز جهازًا واحدًا.

---

## ماذا يعمل أين

| الميزة | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown وHTML وHTML خام وروابط | يضيف JSON مهيكولًا وملخصات ولقطات شاشة وأفعال متصفح |
| [Crawl](#crawl)، [Map](#map) و[Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDF ومستندات Office | ✅ | ✅، إضافة إلى [Parse](https://docs.firecrawl.dev/features/parse) للملفات المرفوعة |
| [Search](#search) | عبر Firecrawl Cloud، دون حساب | ✅ |
| [Alexandria](#alexandria) | عبر Firecrawl Cloud بعد `firecrawl-local login` | ✅ |
| [Interact](#interact)، [Agent](#agent) و[Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

الكسب والكراول والتخطيط تعمل على جهازك. افتراضيًا الكسب الفردي لصفحة لا تحمّل هناك تجلبه Firecrawl Cloud بدلًا منه ويوسم `"source": "firecrawl-cloud"` في النتيجة. تلك النداءات لـ Cloud تعمل دون حساب بمعدل محدود، و`firecrawl-local login` يضعها على حسابك في Firecrawl. اضبط `FIRECRAWL_CLOUD=off` لإبقاء كل شيء على جهازك.

---

## الاستضافة الذاتية

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) هو أسهل طريقة لتشغيل Firecrawl بنفسك. إن أردت فعلًا خادم Firecrawl الكامل بطوابيره وعماله وقواعد بياناته، فكلها ما زالت في هذا المستودع ويمكنك تشغيلها على بنيتك التحتية. إن كنت تفضّل عدم تشغيل شيء بنفسك، [Firecrawl Cloud](#firecrawl-cloud) يعطيك كل ميزة دون إعداد.

يعمل الخادم مع Docker Compose بجوار Redis وPostgreSQL وخدمة متصفح، و[دليل الاستضافة الذاتية](https://docs.firecrawl.dev/contributing/self-host) يأخذك من الاستنساخ إلى أول كسب.

[SELF_HOST.md](SELF_HOST.md) يسرد الخدمات والإعدادات للنسخة التي استنسخيتها، والنشر الأكبر يمكنه البدء من [بيانات Kubernetes](examples/kubernetes/cluster-install) أو [مخطط Helm](examples/kubernetes/firecrawl-helm). تعمل Alexandria على Firecrawl Cloud، لذا الخادم المستضاف ذاتيًا لا يتضمنها.

---

## المساهمة

Firecrawl مفتوح المصدر لأن البنية التي يعتمد عليها الوكلاء ينبغي أن تكون مفتوحة. الissues وpull requests مرحّب بها. يرجى قراءة [دليل المساهمة](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md) قبل فتح واحد.

### المساهمون

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="المساهمون" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## الترخيص

هذا المشروع مرخّص أساسًا تحت GNU Affero General Public License v3.0 (AGPL-3.0). الـ SDKs وبعض مكونات الUI مرخّصة تحت MIT. راجع ملفات LICENSE في مجلدات محددة للتفاصيل.

---

**من مسؤولية المستخدمين النهائي وحدهم احترام سياسات مواقع الويب عند الكسب.** يُنصح المستخدمون بالالتزام بسياسات الخصوصية وشروط الاستخدام المطبقة. افتراضيًا يحترم Firecrawl توجيهات robots.txt. باستخدامك Firecrawl فأنت توافق على الالتزام بهذه الشروط.

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ العودة إلى الأعلى ↑
  </a>
</p>