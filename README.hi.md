<h3 align="center">
  <a name="readme-top"></a>
  <img
    src="https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/firecrawl_logo.png"
    height="200"
  >
</h3>

<div align="center">
  <a href="https://github.com/firecrawl/firecrawl/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/firecrawl/firecrawl" alt="लाइसेंस">
  </a>
  <a href="https://pepy.tech/project/firecrawl-py">
    <img src="https://static.pepy.tech/badge/firecrawl-py" alt="डाउनलोड">
  </a>
  <a href="https://GitHub.com/firecrawl/firecrawl/graphs/contributors">
    <img src="https://img.shields.io/github/contributors/firecrawl/firecrawl.svg" alt="GitHub योगदानकर्ता">
  </a>
  <a href="https://firecrawl.dev">
    <img src="https://img.shields.io/badge/Visit-firecrawl.dev-orange" alt="firecrawl.dev पर जाएँ">
  </a>
</div>

<p align="center"><a href="README.md">English</a> · <strong>हिन्दी</strong></p>

<div>
  <p align="center">
    <a href="https://twitter.com/firecrawl">
      <img src="https://img.shields.io/badge/Follow%20on%20X-000000?style=for-the-badge&logo=x&logoColor=white" alt="X पर फ़ॉलो करें" />
    </a>
    <a href="https://www.linkedin.com/company/104100957">
      <img src="https://img.shields.io/badge/Follow%20on%20LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white" alt="LinkedIn पर फ़ॉलो करें" />
    </a>
    <a href="https://discord.gg/firecrawl">
      <img src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="हमारे Discord से जुड़ें" />
    </a>
  </p>
</div>

---

# **🔥 Firecrawl**

**आपके एजेंट्स को अधिक स्मार्ट बनाने वाला नॉलेज इन्फ्रास्ट्रक्चर।**

Firecrawl आपके एजेंट्स को वेब से और [Alexandria](#alexandria) (बाकी सभी स्रोतों की हमारी लाइब्रेरी) से जोड़ता है। वेब पर आपका एजेंट सर्च कर सकता है, कोई भी पेज पढ़ सकता है और उस पर कार्रवाई कर सकता है। Alexandria में वह कंपनी फाइलिंग्स, कोर्ट रिकॉर्ड्स, रिसर्च पेपर्स आदि के लिए डेटा प्रोवाइडर्स को कॉल करता है और सीधे स्रोत से उत्तर प्राप्त करता है। एक ही की (key) से यह उन सभी टूल्स में काम करता है जिनका उपयोग आपके एजेंट्स पहले से कर रहे हैं।

आप Firecrawl का उपयोग तीन तरीकों से कर सकते हैं। इस रिपॉजिटरी में Firecrawl Local और सेल्फ-होस्टेड सर्वर का कोड शामिल है, साथ ही ऐसे SDKs भी हैं जो तीनों के साथ काम करते हैं।

- **[Firecrawl Local](#firecrawl-local)।** आपकी अपनी मशीन पर एक सिंगल बाइनरी। स्वच्छ Markdown, आपके एजेंट के लिए एक MCP सर्वर, और localhost पर Firecrawl API।
- **[Firecrawl Cloud](#firecrawl-cloud)।** Local की हर सुविधा बड़े पैमाने पर, बिना कुछ खुद चलाए। Cloud इसमें सर्च और [Alexandria](https://alexandria.firecrawl.dev) जोड़ता है।
- **[Self-hosting](#self-hosting)।** अपने स्वयं के इन्फ्रास्ट्रक्चर पर `apps/api` से पूरा Firecrawl सर्वर डिप्लॉय करें।

बिना साइनअप या API की के अभी आज़माएँ:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_अरे, ज़रा सुनिए — हमारे स्टारगेज़र्स में शामिल हो जाइए :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub स्टार्स">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud वे सभी काम बड़े पैमाने पर चलाता है जो Firecrawl Local करता है, और इसके लिए आपको अपने किसी ब्राउज़र या मशीन का प्रबंधन नहीं करना पड़ता। यह एक ही API के ज़रिए सर्च, [Alexandria](#alexandria), Interact और Agent भी जोड़ता है।

- **असली वेब पर काम करता है।** JavaScript-हेवी पेजों और डायनामिक ऐप्स को संभालता है।
- **तेज़।** रियल-टाइम AI एजेंट्स के लिए बनाया गया।
- **सीधे स्रोत से।** [Alexandria](#alexandria) के साथ आपका एजेंट कंपनी फाइलिंग्स, कोर्ट रिकॉर्ड्स, रिसर्च पेपर्स आदि के लिए डेटा प्रोवाइडर्स को कॉल करता है।
- **स्वच्छ Markdown या स्ट्रक्चर्ड डेटा।** साथ ही स्क्रीनशॉट और बहुत कुछ, ताकि आपके AI एजेंट्स कम टोकन खर्च करें।

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) MCP, CLI और API में बिना किसी API की या साइनअप के काम करता है, जिसकी सीमा प्रति IP एड्रेस प्रति दिन तय होती है। एक मुफ़्त अकाउंट में हर महीने 1,000 क्रेडिट्स मिलते हैं। API की के लिए [firecrawl.dev](https://firecrawl.dev) पर साइन अप करें और इसे [प्लेग्राउंड](https://firecrawl.dev/playground) में आज़माएँ।

### Search

वेब पर खोजें और परिणामों की पूरी सामग्री प्राप्त करें।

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

किसी भी पेज से स्वच्छ Markdown, स्ट्रक्चर्ड JSON, स्क्रीनशॉट और बहुत कुछ प्राप्त करें।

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

किसी पेज को स्क्रैप करें, और फिर AI प्रॉम्प्ट्स या कोड के ज़रिए उसके साथ इंटरैक्ट करें।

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

बताएँ कि आपको क्या चाहिए, और हमारा AI एजेंट बिना किसी URL की आवश्यकता के खुद खोजता है, नेविगेट करता है और जानकारी निकालता है।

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

स्ट्रक्चर्ड डेटा वापस पाने के लिए एक स्कीमा पास करें।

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

[Agent डॉक्यूमेंटेशन](https://docs.firecrawl.dev/features/agent) में शुरुआती URLs, एफर्ट लेवल्स और `spark-2` मॉडल के बारे में बताया गया है।

### Crawl

पूरी वेबसाइट को क्रॉल करें और सभी पेजों से सामग्री प्राप्त करें।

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

यह एक जॉब ID लौटाता है, और [SDKs](#sdks) क्रॉल पूरा होने तक आपकी ओर से इसे पोल करते हैं।

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

किसी वेबसाइट के सभी URLs को तुरंत खोजें।

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Returns URLs ordered by relevance to "pricing"
```

### Batch Scrape

एक साथ कई URLs को स्क्रैप करें।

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) डेटा प्रोवाइडर्स की एक लाइब्रेरी है जिसे आपके एजेंट्स कॉल कर सकते हैं। यह Firecrawl Cloud पर उपलब्ध है। सबसे सटीक उत्तर आमतौर पर सीधे स्रोत पर होता है—जैसे किसी कंपनी की फाइलिंग्स, किसी अदालत का निर्णय, कोई रिसर्च पेपर या किसी फ़्लाइट की लाइव स्थिति। इसलिए आपका एजेंट उसके बारे में लिखे किसी पेज के बजाय सीधे स्रोत तक जाता है, और हर उत्तर के साथ उसका स्रोत भी दिखाता है। जब एजेंट्स डेटा प्रोवाइडर्स के डेटा का उपयोग करते हैं, तो प्रोवाइडर्स को भुगतान मिलता है। यह सब आपके मौजूदा Firecrawl अकाउंट, की और क्रेडिट्स पर चलता है। क्या आप पहले से Firecrawl प्लगइन या MCP का उपयोग कर रहे हैं? तो आपके पास Alexandria पहले से मौजूद है।

आपका एजेंट डेटा टूल खोजता है, उसके इनपुट और कीमत की जाँच करता है, और फिर उसे चलाता है। टूल खोजना मुफ़्त है, और टूल चलाने पर उस पर सूचीबद्ध क्रेडिट्स खर्च होते हैं। इसे [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev) से अपने AI एजेंट में इंस्टॉल करें, या CLI, MCP, SDK और API उपयोग के लिए [Alexandria डॉक्यूमेंटेशन](https://docs.firecrawl.dev/features/alexandria) देखें। `firecrawl-local login` से साइन इन करने के बाद Firecrawl Local में Alexandria का उपयोग किया जा सकता है।

<a name="connect-your-ai-agent"></a>
### अपने AI एजेंट को कनेक्ट करें

Firecrawl CLI एक ही कमांड से आपके AI एजेंट को हर Cloud टूल उपलब्ध कराता है। यह [Claude Code](https://claude.ai/code), [Antigravity](https://antigravity.google), [OpenCode](https://opencode.ai) आदि के साथ काम करता है, इसलिए इंस्टॉल करने के बाद अपने एजेंट को रीस्टार्ट करें।

```bash
npx -y firecrawl-cli@latest init --all --browser
```

कोई भी MCP क्लाइंट इस कॉन्फ़िग के साथ कनेक्ट हो सकता है।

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

कोई AI एजेंट ऑनबोर्डिंग स्किल को फ़ेच करके अपने यूज़र का साइन अप कर सकता है और API की प्राप्त कर सकता है।

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

सभी कमांड्स के लिए [Skill और CLI डॉक्यूमेंटेशन](https://docs.firecrawl.dev/sdks/cli) और MCP के लिए [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) देखें।

### SDKs

SDKs Firecrawl की हर सुविधा को कवर करते हैं और आपके लिए असिंक जॉब्स को पोल करते हैं। ये Firecrawl Cloud के साथ काम करते हैं, और API URL को `http://localhost:3002` पर सेट करने के बाद Firecrawl Local के साथ भी काम करते हैं।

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

<a name="more-languages"></a>
#### अन्य भाषाएँ

| भाषा | इंस्टॉल | गाइड |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | Maven Central से `com.firecrawl:firecrawl-java` | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `mix.exs` में `{:firecrawl, "~> 1.0"}` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

<a name="integrations"></a>
### इंटीग्रेशन

**AI एजेंट्स और टूल्स**
- [Firecrawl Skills Catalog](https://github.com/firecrawl/skills), जिसे `npx skills add firecrawl/skills` से इंस्टॉल किया जाता है
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

प्रोडक्ट कोड में Firecrawl को इंटीग्रेट करने वाली बिल्ड स्किल्स इस रिपॉजिटरी में [`skills/`](./skills) के अंतर्गत रखी गई हैं, और CI उन्हें कैटलॉग में मिरर करता है। कोई स्किल योगदान करने के लिए, CLI स्किल्स (रिसर्च और डेवलपर इंडेक्स स्किल्स सहित) को [`firecrawl/cli`](https://github.com/firecrawl/cli) में, बिल्ड और SDK स्किल्स को इस रिपॉजिटरी के `skills/` फ़ोल्डर में, और वर्कफ़्लो स्किल्स को [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows) में भेजें। [`firecrawl/skills`](https://github.com/firecrawl/skills) का कैटलॉग रीड-ओनली है, इसलिए उस पर सीधे कभी PR न खोलें।

**प्लेटफ़ॉर्म**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[सभी इंटीग्रेशन देखें →](https://www.firecrawl.dev/integrations)

**आपका पसंदीदा टूल नहीं मिला?** [एक इश्यू खोलें](https://github.com/firecrawl/firecrawl/issues) और हमें बताएँ!

<a name="resources"></a>
### संसाधन

- [डॉक्यूमेंटेशन](https://docs.firecrawl.dev)
- [API रेफ़रेंस](https://docs.firecrawl.dev/api-reference/introduction)
- [प्लेग्राउंड](https://firecrawl.dev/playground)
- [चेंजलॉग](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) बिना किसी डेटाबेस, क्यू या कंटेनर के सीधे आपकी अपनी मशीन से स्क्रैप, क्रॉल और मैप करता है, और जब आपके AI एजेंट्स को सर्च या Alexandria की ज़रूरत होती है तो यह Firecrawl Cloud से जुड़ता है। यह crates.io से इंस्टॉल होता है। इसके लिए आपको Rust और एक C कंपाइलर चाहिए—macOS पर इसका अर्थ `xcode-select --install` है और Debian या Ubuntu पर `build-essential`।

```bash
cargo install firecrawl-local
```

यदि आपके पास Rust नहीं है, तो [Firecrawl Cloud](#firecrawl-cloud) बिना कुछ बिल्ड किए और बिना साइनअप के वही स्क्रैप चलाता है।

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

किसी पेज को स्क्रैप करें और उसका Markdown प्रिंट करें।

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

किसी साइट को क्रॉल करें और हर पेज के लिए एक Markdown फ़ाइल सहेजें।

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

किसी साइट के सभी URLs की सूची बनाएँ।

```bash
firecrawl-local map https://firecrawl.dev
```

जिन पेजों को JavaScript की ज़रूरत होती है वे आपकी मशीन पर पहले से मौजूद Chrome या Chromium में रेंडर होते हैं, और PDF तथा Office डॉक्यूमेंट्स भी लोकल रूप से पार्स किए जाते हैं। ब्राउज़र के बिना भी स्टैटिक पेज काम करते हैं, और जिस पेज को ब्राउज़र की ज़रूरत हो वह चेतावनी (warning) के साथ वापस आता है।

<a name="add-it-to-your-ai-agent"></a>
### इसे अपने AI एजेंट में जोड़ें

`init` आपकी मशीन पर Claude Code, Claude Desktop, Cursor, Windsurf, Gemini CLI और Codex को ढूँढता है और हर एक में Firecrawl Local को MCP सर्वर के रूप में जोड़ देता है। यह पहले हर कॉन्फ़िग फ़ाइल का बैकअप लेता है, और MCP सर्वर के लिए Node.js 22 या उससे नया वर्ज़न आवश्यक है।

```bash
firecrawl-local init
```

इसके बाद अपने AI टूल को रीस्टार्ट करें। इसके scrape, crawl, map और batch scrape टूल्स आपकी मशीन पर चलते हैं, और अन्य Firecrawl टूल्स Firecrawl Cloud पर जाते हैं।

<a name="run-the-firecrawl-api-on-localhost"></a>
### localhost पर Firecrawl API चलाएँ

`serve` पोर्ट 3002 पर Firecrawl v2 API का उत्तर देता है, इसलिए Firecrawl के लिए लिखा गया कोड बिना किसी बदलाव के इस पर चलता है और लोकल रूट्स के लिए किसी API की की आवश्यकता नहीं होती।

```bash
firecrawl-local serve
```

API URL सेट करके किसी भी Firecrawl SDK को इस पर पॉइंट करें।

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

[Firecrawl Local README](apps/local) में हर कमांड और विकल्प, `serve` के सुरक्षा डिफ़ॉल्ट्स और इसे Docker में चलाने की जानकारी दी गई है। जब आपको स्ट्रक्चर्ड JSON, Interact, Agent या एक मशीन से आगे स्केल करने की ज़रूरत हो, तो [Firecrawl Cloud](#firecrawl-cloud) पर जाएँ।

---

<a name="what-runs-where"></a>
## कौन-सी सुविधा कहाँ चलती है

| सुविधा | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown, HTML, रॉ HTML और लिंक्स | स्ट्रक्चर्ड JSON, सारांश, स्क्रीनशॉट और ब्राउज़र एक्शन जोड़ता है |
| [Crawl](#crawl), [Map](#map) और [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDF और Office डॉक्यूमेंट्स | ✅ | ✅, साथ ही अपलोड की गई फ़ाइलों के लिए [Parse](https://docs.firecrawl.dev/features/parse) |
| [Search](#search) | Firecrawl Cloud के ज़रिए, अकाउंट की ज़रूरत नहीं | ✅ |
| [Alexandria](#alexandria) | `firecrawl-local login` के बाद Firecrawl Cloud के ज़रिए | ✅ |
| [Interact](#interact), [Agent](#agent) और [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

स्क्रैपिंग, क्रॉलिंग और मैपिंग आपकी मशीन पर चलती हैं। डिफ़ॉल्ट रूप से, जो सिंगल-पेज स्क्रैप आपकी मशीन पर लोड नहीं हो पाता, उसे Firecrawl Cloud से फ़ेच किया जाता है और परिणाम में `"source": "firecrawl-cloud"` के रूप में चिह्नित किया जाता है। ये Cloud कॉल बिना अकाउंट के सीमित दर पर काम करती हैं, और `firecrawl-local login` इन्हें आपके Firecrawl अकाउंट से जोड़ देता है। Cloud एक्सेस बंद करने के लिए `FIRECRAWL_CLOUD=off` सेट करें—इससे सब कुछ आपकी मशीन तक सीमित रहेगा और जो पेज आपकी मशीन पर लोड नहीं हो पाते, Search तथा Alexandria उपलब्ध नहीं होंगे।

---

## Self-hosting

![ओपन सोर्स बनाम क्लाउड](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) स्वयं Firecrawl चलाने का सबसे आसान तरीका है। यदि आपको वास्तव में अपने स्वयं के क्यू, वर्कर्स और डेटाबेस के साथ पूरा Firecrawl सर्वर चाहिए, तो वह सब अभी भी इस रिपॉजिटरी में उपलब्ध है और आप इसे अपने इन्फ्रास्ट्रक्चर पर चला सकते हैं। यदि आप खुद कुछ भी नहीं चलाना चाहते, तो [Firecrawl Cloud](#firecrawl-cloud) बिना किसी सेटअप के आपको हर सुविधा देता है।

यह सर्वर Redis, PostgreSQL और एक ब्राउज़र सर्विस के साथ Docker Compose पर चलता है, और [सेल्फ-होस्टिंग गाइड](https://docs.firecrawl.dev/contributing/self-host) आपको चेकआउट से लेकर आपके पहले स्क्रैप तक मार्गदर्शन करती है।

[SELF_HOST.md](SELF_HOST.md) में आपके द्वारा चेकआउट किए गए रिवीज़न की सेवाओं और सेटिंग्स की सूची है, और बड़े डिप्लॉयमेंट्स [Kubernetes मैनिफ़ेस्ट्स](examples/kubernetes/cluster-install) या [Helm चार्ट](examples/kubernetes/firecrawl-helm) से शुरू कर सकते हैं। Alexandria, Firecrawl Cloud पर चलता है, इसलिए सेल्फ-होस्टेड सर्वर में यह शामिल नहीं है।

---

<a name="contributing"></a>
## योगदान करें

Firecrawl ओपन सोर्स है क्योंकि जिन इन्फ्रास्ट्रक्चर पर एजेंट्स निर्भर करते हैं वे ओपन होने चाहिए। इश्यूज़ और पुल रिक्वेस्ट्स का स्वागत है। कृपया कोई भी इश्यू या PR खोलने से पहले [योगदान गाइड](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md) पढ़ें।

<a name="contributors"></a>
### योगदानकर्ता

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="योगदानकर्ता" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

<a name="license"></a>
## लाइसेंस

यह प्रोजेक्ट मुख्य रूप से GNU Affero General Public License v3.0 (AGPL-3.0) के तहत लाइसेंस प्राप्त है। SDKs और कुछ UI कंपोनेंट्स MIT License के तहत लाइसेंस प्राप्त हैं। विवरण के लिए संबंधित डायरेक्टरी में मौजूद LICENSE फ़ाइलें देखें।

---

**स्क्रैपिंग करते समय वेबसाइटों की नीतियों का सम्मान करना पूरी तरह से अंतिम उपयोगकर्ताओं की ज़िम्मेदारी है।** उपयोगकर्ताओं को सलाह दी जाती है कि वे लागू गोपनीयता नीतियों और उपयोग की शर्तों का पालन करें। डिफ़ॉल्ट रूप से, Firecrawl robots.txt निर्देशों का सम्मान करता है। Firecrawl का उपयोग करके, आप इन शर्तों का पालन करने के लिए सहमत होते हैं।

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ ऊपर जाएँ ↑
  </a>
</p>
