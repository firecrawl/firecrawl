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

Firecrawl verbindet Ihre Agenten mit dem Web und mit [Alexandria](#alexandria), unserer Bibliothek für alles andere. Im Web kann Ihr Agent suchen, jede Seite lesen und damit interagieren. In Alexandria ruft er Datenanbieter auf, um Unternehmensmeldungen, Gerichtsakten, Forschungsarbeiten und mehr abzurufen, und erhält die Antwort direkt von der Quelle. Ein einziger Schlüssel genügt und funktioniert mit den Tools, die Ihre Agenten bereits verwenden.

Sie können Firecrawl auf drei Arten nutzen. Dieses Repository enthält den Code für Firecrawl Local und den selbst gehosteten Server sowie SDKs, die mit allen drei funktionieren.

- **[Firecrawl Local](#firecrawl-local).** Eine einzelne Binärdatei auf Ihrem eigenen Rechner. Sauberes Markdown, ein MCP-Server für Ihren Agenten und die Firecrawl-API auf localhost.
- **[Firecrawl Cloud](#firecrawl-cloud).** Alles, was Local macht, im großen Maßstab, ohne dass Sie etwas betreiben müssen. Cloud fügt Suche und [Alexandria](https://alexandria.firecrawl.dev) hinzu.
- **[Self-Hosting](#self-hosting).** Stellen Sie den vollständigen Firecrawl-Server aus `apps/api` auf Ihrer eigenen Infrastruktur bereit.

Probieren Sie es jetzt aus, ohne Registrierung oder API-Schlüssel:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_Psst! Geben Sie uns einen Stern und unterstützen Sie unser Projekt :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub stars">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud bietet sämtliche Funktionen von Firecrawl Local in großem Maßstab, ohne dass Sie einen eigenen Browser oder Rechner verwalten müssen. Hinzu kommen Suche, [Alexandria](#alexandria), Interact und Agent – alles über eine einzige API.

- **Funktioniert im echten Web.** Verarbeitet JavaScript-lastige Seiten und dynamische Apps.
- **Schnell.** Entwickelt für Echtzeit-KI-Agenten.
- **Direkt von der Quelle.** Mit [Alexandria](#alexandria) ruft Ihr Agent Datenanbieter auf, um Unternehmensmeldungen, Gerichtsakten, Forschungsarbeiten und mehr abzurufen.
- **Sauberes Markdown oder strukturierte Daten.** Plus Screenshots und mehr, damit Ihre KI-Agenten weniger Token verbrauchen.

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) funktioniert ohne API-Schlüssel oder Registrierung über MCP, CLI und API, mit einem Tageslimit je IP-Adresse. Ein kostenloses Konto bietet zusätzlich 1.000 Credits pro Monat. Um einen API-Schlüssel zu erhalten, registrieren Sie sich bei [firecrawl.dev](https://firecrawl.dev) und probieren Sie ihn im [Playground](https://firecrawl.dev/playground) aus.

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

Firecrawl hilft KI-Agenten, im Web zu suchen, Daten zu extrahieren und mit dem Web zu interagieren.

## Funktionen
- Suche: Informationen im gesamten Web finden
- Scrape: Saubere Daten von jeder Seite extrahieren
- Interact: Klicken, navigieren und Seiten bedienen
- Agent: Autonomous data gathering
```

### Interact

Extrahieren Sie Daten aus einer Seite und interagieren Sie anschließend mithilfe von KI-Prompts oder Code mit ihr.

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

Beschreiben Sie, was Sie benötigen. Unser KI-Agent sucht danach, navigiert und ruft die Informationen ab, ohne dass Sie URLs angeben müssen.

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

Die [Agent-Dokumentation](https://docs.firecrawl.dev/features/agent) behandelt Start-URLs, Aufwandsstufen und das `spark-2`-Modell.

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

Der Aufruf gibt eine Job-ID zurück, und die [SDKs](#sdks) fragen den Status für Sie ab, bis der Crawl abgeschlossen ist.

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
# Gibt URLs nach Relevanz für "pricing" sortiert zurück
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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) ist eine Bibliothek von Datenanbietern, die Ihre Agenten aufrufen können. Sie ist in Firecrawl Cloud verfügbar. Die beste Antwort findet sich meist an der Quelle, etwa in Unternehmensmeldungen, einer Gerichtsentscheidung, einer Forschungsarbeit oder dem aktuellen Status eines Fluges. Ihr Agent greift deshalb auf die Quelle zu statt auf eine Seite, die darüber berichtet. Jede Antwort weist ihre Quelle aus. Datenanbieter werden bezahlt, wenn Agenten ihre Daten nutzen. Alles läuft über das Firecrawl-Konto, den Schlüssel und die Credits, die Sie bereits haben. Nutzen Sie bereits das Firecrawl-Plugin oder MCP? Dann haben Sie auch Alexandria.

Ihr Agent findet ein Datentool, prüft dessen Eingabeparameter und Preis und führt es anschließend aus. Das Auffinden von Tools ist kostenlos; ihre Ausführung verbraucht die jeweils angegebene Anzahl an Credits. Installieren Sie es in Ihrem KI-Agenten über [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev), oder lesen Sie die [Alexandria-Dokumentation](https://docs.firecrawl.dev/features/alexandria) zur Verwendung mit CLI, MCP, SDK und API. Firecrawl Local kann es nutzen, sobald Sie sich mit `firecrawl-local login` anmelden.

### Verbinden Sie Ihren KI-Agenten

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

Alle Befehle finden Sie in der [Skill- und CLI-Dokumentation](https://docs.firecrawl.dev/sdks/cli); Informationen zu MCP finden Sie unter [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server).

### SDKs

Die SDKs decken sämtliche Firecrawl-Funktionen ab und fragen den Status asynchroner Jobs für Sie ab. Sie funktionieren mit Firecrawl Cloud und mit Firecrawl Local, sobald Sie die API-URL auf `http://localhost:3002` setzen.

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

// Daten aus einer einzelnen URL extrahieren
const doc = await app.scrape('https://firecrawl.dev', { formats: ['markdown'] });
console.log(doc.markdown);

// Den Agenten zur autonomen Datensammlung verwenden
const result = await app.agent({ prompt: 'Find the founders of Stripe' });
console.log(result.data);

// Eine Website crawlen (wartet automatisch auf den Abschluss)
const docs = await app.crawl('https://docs.firecrawl.dev', { limit: 50 });
docs.data.forEach(doc => {
    console.log(doc.metadata.sourceURL, doc.markdown.substring(0, 100));
});

// Im Web suchen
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

[Firecrawl Local](apps/local) führt Scraping, Crawling und Mapping auf Ihrem eigenen Rechner aus, ohne Datenbank, Warteschlange oder Container. Wenn Ihre KI-Agenten die Suche oder Alexandria benötigen, greift Firecrawl Local auf Firecrawl Cloud zu. Die Installation erfolgt über crates.io. Sie benötigen Rust und einen C-Compiler; unter macOS installieren Sie diesen mit `xcode-select --install`, unter Debian oder Ubuntu benötigen Sie `build-essential`.

```bash
cargo install firecrawl-local
```

Wenn Rust nicht installiert ist, führt [Firecrawl Cloud](#firecrawl-cloud) denselben Scrape aus, ohne dass Sie etwas kompilieren oder sich registrieren müssen.

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

Extrahieren Sie die Daten einer Seite und geben Sie deren Markdown aus.

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

Crawlen Sie eine Website und speichern Sie pro Seite eine Markdown-Datei.

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

Listen Sie sämtliche URLs einer Website auf.

```bash
firecrawl-local map https://firecrawl.dev
```

Seiten, die JavaScript benötigen, werden mit dem bereits auf Ihrem Rechner installierten Chrome oder Chromium gerendert. PDFs und Office-Dokumente werden ebenfalls lokal ausgewertet. Ohne Browser funktionieren statische Seiten weiterhin; für eine Seite, die einen Browser benötigt, wird das Ergebnis mit einem Warnhinweis zurückgegeben.

### Fügen Sie es zu Ihrem KI-Agenten hinzu

`init` findet Claude Code, Claude Desktop, Cursor, Windsurf, Gemini CLI und Codex auf Ihrem Rechner und fügt Firecrawl Local jeweils als MCP-Server hinzu. Zuvor sichert der Befehl alle Konfigurationsdateien. Der MCP-Server selbst benötigt Node.js 22 oder neuer.

```bash
firecrawl-local init
```

Starten Sie anschließend Ihr KI-Tool neu. Die Tools für Scrape, Crawl, Map und Batch Scrape laufen auf Ihrem Rechner; die übrigen Firecrawl-Tools greifen auf Firecrawl Cloud zu.

### Führen Sie die Firecrawl-API auf localhost aus

`serve` stellt die Firecrawl-v2-API auf Port 3002 bereit. Dadurch funktioniert für Firecrawl geschriebener Code unverändert, und lokale API-Endpunkte benötigen keinen API-Schlüssel.

```bash
firecrawl-local serve
```

Verbinden Sie ein beliebiges Firecrawl-SDK mit dem Server, indem Sie die API-URL festlegen.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

Das [Firecrawl Local README](apps/local) beschreibt alle Befehle und Optionen sowie die Sicherheitseinstellungen, die für `serve` standardmäßig gelten, und den Betrieb in Docker. Wechseln Sie zu [Firecrawl Cloud](#firecrawl-cloud), wenn Sie strukturiertes JSON, Interact, den Agenten oder eine Skalierung über einen einzelnen Rechner hinaus benötigen.

---

## Was wo läuft

| Funktion | Firecrawl Local | Firecrawl Cloud |
|----------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown, HTML, unverarbeitetes HTML und Links | Ergänzt strukturiertes JSON, Zusammenfassungen, Screenshots und Browseraktionen |
| [Crawl](#crawl), [Map](#map) und [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDFs und Office-Dokumente | ✅ | ✅, plus [Parse](https://docs.firecrawl.dev/features/parse) für hochgeladene Dateien |
| [Suche](#suche) | Über Firecrawl Cloud, kein Konto erforderlich | ✅ |
| [Alexandria](#alexandria) | Über Firecrawl Cloud nach `firecrawl-local login` | ✅ |
| [Interact](#interact), [Agent](#agent) und [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

Scraping, Crawling und Mapping laufen auf Ihrem Rechner. Kann beim Scraping einer einzelnen Seite diese lokal nicht geladen werden, ruft Firecrawl Cloud sie standardmäßig ab und kennzeichnet das Ergebnis mit `"source": "firecrawl-cloud"`. Solche Cloud-Aufrufe sind ohne Konto mit begrenzter Aufrufrate möglich; mit `firecrawl-local login` werden sie Ihrem Firecrawl-Konto zugeordnet. Setzen Sie `FIRECRAWL_CLOUD=off`, damit alles auf Ihrem Rechner bleibt.

---

## Self-Hosting

![Open Source im Vergleich zur Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) ist die einfachste Möglichkeit, Firecrawl selbst zu betreiben. Wenn Sie den vollständigen Firecrawl-Server mit eigenen Warteschlangen, Workern und Datenbanken betreiben möchten, finden Sie weiterhin alles in diesem Repository und können es auf Ihrer eigenen Infrastruktur ausführen. Wenn Sie lieber nichts selbst betreiben möchten, bietet [Firecrawl Cloud](#firecrawl-cloud) sämtliche Funktionen ohne Einrichtung.

Der Server läuft mit Docker Compose zusammen mit Redis, PostgreSQL und einem Browserdienst. Die [Self-Hosting-Anleitung](https://docs.firecrawl.dev/contributing/self-host) führt Sie vom Auschecken des Repositorys bis zum ersten Scrape.

[SELF_HOST.md](SELF_HOST.md) listet die Dienste und Einstellungen für die ausgecheckte Revision auf. Für größere Installationen können Sie die [Kubernetes-Manifeste](examples/kubernetes/cluster-install) oder das [Helm-Chart](examples/kubernetes/firecrawl-helm) als Ausgangspunkt verwenden. Alexandria läuft in Firecrawl Cloud und ist daher im selbst gehosteten Server nicht enthalten.

---

## Mitwirken

Firecrawl ist Open Source, weil die Infrastruktur, auf die Agenten angewiesen sind, offen sein sollte. Issues und Pull Requests sind willkommen. Bitte lesen Sie den [Leitfaden für Beiträge](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md), bevor Sie ein Issue oder einen Pull Request öffnen.

### Mitwirkende

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl" />
</a>

---

## Lizenz

Dieses Projekt steht hauptsächlich unter der GNU Affero General Public License v3.0 (AGPL-3.0). Die SDKs und einige UI-Komponenten stehen unter der MIT-Lizenz. Einzelheiten finden Sie in den LICENSE-Dateien der jeweiligen Verzeichnisse.

---

**Es liegt in der alleinigen Verantwortung der Endnutzer, beim Scraping die Richtlinien der Websites zu beachten.** Nutzern wird empfohlen, geltende Datenschutzrichtlinien und Nutzungsbedingungen einzuhalten. Standardmäßig beachtet Firecrawl die robots.txt-Anweisungen. Durch die Nutzung von Firecrawl erklären Sie sich mit diesen Bedingungen einverstanden.

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ Zurück nach oben ↑
  </a>
</p>
