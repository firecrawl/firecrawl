<h3 align="center">
  <a name="readme-top"></a>
  <img
    src="https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/firecrawl_logo.png"
    height="200"
  >
</h3>

<div align="center">
  <a href="https://github.com/firecrawl/firecrawl/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/firecrawl/firecrawl" alt="Lizenz">
  </a>
  <a href="https://pepy.tech/project/firecrawl-py">
    <img src="https://static.pepy.tech/badge/firecrawl-py" alt="Downloads">
  </a>
  <a href="https://GitHub.com/firecrawl/firecrawl/graphs/contributors">
    <img src="https://img.shields.io/github/contributors/firecrawl/firecrawl.svg" alt="GitHub Contributors">
  </a>
  <a href="https://firecrawl.dev">
    <img src="https://img.shields.io/badge/Visit-firecrawl.dev-orange" alt="firecrawl.dev besuchen">
  </a>
</div>

<div>
  <p align="center">
    <a href="https://twitter.com/firecrawl">
      <img src="https://img.shields.io/badge/Follow%20on%20X-000000?style=for-the-badge&logo=x&logoColor=white" alt="Auf X folgen" />
    </a>
    <a href="https://www.linkedin.com/company/104100957">
      <img src="https://img.shields.io/badge/Follow%20on%20LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white" alt="Auf LinkedIn folgen" />
    </a>
    <a href="https://discord.gg/firecrawl">
      <img src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Unserem Discord beitreten" />
    </a>
  </p>
</div>

---

# **🔥 Firecrawl**

**Wissensinfrastruktur, um deine Agenten schlauer zu machen.**

Firecrawl verbindet deine Agenten mit dem Web und mit [Alexandria](#alexandria), unserer Bibliothek für alles andere. Im Web kann dein Agent suchen, jede Seite lesen und auf ihr handeln. In Alexandria ruft er Datenanbieter für Unternehmens filings, Gerichtsakten, Forschungsartikel und mehr auf und bekommt die Antwort aus der Quelle. Ein Key, und er funktioniert in den Tools, die deine Agenten schon nutzen.

Du kannst Firecrawl auf drei Weisen nutzen. Dieses Repo enthält den Code für Firecrawl Local und den Self-Hosted-Server, dazu SDKs, die mit allen drei funktionieren.

- **[Firecrawl Local](#firecrawl-local).** Ein Binary auf deiner eigenen Maschine. Sauberes Markdown, ein MCP-Server für deinen Agenten und die Firecrawl-API auf localhost.
- **[Firecrawl Cloud](#firecrawl-cloud).** Alles, was Local tut, im Maßstab, ohne dass du etwas betreiben musst. Cloud ergänzt Suche und [Alexandria](https://alexandria.firecrawl.dev).
- **[Self-Hosting](#self-hosting).** Den kompletten Firecrawl-Server aus `apps/api` auf deiner eigenen Infrastruktur deployen.

Probier es jetzt, ohne Signup oder API-Key:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_Pst. Hey, du, schließ dich unseren Stargazern an :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub stars">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud betreibt alles, was Firecrawl Local tut, im Maßstab, ohne eigenen Browser oder Maschine. Es ergänzt zudem Suche, [Alexandria](#alexandria), Interact und Agent — alles über eine einzige API.

- **Läuft im echten Web.** Bewältigt JavaScript-lastige Seiten und dynamische Apps.
- **Schnell.** Gebaut für Echtzeit-AI-Agenten.
- **Aus der Quelle.** Mit [Alexandria](#alexandria) ruft dein Agent Datenanbieter für Unternehmens filings, Gerichtsakten, Forschungsartikel und mehr auf.
- **Sauberes Markdown oder strukturierte Daten.** Dazu Screenshots und mehr, damit deine AI-Agenten weniger Tokens verbrauchen.

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) funktioniert ohne API-Key oder Signup über MCP, die CLI und die API, gedeckt pro IP-Adresse pro Tag. Ein kostenloses Konto ergänzt 1.000 Credits pro Monat. Für einen API-Key melde dich auf [firecrawl.dev](https://firecrawl.dev) an und probiere es im [Playground](https://firecrawl.dev/playground).

### Search

Suche im Web und erhalte vollständige Inhalte aus den Ergebnissen.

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

Sauberes Markdown, strukturiertes JSON, Screenshots und mehr von jeder Seite.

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

Firecrawl hilft AI-Agenten, das Web zu durchsuchen, zu scrapen und mit ihm zu interagieren.

## Features
- Search: Finde Informationen im Web
- Scrape: Saubere Daten von jeder Seite
- Interact: Klicke, navigiere und bediene Seiten
- Agent: Autonomes Datensammeln
```

### Interact

Scrape eine Seite und interagiere dann mit ihr per AI-Prompts oder Code.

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
# 1. Seite scrapen
curl -X POST 'https://api.firecrawl.dev/v2/scrape' \
-H 'Authorization: Bearer fc-YOUR_API_KEY' \
-H 'Content-Type: application/json' \
-d '{"url": "https://amazon.com"}'

# 2. Mit der Seite interagieren (scrapeId aus Schritt 1 verwenden)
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

Beschreibe, was du brauchst, und unser AI-Agent sucht, navigiert und ruft es ab — ohne URLs.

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

Übergib ein Schema, um strukturierte Daten zurückzubekommen.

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

Die [Agent-Dokumentation](https://docs.firecrawl.dev/features/agent) behandelt Start-URLs, Aufwandstufen und das Modell `spark-2`.

### Crawl

Crawle eine gesamte Website und erhalte Inhalte von allen Seiten.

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

Es liefert eine Job-ID zurück, und die [SDKs](#sdks) pollern sie für dich, bis der Crawl fertig ist.

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

Finde sofort alle URLs einer Website.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Gibt URLs sortiert nach Relevanz für "pricing" zurück
```

### Batch Scrape

Scrape viele URLs auf einmal.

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) ist eine Bibliothek von Datenanbietern, die deine Agenten aufrufen können. Verfügbar auf Firecrawl Cloud. Die beste Antwort liegt meist an der Quelle — bei den Filings eines Unternehmens, einem Gerichtsurteil, einem Forschungsartikel oder dem Live-Status eines Flugs. Dein Agent geht also zur Quelle statt zu einer Seite über sie, und jede Antwort zeigt, woher sie kommt. Datenanbieter werden bezahlt, wenn Agenten ihre Daten nutzen. Alles läuft auf dem Firecrawl-Konto, Key und den Credits, die du schon hast. Nutzt du schon das Firecrawl-Plugin oder MCP? Dann hast du schon Alexandria.

Dein Agent entdeckt ein Datentool, prüft seine Eingaben und seinen Preis und führt es dann aus. Die Entdeckung ist frei, und das Ausführen eines Tools verbraucht die auf ihm gelisteten Credits. Installiere es in deinem AI-Agenten von [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev), oder siehe die [Alexandria-Dokumentation](https://docs.firecrawl.dev/features/alexandria) für CLI-, MCP-, SDK- und API-Nutzung. Firecrawl Local kann es nutzen, sobald du dich mit `firecrawl-local login` anmeldest.

### Verbinde deinen AI-Agenten

Die Firecrawl-CLI gibt deinem AI-Agenten jedes Cloud-Tool mit einem Befehl. Sie funktioniert mit [Claude Code](https://claude.ai/code), [Antigravity](https://antigravity.google), [OpenCode](https://opencode.ai) und mehr — starte deinen Agenten nach der Installation neu.

```bash
npx -y firecrawl-cli@latest init --all --browser
```

Jeder MCP-Client kann sich mit dieser Config verbinden.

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

Ein AI-Agent kann seinen Nutzer registrieren und einen API-Key erhalten, indem er den Onboarding-Skill abruft.

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

Siehe die [Skill- und CLI-Dokumentation](https://docs.firecrawl.dev/sdks/cli) für jeden Befehl und [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) für MCP.

### SDKs

Die SDKs decken jede Firecrawl-Funktion ab und pollern asynchrone Jobs für dich. Sie funktionieren mit Firecrawl Cloud und mit Firecrawl Local, sobald du die API-URL auf `http://localhost:3002` setzt.

#### Python

```bash
pip install firecrawl
```

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

# Scrape eine einzelne URL
doc = app.scrape("https://firecrawl.dev", formats=["markdown"])
print(doc.markdown)

# Nutze den Agent für autonomes Datensammeln
result = app.agent(prompt="Find the founders of Stripe")
print(result.data)

// Crawle eine Website (wartet automatisch auf Fertigstellung)
docs = app.crawl("https://docs.firecrawl.dev", limit=50)
for doc in docs.data:
    print(doc.metadata.source_url, doc.markdown[:100])

# Suche im Web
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

// Scrape eine einzelne URL
const doc = await app.scrape('https://firecrawl.dev', { formats: ['markdown'] });
console.log(doc.markdown);

// Nutze den Agent für autonomes Datensammeln
const result = await app.agent({ prompt: 'Find the founders of Stripe' });
console.log(result.data);

// Crawle eine Website (wartet automatisch auf Fertigstellung)
const docs = await app.crawl('https://docs.firecrawl.dev', { limit: 50 });
docs.data.forEach(doc => {
    console.log(doc.metadata.sourceURL, doc.markdown.substring(0, 100));
});

# Suche im Web
const results = await app.search('best AI data tools 2024', { limit: 10 });
results.data.web.forEach(result => {
    console.log(`${result.title}: ${result.url}`);
});
```

#### Weitere Sprachen

| Sprache | Installation | Leitfaden |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | `com.firecrawl:firecrawl-java` von Maven Central | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `{:firecrawl, "~> 1.0"}` in `mix.exs` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### Integrationen

**AI-Agenten und Tools**
- [Firecrawl Skills Catalog](https://github.com/firecrawl/skills), installiert mit `npx skills add firecrawl/skills`
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

Die Build-Skills für die Integration von Firecrawl in Produktcode liegen in diesem Repo unter [`skills/`](./skills), und die CI spiegelt sie in den Katalog. Um eine Skill beizutragen, schicke CLI-Skills (einschließlich der Research- und Developer-Index-Skills) an [`firecrawl/cli`](https://github.com/firecrawl/cli), Build- und SDK-Skills in den `skills/`-Ordner dieses Repos und Workflow-Skills an [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows). Der Katalog bei [`firecrawl/skills`](https://github.com/firecrawl/skills) ist read-only — öffne also niemals direkt einen PR dagegen.

**Plattformen**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[Alle Integrationen ansehen →](https://www.firecrawl.dev/integrations)

**Fehlt dein Lieblings-Tool?** [Öffne ein Issue](https://github.com/firecrawl/firecrawl/issues) und sag es uns!

### Ressourcen

- [Dokumentation](https://docs.firecrawl.dev)
- [API-Referenz](https://docs.firecrawl.dev/api-reference/introduction)
- [Playground](https://firecrawl.dev/playground)
- [Changelog](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) scrapet, crawlt und mappt von deiner eigenen Maschine ohne Datenbank, Queue oder Container und erreicht Firecrawl Cloud, wenn deine AI-Agenten Suche oder Alexandria brauchen. Es installiert von crates.io. Du brauchst Rust und einen C-Compiler — auf macOS bedeutet das `xcode-select --install`, auf Debian oder Ubuntu `build-essential`.

```bash
cargo install firecrawl-local
```

Wenn du kein Rust hast, betreibt [Firecrawl Cloud](#firecrawl-cloud) denselben Scrape ohne Build und ohne Signup.

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

Scrape eine Seite und drucke ihr Markdown.

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

Crawle eine Site und speichere eine Markdown-Datei pro Seite.

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

Liste jede URL einer Site auf.

```bash
firecrawl-local map https://firecrawl.dev
```

Seiten, die JavaScript brauchen, rendern in dem Chrome oder Chromium, das schon auf deiner Maschine liegt; PDFs und Office-Dokumente werden ebenfalls lokal geparst. Ohne Browser funktionieren statische Seiten weiterhin, und eine Seite, die einen brauchte, kommt mit einer Warnung zurück.

### Füge es deinem AI-Agenten hinzu

`init` findet Claude Code, Claude Desktop, Cursor, Windsurf, Gemini CLI und Codex auf deiner Maschine und fügt Firecrawl Local jedem als MCP-Server hinzu. Es sichert zuerst jede Config-Datei, und der MCP-Server selbst braucht Node.js 22 oder neuer.

```bash
firecrawl-local init
```

Starte dein AI-Tool danach neu. Seine scrape-, crawl-, map- und batch-scrape-Tools laufen auf deiner Maschine, die anderen Firecrawl-Tools gehen zu Firecrawl Cloud.

### Die Firecrawl-API auf localhost betreiben

`serve` beantwortet die Firecrawl-v2-API auf Port 3002, damit für Firecrawl geschriebener Code unverändert dagegen läuft und lokale Routen keinen API-Key brauchen.

```bash
firecrawl-local serve
```

Richte jedes Firecrawl-SDK darauf aus, indem du die API-URL setzt.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

Das [Firecrawl-Local-README](apps/local) behandelt jeden Befehl und jede Option, die Sicherheits-Defaults für `serve` und den Betrieb in Docker. Wechsle zu [Firecrawl Cloud](#firecrawl-cloud), wenn du strukturiertes JSON, Interact, den Agent oder Skalierung über eine Maschine hinaus brauchst.

---

## Was wo läuft

| Feature | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown, HTML, rohes HTML und Links | Ergänzt strukturiertes JSON, Zusammenfassungen, Screenshots und Browser-Aktionen |
| [Crawl](#crawl), [Map](#map) und [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDFs und Office-Dokumente | ✅ | ✅, plus [Parse](https://docs.firecrawl.dev/features/parse) für hochgeladene Dateien |
| [Search](#search) | Über Firecrawl Cloud, kein Konto nötig | ✅ |
| [Alexandria](#alexandria) | Über Firecrawl Cloud nach `firecrawl-local login` | ✅ |
| [Interact](#interact), [Agent](#agent) und [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

Scraping, Crawling und Mapping laufen auf deiner Maschine. Standardmäßig wird ein Single-Page-Scrape, der dort nicht lädt, stattdessen von Firecrawl Cloud geholt und im Ergebnis mit `"source": "firecrawl-cloud"` markiert. Diese Cloud-Calls funktionieren ohne Konto mit limitierter Rate, und `firecrawl-local login` legt sie auf dein Firecrawl-Konto. Setze `FIRECRAWL_CLOUD=off`, um alles auf deiner Maschine zu halten.

---

## Self-Hosting

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) ist der einfachste Weg, Firecrawl selbst zu betreiben. Wenn du wirklich den kompletten Firecrawl-Server mit eigenen Queues, Workern und Datenbanken willst, lebt alles weiterhin in diesem Repo und du kannst es auf deiner eigenen Infrastruktur betreiben. Wenn du nichts selbst betreiben willst, gibt dir [Firecrawl Cloud](#firecrawl-cloud) jedes Feature ohne Setup.

Der Server läuft mit Docker Compose neben Redis, PostgreSQL und einem Browser-Service, und der [Self-Hosting-Guide](https://docs.firecrawl.dev/contributing/self-host) führt dich vom Checkout bis zum ersten Scrape.

[SELF_HOST.md](SELF_HOST.md) listet die Services und Einstellungen für die Revision, die du ausgecheckt hast; größere Deployments können von den [Kubernetes-Manifests](examples/kubernetes/cluster-install) oder dem [Helm-Chart](examples/kubernetes/firecrawl-helm) starten. Alexandria läuft auf Firecrawl Cloud, daher enthält der Self-Hosted-Server es nicht.

---

## Contributing

Firecrawl ist Open Source, weil die Infrastruktur, von der Agenten abhängen, offen sein sollte. Issues und Pull Requests sind willkommen. Bitte lies den [Contributing Guide](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md), bevor du einen öffnest.

### Contributors

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## Lizenz

Dieses Projekt ist primär lizenziert unter der GNU Affero General Public License v3.0 (AGPL-3.0). Die SDKs und einige UI-Komponenten sind unter der MIT-Lizenz lizenziert. Siehe die LICENSE-Dateien in den konkreten Verzeichnissen für Details.

---

**Es ist die alleinige Verantwortung der Endnutzer, die Richtlinien von Websites beim Scraping zu respektieren.** Nutzern ist empfohlen, geltende Datenschutzrichtlinien und Nutzungsbedingungen einzuhalten. Standardmäßig respektiert Firecrawl robots.txt-Direktiven. Mit der Nutzung von Firecrawl stimmst du diesen Bedingungen zu.

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ Zurück nach oben ↑
  </a>
</p>