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
    <img src="https://img.shields.io/github/contributors/firecrawl/firecrawl.svg" alt="المساهمون على GitHub">
  </a>
  <a href="https://firecrawl.dev">
    <img src="https://img.shields.io/badge/Visit-firecrawl.dev-orange" alt="زيارة firecrawl.dev">
  </a>
</div>

<div>
  <p align="center">
    <a href="https://twitter.com/firecrawl">
      <img src="https://img.shields.io/badge/Follow%20on%20X-000000?style=for-the-badge&logo=x&logoColor=white" alt="تابعنا على X" />
    </a>
    <a href="https://www.linkedin.com/company/104100957">
      <img src="https://img.shields.io/badge/Follow%20on%20LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white" alt="تابعنا على LinkedIn" />
    </a>
    <a href="https://discord.gg/firecrawl">
      <img src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="انضم إلى مجتمعنا على Discord" />
    </a>
  </p>
</div>

---

# **🔥 Firecrawl**

**بنية تحتية معرفية تجعل وكلاءك أكثر ذكاءً.**

يربط Firecrawl وكلاءك بالويب وبـ [Alexandria](#alexandria)، مكتبتنا لكل ما عدا ذلك. على الويب، يستطيع وكيلك البحث وقراءة أي صفحة والتفاعل معها. وفي Alexandria، يستدعي مزوّدي البيانات للحصول على الإفصاحات الرسمية للشركات وسجلات المحاكم والأوراق البحثية وغيرها، ويتلقى الإجابة من المصدر مباشرة. يكفي مفتاح واحد، وهو يعمل مع الأدوات التي يستخدمها وكلاؤك بالفعل.

يمكنك استخدام Firecrawl بثلاث طرق. يضم هذا المستودع الشيفرة المصدرية لـ Firecrawl Local والخادم المستضاف ذاتيًا، إلى جانب حزم تطوير البرمجيات (SDK) التي تعمل مع الخيارات الثلاثة جميعها.

- **[Firecrawl Local](#firecrawl-local).** ملف تنفيذي واحد على جهازك، ومخرجات Markdown نظيفة، وخادم MCP لوكيلك، وواجهة Firecrawl البرمجية (API) على المضيف المحلي.
- **[Firecrawl Cloud](#firecrawl-cloud).** كل ما يقدمه Local على نطاق واسع، من دون الحاجة إلى تشغيل أي شيء بنفسك. وتضيف الخدمة السحابية ميزتي البحث و[Alexandria](https://alexandria.firecrawl.dev).
- **[الاستضافة الذاتية](#الاستضافة-الذاتية).** انشر خادم Firecrawl الكامل من `apps/api` على بنيتك التحتية الخاصة.

جرّبه الآن، دون تسجيل أو مفتاح API:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_مرحبًا! أضف نجمة إلى المستودع وانضم إلى داعمينا :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="نجوم GitHub">
</a>

---

## Firecrawl Cloud

يتيح Firecrawl Cloud كل ما يقدمه Firecrawl Local على نطاق واسع، من دون الحاجة إلى إدارة متصفح أو جهاز خاص بك. ويضيف أيضًا البحث و[Alexandria](#alexandria) وميزتي Interact وAgent، وكل ذلك عبر واجهة API واحدة.

- **يعمل على الويب الحقيقي.** يتعامل مع الصفحات التي تعتمد بكثافة على JavaScript والتطبيقات الديناميكية.
- **سريع.** صُمّم لوكلاء الذكاء الاصطناعي الذين يعملون في الوقت الفعلي.
- **من المصدر مباشرة.** باستخدام [Alexandria](#alexandria)، يستدعي وكيلك مزوّدي البيانات للحصول على الإفصاحات الرسمية للشركات وسجلات المحاكم والأوراق البحثية وغيرها.
- **Markdown نظيف أو بيانات منظّمة.** بالإضافة إلى لقطات الشاشة وغيرها، حتى يستهلك وكلاء الذكاء الاصطناعي عددًا أقل من الرموز (tokens).

يعمل [Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) دون مفتاح API أو تسجيل عبر MCP وCLI وAPI، ضمن حد يومي لكل عنوان IP. يضيف الحساب المجاني 1,000 رصيد شهريًا. للحصول على مفتاح API، سجّل في [firecrawl.dev](https://firecrawl.dev) وجرّبه في [بيئة التجربة](https://firecrawl.dev/playground).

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

### استخراج البيانات

استخرج Markdown نظيفًا وJSON منظّمًا ولقطات شاشة وغيرها من أي صفحة.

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

يساعد Firecrawl وكلاء الذكاء الاصطناعي على البحث في الويب واستخراج بياناته والتفاعل معه.

## الميزات
- البحث: العثور على معلومات في جميع أنحاء الويب
- استخراج البيانات: بيانات نظيفة من أي صفحة
- التفاعل: النقر والتنقّل والتعامل مع الصفحات
- الوكيل: جمع البيانات بصورة مستقلة
```

### التفاعل

استخرج بيانات صفحة، ثم تفاعل معها باستخدام تعليمات نصية للذكاء الاصطناعي أو شيفرة برمجية.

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
# 1. استخراج بيانات الصفحة
curl -X POST 'https://api.firecrawl.dev/v2/scrape' \
-H 'Authorization: Bearer fc-YOUR_API_KEY' \
-H 'Content-Type: application/json' \
-d '{"url": "https://amazon.com"}'

# 2. التفاعل مع الصفحة (استخدم scrapeId من الخطوة 1)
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

### الوكيل

صف ما تحتاج إليه، وسيتولى وكيل الذكاء الاصطناعي لدينا البحث والتنقّل واسترجاع البيانات، من دون الحاجة إلى عناوين URL.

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

مرّر مخطط بيانات (schema) للحصول على بيانات منظّمة.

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

تتناول [وثائق الوكيل](https://docs.firecrawl.dev/features/agent) عناوين URL للبدء ومستويات الجهد ونموذج `spark-2`.

### الزحف

ازحف إلى موقع ويب كامل واحصل على محتوى جميع صفحاته.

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

تعيد العملية معرّف المهمة، وتستعلم عنه [حزم SDK](#sdks) نيابةً عنك حتى يكتمل الزحف.

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### خريطة الموقع

اكتشف فورًا جميع عناوين URL الخاصة بموقع ويب.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# يعيد عناوين URL مرتبة حسب مدى صلتها بـ "pricing"
```

### استخراج البيانات دفعة واحدة

استخرج البيانات من عناوين URL متعددة في وقت واحد.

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) هي مكتبة لمزوّدي البيانات الذين يمكن لوكلائك استدعاؤهم. وهي متاحة عبر Firecrawl Cloud. غالبًا ما تكون أفضل إجابة في المصدر نفسه، مثل الإفصاحات الرسمية لشركة أو رأي قضائي أو ورقة بحثية أو حالة رحلة جوية في الوقت الفعلي. لذلك يتوجه وكيلك إلى المصدر بدلًا من صفحة تتحدث عنه، وتُبيّن كل إجابة مصدرها. يتقاضى مزوّدو البيانات أجرًا عندما يستخدم الوكلاء بياناتهم. ويعمل كل ذلك باستخدام حساب Firecrawl ومفتاحه وأرصدته الموجودة لديك بالفعل. هل تستخدم إضافة Firecrawl أو MCP بالفعل؟ إذًا لديك Alexandria بالفعل.

يكتشف وكيلك أداة بيانات، ويتحقق من مدخلاتها وتكلفتها، ثم يشغّلها. اكتشاف الأدوات مجاني، ويستهلك تشغيل الأداة عدد الأرصدة المحدد لها. ثبّتها في وكيل الذكاء الاصطناعي الخاص بك من [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev)، أو راجع [وثائق Alexandria](https://docs.firecrawl.dev/features/alexandria) للاستخدام عبر CLI وMCP وSDK وAPI. يستطيع Firecrawl Local استخدامها بعد تسجيل الدخول باستخدام `firecrawl-local login`.

### ربط وكيل الذكاء الاصطناعي

تتيح واجهة سطر الأوامر الخاصة بـ Firecrawl لوكيل الذكاء الاصطناعي جميع الأدوات السحابية بأمر واحد. وهي تعمل مع [Claude Code](https://claude.ai/code) و[Antigravity](https://antigravity.google) و[OpenCode](https://opencode.ai) وغيرها؛ لذا أعد تشغيل وكيلك بعد التثبيت.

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

يمكن لوكيل الذكاء الاصطناعي تسجيل مستخدمه والحصول على مفتاح API بجلب مهارة إعداد الحساب (onboarding).

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

راجع [وثائق المهارات وواجهة سطر الأوامر (CLI)](https://docs.firecrawl.dev/sdks/cli) للاطّلاع على جميع الأوامر، و[firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) لاستخدام MCP.

### SDKs

تغطي حزم SDK جميع ميزات Firecrawl وتستعلم دوريًا عن المهام غير المتزامنة نيابةً عنك. وهي تعمل مع Firecrawl Cloud وكذلك مع Firecrawl Local بمجرد ضبط عنوان URL لواجهة API على `http://localhost:3002`.

#### Python

```bash
pip install firecrawl
```

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

# استخراج بيانات عنوان URL واحد
doc = app.scrape("https://firecrawl.dev", formats=["markdown"])
print(doc.markdown)

# استخدام الوكيل لجمع البيانات بصورة مستقلة
result = app.agent(prompt="Find the founders of Stripe")
print(result.data)

# الزحف إلى موقع ويب (ينتظر اكتمال العملية تلقائيًا)
docs = app.crawl("https://docs.firecrawl.dev", limit=50)
for doc in docs.data:
    print(doc.metadata.source_url, doc.markdown[:100])

# البحث في الويب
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

// استخراج بيانات عنوان URL واحد
const doc = await app.scrape('https://firecrawl.dev', { formats: ['markdown'] });
console.log(doc.markdown);

// استخدام الوكيل لجمع البيانات بصورة مستقلة
const result = await app.agent({ prompt: 'Find the founders of Stripe' });
console.log(result.data);

// الزحف إلى موقع ويب (ينتظر اكتمال العملية تلقائيًا)
const docs = await app.crawl('https://docs.firecrawl.dev', { limit: 50 });
docs.data.forEach(doc => {
    console.log(doc.metadata.sourceURL, doc.markdown.substring(0, 100));
});

// البحث في الويب
const results = await app.search('best AI data tools 2024', { limit: 10 });
results.data.web.forEach(result => {
    console.log(`${result.title}: ${result.url}`);
});
```

#### لغات برمجة أخرى

| اللغة | التثبيت | الدليل |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | `com.firecrawl:firecrawl-java` من Maven Central | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `{:firecrawl, "~> 1.0"}` في `mix.exs` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### التكاملات

**وكلاء الذكاء الاصطناعي وأدواته**
- [دليل مهارات Firecrawl](https://github.com/firecrawl/skills)، يُثبّت باستخدام `npx skills add firecrawl/skills`
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

توجد مهارات البناء اللازمة لدمج Firecrawl في شيفرة المنتجات في هذا المستودع ضمن مجلد [`skills/`](./skills)، وتنسخها منظومة التكامل المستمر إلى دليل المهارات. للمساهمة بمهارة، أرسل مهارات CLI (بما فيها مهارتا البحث وفهرس المطوّرين) إلى [`firecrawl/cli`](https://github.com/firecrawl/cli)، ومهارات البناء وSDK إلى مجلد `skills/` في هذا المستودع، ومهارات سير العمل إلى [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows). دليل المهارات في [`firecrawl/skills`](https://github.com/firecrawl/skills) للقراءة فقط؛ لذا لا تفتح طلب سحب (PR) فيه مباشرةً.

**المنصات**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[عرض جميع التكاملات →](https://www.firecrawl.dev/integrations)

**هل تفتقد أداتك المفضّلة؟** [افتح بلاغًا (issue)](https://github.com/firecrawl/firecrawl/issues) وأخبرنا!

### الموارد

- [التوثيق](https://docs.firecrawl.dev)
- [مرجع API](https://docs.firecrawl.dev/api-reference/introduction)
- [بيئة التجربة](https://firecrawl.dev/playground)
- [سجل التغييرات](https://firecrawl.dev/changelog)

---

## Firecrawl Local

يتيح [Firecrawl Local](apps/local) استخراج البيانات والزحف وإنشاء خرائط المواقع من جهازك، دون قاعدة بيانات أو طابور مهام أو حاوية. ويتصل بـ Firecrawl Cloud عندما يحتاج وكلاء الذكاء الاصطناعي إلى البحث أو Alexandria. يُثبّت من crates.io. تحتاج إلى Rust ومُصرّف للغة C؛ على macOS استخدم `xcode-select --install`، وعلى Debian أو Ubuntu تحتاج إلى `build-essential`.

```bash
cargo install firecrawl-local
```

إذا لم تكن Rust مثبّتة لديك، فإن [Firecrawl Cloud](#firecrawl-cloud) ينفّذ عملية استخراج البيانات نفسها دون الحاجة إلى بناء أي شيء أو التسجيل.

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

استخرج بيانات صفحة واطبع محتواها بصيغة Markdown.

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

ازحف إلى موقع واحفظ ملف Markdown واحدًا لكل صفحة.

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

اعرض جميع عناوين URL في موقع.

```bash
firecrawl-local map https://firecrawl.dev
```

تُعرض الصفحات التي تحتاج إلى JavaScript باستخدام Chrome أو Chromium المثبّت بالفعل على جهازك. وتُحلّل ملفات PDF ومستندات Office محليًا أيضًا. وفي غياب المتصفح، تظل الصفحات الثابتة تعمل، أما الصفحات التي تحتاج إلى متصفح فتعود النتيجة الخاصة بها مصحوبة بتحذير.

### إضافة Firecrawl Local إلى وكيل الذكاء الاصطناعي

يعثر الأمر `init` على Claude Code وClaude Desktop وCursor وWindsurf وGemini CLI وCodex على جهازك ويضيف Firecrawl Local إلى كل منها بصفته خادم MCP. ويحتفظ أولًا بنسخة احتياطية من كل ملف إعدادات، ويتطلب خادم MCP نفسه الإصدار 22 من Node.js أو إصدارًا أحدث.

```bash
firecrawl-local init
```

أعد تشغيل أداة الذكاء الاصطناعي بعد ذلك. تعمل أدوات استخراج البيانات والزحف وإنشاء خرائط المواقع واستخراج البيانات دفعة واحدة على جهازك، بينما تتصل أدوات Firecrawl الأخرى بخدمة Firecrawl Cloud.

### تشغيل واجهة Firecrawl البرمجية على المضيف المحلي

يستجيب الأمر `serve` لطلبات واجهة Firecrawl v2 البرمجية على المنفذ 3002، بحيث تعمل الشيفرة المكتوبة لـ Firecrawl معه دون تغيير، ولا تحتاج المسارات المحلية إلى مفتاح API.

```bash
firecrawl-local serve
```

وجّه أي حزمة SDK من Firecrawl إلى الخادم بتعيين عنوان URL لواجهة API.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

يغطي [ملف README الخاص بـ Firecrawl Local](apps/local) جميع الأوامر والخيارات وإعدادات الأمان الافتراضية للأمر `serve` وطريقة تشغيله في Docker. انتقل إلى [Firecrawl Cloud](#firecrawl-cloud) عندما تحتاج إلى JSON منظّم أو ميزة التفاعل (Interact) أو الوكيل (Agent) أو التوسّع إلى ما يتجاوز جهازًا واحدًا.

---

## أين تعمل كل ميزة

| الميزة | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [استخراج البيانات](#استخراج-البيانات) | Markdown وHTML وHTML الخام والروابط | يضيف JSON منظّمًا وملخصات ولقطات شاشة وإجراءات المتصفح |
| [الزحف](#الزحف) و[خريطة الموقع](#خريطة-الموقع) و[استخراج البيانات دفعة واحدة](#استخراج-البيانات-دفعة-واحدة) | ✅ | ✅ |
| ملفات PDF ومستندات Office | ✅ | ✅، بالإضافة إلى [التحليل (Parse)](https://docs.firecrawl.dev/features/parse) للملفات المرفوعة |
| [البحث](#البحث) | عبر Firecrawl Cloud، دون الحاجة إلى حساب | ✅ |
| [Alexandria](#alexandria) | عبر Firecrawl Cloud بعد تنفيذ `firecrawl-local login` | ✅ |
| [التفاعل](#التفاعل) و[الوكيل](#الوكيل) و[المراقبة](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

تعمل عمليات استخراج البيانات والزحف وإنشاء خرائط المواقع على جهازك. افتراضيًا، إذا تعذّر تحميل صفحة ضمن عملية استخراج بيانات صفحة واحدة محليًا، تُجلب الصفحة بواسطة Firecrawl Cloud وتُوسم النتيجة بـ `"source": "firecrawl-cloud"`. تعمل هذه الطلبات السحابية دون حساب وبمعدل محدود، ويؤدي الأمر `firecrawl-local login` إلى ربطها بحساب Firecrawl الخاص بك. اضبط `FIRECRAWL_CLOUD=off` ليبقى كل شيء على جهازك.

---

## الاستضافة الذاتية

![المصدر المفتوح مقابل السحابة](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) هو أسهل طريقة لتشغيل Firecrawl بنفسك. وإذا كنت تريد خادم Firecrawl الكامل بطوابير المهام والعمليات العاملة وقواعد البيانات الخاصة به، فلا يزال كل ذلك موجودًا في هذا المستودع ويمكنك تشغيله على بنيتك التحتية. أما إذا فضّلت عدم تشغيل أي شيء بنفسك، فيتيح لك [Firecrawl Cloud](#firecrawl-cloud) جميع الميزات دون إعداد مسبق.

يعمل الخادم باستخدام Docker Compose إلى جانب Redis وPostgreSQL وخدمة متصفح. ويرشدك [دليل الاستضافة الذاتية](https://docs.firecrawl.dev/contributing/self-host) من جلب الشيفرة المصدرية إلى أول عملية استخراج بيانات.

يسرد [SELF_HOST.md](SELF_HOST.md) الخدمات والإعدادات الخاصة بالمراجعة التي حصلت عليها من المستودع. ولعمليات النشر الأكبر حجمًا، يمكن البدء باستخدام [ملفات تعريف Kubernetes](examples/kubernetes/cluster-install) أو [مخطط Helm](examples/kubernetes/firecrawl-helm). تعمل Alexandria عبر Firecrawl Cloud، لذا لا يتضمنها الخادم المستضاف ذاتيًا.

---

## المساهمة

Firecrawl مفتوح المصدر لأن البنية التحتية التي يعتمد عليها الوكلاء ينبغي أن تكون مفتوحة. نرحّب بالبلاغات وطلبات السحب. يُرجى قراءة [دليل المساهمة](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md) قبل فتح أيٍّ منها.

### المساهمون

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="المساهمون" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## الترخيص

يخضع هذا المشروع أساسًا لترخيص GNU Affero General Public License v3.0 (AGPL-3.0). وتخضع حزم SDK وبعض مكوّنات واجهة المستخدم لترخيص MIT. راجع ملفات LICENSE في المجلدات المعنية للاطّلاع على التفاصيل.

---

**تقع مسؤولية احترام سياسات المواقع عند استخراج البيانات على عاتق المستخدمين النهائيين وحدهم.** يُنصح المستخدمون بالالتزام بسياسات الخصوصية وشروط الاستخدام المعمول بها. يحترم Firecrawl افتراضيًا توجيهات robots.txt. وباستخدام Firecrawl، فإنك توافق على الالتزام بهذه الشروط.

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ العودة إلى الأعلى ↑
  </a>
</p>
