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

**Wissensinfrastruktur, um Ihre Agenten intelligenter zu machen.**

Firecrawl verbindet Ihre Agenten mit dem Web und mit [Alexandria](#alexandria), unserer Bibliothek für alles andere. Im Web kann Ihr Agent suchen, jede Seite lesen und darauf agieren. In Alexandria ruft er Datenanbieter für Unternehmensregistrierungen, Gerichtsakten, Forschungsarbeiten und mehr auf und erhält die Antwort aus der Quelle. Es ist ein Schlüssel, und er funktioniert in den Tools, die Ihre Agenten bereits verwenden.

Sie können Firecrawl auf drei Arten nutzen. Dieses Repository enthält den Code für Firecrawl Local und den selbst gehosteten Server sowie SDKs, die mit allen drei funktionieren.

- **[Firecrawl Local](#firecrawl-local).** Eine einzelne Binärdatei auf Ihrem eigenen Rechner. Sauberes Markdown, ein MCP-Server für Ihren Agenten und die Firecrawl API auf localhost.
- **[Firecrawl Cloud](#firecrawl-cloud).** Alles, was Local macht, im großen Maßstab, ohne dass Sie etwas betreiben müssen. Cloud fügt Suche und [Alexandria](https://alexandria.firecrawl.dev) hinzu.
- **[Self-Hosting](#self-hosting).** Deployment des vollständigen Firecrawl-Servers aus `apps/api` auf Ihrer eigenen Infrastruktur.

Probieren Sie es jetzt aus, ohne Registrierung oder API-Schlüssel:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_Psst. Hey, Sie, werden Sie Stargazer :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub stars">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud führt alles aus, was Firecrawl Local macht, im großen Maßstab, ohne dass Sie einen eigenen Browser oder Rechner verwalten müssen. Es fügt auch Suche, [Alexandria](#alexandria), Interact und Agent hinzu, alles über eine einzige API.

- **Funktioniert im echten Web.** Verarbeitet JavaScript-lastige Seiten und dynamische Apps.
- **Schnell.** Entwickelt für Echtzeit-KI-Agenten.
- **Aus der Quelle.** Mit [Alexandria](#alexandria) ruft Ihr Agent Datenanbieter für Unternehmensregistrierungen, Gerichtsakten, Forschungsarbeiten und mehr auf.
- **Sauberes Markdown oder strukturierte Daten.** Plus Screenshots und mehr, damit Ihre KI-Agenten weniger Token verbrauchen.

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) funktioniert ohne API-Schlüssel oder Registrierung über MCP, CLI und API, begrenzt pro IP-Adresse pro Tag. Ein kostenloses Konto fügt 1.000 Credits pro Monat hinzu. Für einen API-Schlüssel registrieren Sie sich bei [firecrawl.dev](https://firecrawl.dev) und probieren Sie es im [Playground](https://firecrawl.dev/playground) aus.

### Suche

Durchsuchen Sie das Web und erhalten Sie den vollständigen Inhalt aus den Ergebnissen.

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

Erhalten Sie sauberes Markdown, strukturiertes JSON, Screenshots und mehr von jeder Seite.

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

Firecrawl hilft KI-Agenten, im Web zu suchen, Daten zu scrapen und zu interagieren.

## Funktionen
- Suche: Informationen im gesamten Web finden
- Scrape: Saubere Daten von jeder Seite extrahieren
- Interact: Klicken, navigieren und Seiten bedienen
- Agent: Autonomous data gathering
```

### Interact

Scrapen Sie eine Seite, dann interagieren Sie mit ihr über KI-Prompts oder Code.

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
# 1. Die Seite scrapen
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

Beschreiben Sie, was Sie brauchen, und unser KI-Agent sucht, navigiert und ruft es ab, ohne dass URLs erforderlich sind.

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

Übergeben Sie ein Schema, um strukturierte Daten zurückzuerhalten.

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

Die [Agent-Dokumentation](https://docs.firecrawl.dev/features/agent) behandelt Start-URLs, Aufwandsebenen und das `spark-2`-Modell.

### Crawl

Crawlen Sie eine gesamte Website und erhalten Sie Inhalte von allen Seiten.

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

Gibt eine Job-ID zurück, und die [SDKs](#sdks) fragen sie ab, bis der Crawl abgeschlossen ist.

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

Entdecken Sie sofort alle URLs auf einer Website.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Gibt URLs sortiert nach Relevanz zu "pricing" zurück
```

### Batch Scrape

Scrapen Sie viele URLs auf einmal.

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) ist eine Bibliothek von Datenanbietern, die Ihre Agenten aufrufen können. Verfügbar auf Firecrawl Cloud. Die beste Antwort liegt normalerweise an der Quelle, wie Registrierungen eines Unternehmens, ein Gerichtsurteil, eine Forschungsarbeit oder der Live-Status eines Fluges. Ihr Agent geht also zur Quelle statt zu einer Seite darüber, und jede Antwort zeigt, woher sie kam. Datenanbieter werden bezahlt, wenn Agenten ihre Daten nutzen. Alles läuft über das Firecrawl-Konto, den Schlüssel und die Credits, die Sie bereits haben. Verwenden Sie bereits das Firecrawl-Plugin oder MCP? Sie haben bereits Alexandria.

Ihr Agent entdeckt ein Datentool, prüft seine Eingaben und seinen Preis, dann führt er es aus. Die Entdeckung ist kostenlos, und das Ausführen eines Tools verbraucht die darin aufgeführten Credits. Installieren Sie es in Ihrem KI-Agenten von [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev), oder sehen Sie sich die [Alexandria-Dokumentation](https://docs.firecrawl.dev/features/alexandria) für CLI-, MCP-, SDK- und API-Nutzung an. Firecrawl Local kann es nutzen, sobald Sie sich mit `firecrawl-local login` anmelden.

### Connect your AI agent

Die Firecrawl CLI gibt Ihrem KI-Agenten alle Cloud-Tools mit einem einzigen Befehl. Sie funktioniert mit [Claude Code](https://claude.ai/code), [Antigravity](https://antigravity.google), [OpenCode](https://opencode.ai) und mehr, also starten Sie Ihren Agenten nach der Installation neu.

```bash
npx -y firecrawl-cli@latest init --all --browser
```

Jeder MCP-Client kann sich mit dieser Konfiguration verbinden.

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

Ein KI-Agent kann seinen Benutzer registrieren und einen API-Schlüssel erhalten, indem er den Onboarding-Skill abruft.

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

Siehe die [Skill- und CLI-Dokumentation](https://docs.firecrawl.dev/sdks/cli) für jeden Befehl, und [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) für MCP.

### SDKs

Die SDKs decken jede Firecrawl-Funktion ab und fragen asynchrone Jobs für Sie ab. Sie funktionieren mit Firecrawl Cloud und mit Firecrawl Local, sobald Sie die API-URL auf `http://localhost:3002` setzen.

#### Python

```bash
pip install firecrawl
```

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

# Eine einzelne URL scrapen
doc = app.scrape("https://firecrawl.dev", formats=["markdown"])
print(doc.markdown)

# Den Agenten für autonome Datensammlung verwenden
result = app.agent(prompt="Find the founders of Stripe")
print(result.data)

# Eine Website crawlen (wartet automatisch auf Abschluss)
docs = app.crawl("https://docs.firecrawl.dev", limit=50)
for doc in docs.data:
    print(doc.metadata.source_url, doc.markdown[:100])

# Im Web suchen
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

#### Weitere Sprachen

| Sprache | Installation | Anleitung |
|---------|-------------|-----------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | `com.firecrawl:firecrawl-java` von Maven Central | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `{:firecrawl, "~> 1.0"}` in `mix.exs` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### Integrationen

**KI-Agenten und Tools**
- [Firecrawl Skills Catalog](https://github.com/firecrawl/skills), installiert mit `npx skills add firecrawl/skills`
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

Die Build-Skills zur Integration von Firecrawl in Produktcode befinden sich in diesem Repository unter [`skills/`](./skills), und CI spiegelt sie in den Katalog. Um zu einem Skill beizutragen, senden Sie CLI-Skills (einschließlich der Research- und Developer-Index-Skills) an [`firecrawl/cli`](https://github.com/firecrawl/cli), Build- und SDK-Skills in den `skills/`-Ordner dieses Repositories und Workflow-Skills an [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows). Der Katalog unter [`firecrawl/skills`](https://github.com/firecrawl/skills) ist schreibgeschützt, also öffnen Sie nie direkt einen PR dagegen.

**Plattformen**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[Alle Integrationen anzeigen →](https://www.firecrawl.dev/integrations)

**Fehlt Ihr Lieblingstool?** [Öffnen Sie ein Issue](https://github.com/firecrawl/firecrawl/issues) und lassen Sie es uns wissen!

### Ressourcen

- [Dokumentation](https://docs.firecrawl.dev)
- [API-Referenz](https://docs.firecrawl.dev/api-reference/introduction)
- [Playground](https://firecrawl.dev/playground)
- [Changelog](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) scrapet, crawlt und mappt von Ihrem eigenen Rechner ohne Datenbank, Queue oder Container und erreicht Firecrawl Cloud, wenn Ihre KI-Agenten Suche oder Alexandria benötigen. Es wird von crates.io installiert. Sie benötigen Rust und einen C-Compiler, was auf macOS `xcode-select --install` und auf Debian oder Ubuntu `build-essential` bedeutet.

```bash
cargo install firecrawl-local
```

Wenn Sie kein Rust haben, führt [Firecrawl Cloud](#firecrawl-cloud) denselben Scrape ohne Build und ohne Registrierung aus.

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

Scrapen Sie eine Seite und drucken Sie ihr Markdown.

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

Crawlen Sie eine Site und speichern Sie eine Markdown-Datei pro Seite.

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

Listen Sie jede URL auf einer Site auf.

```bash
firecrawl-local map https://firecrawl.dev
```

Seiten, die JavaScript benötigen, rendern in Chrome oder Chromium, das bereits auf Ihrem Rechner installiert ist, und PDFs und Office-Dokumente werden ebenfalls lokal geparst. Ohne Browser funktionieren statische Seiten weiterhin und eine Seite, die einen benötigte, kommt mit einer Warnung zurück.

### Fügen Sie es zu Ihrem KI-Agenten hinzu

`init` findet Claude Code, Claude Desktop, Cursor, Windsurf, Gemini CLI und Codex auf Ihrem Rechner und fügt Firecrawl Local zu jedem als MCP-Server hinzu. Es sichert jede Konfigurationsdatei zuerst, und der MCP-Server selbst benötigt Node.js 22 oder neuer.

```bash
firecrawl-local init
```

Starten Sie Ihr KI-Tool anschließend neu. Seine Scrape-, Crawl-, Map- und Batch-Scrape-Tools laufen auf Ihrem Rechner, und die anderen Firecrawl-Tools gehen an Firecrawl Cloud.

### Führen Sie die Firecrawl API auf localhost aus

`serve` antwortet auf die Firecrawl v2 API auf Port 3002, sodass Code, der für Firecrawl geschrieben wurde, unverändert dagegen läuft und lokale Routen keinen API-Schlüssel benötigen.

```bash
firecrawl-local serve
```

Richten Sie jedes Firecrawl SDK darauf, indem Sie die API-URL setzen.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

Das [Firecrawl Local README](apps/local) behandelt jeden Befehl und jede Option, die Sicherheitsdefaults für `serve` und das Ausführen in Docker. Wechseln Sie zu [Firecrawl Cloud](#firecrawl-cloud), wenn Sie strukturiertes JSON, Interact, den Agenten oder Skalierung über einen Rechner hinaus benötigen.

---

## Was wo läuft

| Funktion | Firecrawl Local | Firecrawl Cloud |
|----------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown, HTML, raw HTML und Links | Fügt strukturiertes JSON, Zusammenfassungen, Screenshots und Browser-Aktionen hinzu |
| [Crawl](#crawl), [Map](#map) und [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDFs und Office-Dokumente | ✅ | ✅, plus [Parse](https://docs.firecrawl.dev/features/parse) für hochgeladene Dateien |
| [Suche](#suche) | Über Firecrawl Cloud, kein Konto erforderlich | ✅ |
| [Alexandria](#alexandria) | Über Firecrawl Cloud nach `firecrawl-local login` | ✅ |
| [Interact](#interact), [Agent](#agent) und [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

Scraping, Crawling und Mapping laufen auf Ihrem Rechner. Standardmäßig wird ein Single-Page-Scrape, der dort nicht geladen werden kann, stattdessen von Firecrawl Cloud abgerufen und im Ergebnis als `"source": "firecrawl-cloud"` markiert. Diese Cloud-Aufrufe funktionieren ohne Konto mit begrenzter Rate, und `firecrawl-local login` setzt sie auf Ihr Firecrawl-Konto. Setzen Sie `FIRECRAWL_CLOUD=off`, um alles auf Ihrem Rechner zu halten.

---

## Self-Hosting

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) ist der einfachste Weg, Firecrawl selbst zu betreiben. Wenn Sie wirklich den vollständigen Firecrawl-Server mit eigenen Queues, Workern und Datenbanken wollen, lebt alles noch in diesem Repository und Sie können es auf Ihrer eigenen Infrastruktur betreiben. Wenn Sie lieber nichts selbst betreiben möchten, bietet [Firecrawl Cloud](#firecrawl-cloud) jede Funktion ohne Setup.

Der Server läuft mit Docker Compose neben Redis, PostgreSQL und einem Browserservice, und der [Self-Hosting-Guide](https://docs.firecrawl.dev/contributing/self-host) führt Sie von Checkout zu Ihrem ersten Scrape.

[SELF_HOST.md](SELF_HOST.md) listet die Services und Einstellungen für die Revision, die Sie ausgecheckt haben, und größere Deployments können von den [Kubernetes-Manifesten](examples/kubernetes/cluster-install) oder dem [Helm-Chart](examples/kubernetes/firecrawl-helm) starten. Alexandria läuft auf Firecrawl Cloud, daher enthält der selbst gehostete Server es nicht.

---

## Mitwirken

Firecrawl ist Open Source, weil die Infrastruktur, von der Agenten abhängen, offen sein sollte. Issues und Pull Requests sind willkommen. Bitte lesen Sie den [Contributing Guide](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md), bevor Sie einen öffnen.

### Mitwirkende

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl" />
</a>

---

## Lizenz

Dieses Projekt ist primär unter der GNU Affero General Public License v3.0 (AGPL-3.0) lizenziert. Die SDKs und einige UI-Komponenten sind unter der MIT-Lizenz lizenziert. Siehe die LICENSE-Dateien in bestimmten Verzeichnissen für Details.

---

**Es liegt in der alleinigen Verantwortung der Endbenutzer, die Richtlinien von Websites beim Scraping zu respektieren.** Benutzer werden aufgefordert, geltende Datenschutzrichtlinien und Nutzungsbedingungen einzuhalten. Standardmäßig respektiert Firecrawl robots.txt-Direktiven. Durch die Nutzung von Firecrawl stimmen Sie diesen Bedingungen zu.

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ Zurück nach oben ↑
  </a>
</p>
EOF
echo "created"