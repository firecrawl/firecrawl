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

🌐 **Lingue:** [English](README.md) · [Italiano](README.it.md)

**Infrastruttura di conoscenza per rendere i tuoi agenti più intelligenti.**

Firecrawl collega i tuoi agenti al web e ad [Alexandria](#alexandria), la nostra libreria di tutto il resto. Sul web, il tuo agente può cercare, leggere qualsiasi pagina e agire su di essa. In Alexandria, chiama fornitori di dati per depositi societari, atti giudiziari, articoli di ricerca e molto altro, e ottiene la risposta direttamente dalla fonte. È una sola chiave, e funziona negli strumenti che i tuoi agenti usano già.

Puoi usare Firecrawl in tre modi. Questo repository contiene il codice di Firecrawl Local e del server self-hosted, insieme a SDK che funzionano con tutti e tre.

- **[Firecrawl Local](#firecrawl-local).** Un singolo binario sulla tua macchina. Markdown pulito, un server MCP per il tuo agente e l'API Firecrawl su localhost.
- **[Firecrawl Cloud](#firecrawl-cloud).** Tutto ciò che fa Local, su larga scala, senza nulla da gestire. Cloud aggiunge la ricerca e [Alexandria](https://alexandria.firecrawl.dev).
- **[Self-hosting](#self-hosting).** Distribuisci il server Firecrawl completo da `apps/api` sulla tua infrastruttura.

Provalo subito, senza registrazione né API key:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_Psst. Sì, proprio tu, unisciti ai nostri stargazer :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub stars">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud esegue su larga scala tutto ciò che fa Firecrawl Local, senza browser né macchine di cui occuparti. Aggiunge anche la ricerca, [Alexandria](#alexandria), Interact e Agent, il tutto attraverso una singola API.

- **Funziona sul web reale.** Gestisce pagine ricche di JavaScript e app dinamiche.
- **Veloce.** Progettato per agenti IA in tempo reale.
- **Dalla fonte.** Con [Alexandria](#alexandria), il tuo agente chiama fornitori di dati per depositi societari, atti giudiziari, articoli di ricerca e molto altro.
- **Markdown pulito o dati strutturati.** Più screenshot e altro ancora, così i tuoi agenti IA consumano meno token.

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) funziona senza API key né registrazione su MCP, CLI e API, con un limite giornaliero per indirizzo IP. Un account gratuito aggiunge 1.000 crediti al mese. Per una API key, iscriviti su [firecrawl.dev](https://firecrawl.dev) e provala nel [playground](https://firecrawl.dev/playground).

### Search

Cerca sul web e ottieni il contenuto completo dei risultati.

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

Ottieni Markdown pulito, JSON strutturato, screenshot e molto altro da qualsiasi pagina.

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

Fai lo scrape di una pagina, poi interagisci con essa usando prompt IA o codice.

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

Descrivi ciò di cui hai bisogno e il nostro agente IA lo cerca, naviga e lo recupera senza che servano URL.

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

Passa uno schema per ottenere dati strutturati in risposta.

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

La [documentazione dell'Agent](https://docs.firecrawl.dev/features/agent) copre gli URL iniziali, i livelli di sforzo e il modello `spark-2`.

### Crawl

Fai il crawl di un intero sito web e ottieni il contenuto da tutte le pagine.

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

Restituisce un ID di job, e gli [SDK](#sdks) lo interrogano per te fino al termine del crawl.

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

Scopri tutti gli URL di un sito web in un istante.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Returns URLs ordered by relevance to "pricing"
```

### Batch Scrape

Fai lo scrape di molti URL in una volta.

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) è una libreria di fornitori di dati che i tuoi agenti possono chiamare. Disponibile su Firecrawl Cloud. La risposta migliore si trova di solito alla fonte: il deposito di un'azienda, la sentenza di un tribunale, un articolo di ricerca o lo stato in tempo reale di un volo. Così il tuo agente va alla fonte invece che a una pagina che la racconta, e ogni risposta mostra da dove proviene. I fornitori di dati vengono pagati quando gli agenti usano i loro dati. Tutto funziona sull'account, sulla chiave e sui crediti Firecrawl che hai già. Usi già il plugin o MCP di Firecrawl? Allora hai già Alexandria.

Il tuo agente scopre uno strumento di dati, ne controlla gli input e il prezzo, poi lo esegue. La scoperta è gratuita, e l'esecuzione di uno strumento usa i crediti elencati su di esso. Installalo nel tuo agente IA da [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev), o consulta la [documentazione di Alexandria](https://docs.firecrawl.dev/features/alexandria) per l'uso con CLI, MCP, SDK e API. Firecrawl Local può usarlo una volta che hai effettuato l'accesso con `firecrawl-local login`.

### Collega il tuo agente IA

Il CLI di Firecrawl dà al tuo agente IA tutti gli strumenti Cloud con un solo comando. Funziona con [Claude Code](https://claude.ai/code), [Antigravity](https://antigravity.google), [OpenCode](https://opencode.ai) e altri, quindi riavvia il tuo agente dopo l'installazione.

```bash
npx -y firecrawl-cli@latest init --all --browser
```

Qualsiasi client MCP può connettersi con questa configurazione.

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

Un agente IA può registrare il suo utente e ottenere una API key recuperando la skill di onboarding.

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

Consulta la [documentazione di Skill e CLI](https://docs.firecrawl.dev/sdks/cli) per ogni comando, e [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) per MCP.

### SDKs

Gli SDK coprono ogni funzionalità di Firecrawl e interrogano per te i job asincroni. Funzionano con Firecrawl Cloud e con Firecrawl Local una volta impostata l'API URL su `http://localhost:3002`.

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

#### Altri linguaggi

| Linguaggio | Installazione | Guida |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | `com.firecrawl:firecrawl-java` da Maven Central | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `{:firecrawl, "~> 1.0"}` in `mix.exs` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### Integrazioni

**Agenti e strumenti IA**
- [Firecrawl Skills Catalog](https://github.com/firecrawl/skills), installato con `npx skills add firecrawl/skills`
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

Le skill per integrare Firecrawl nel codice del prodotto si trovano in questo repository in [`skills/`](./skills), e la CI le replica nel catalogo. Per contribuire con una skill, invia le skill CLI (incluse quelle di ricerca e dell'indice per sviluppatori) a [`firecrawl/cli`](https://github.com/firecrawl/cli), le skill di build e SDK alla cartella `skills/` di questo repository e le skill di workflow a [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows). Il catalogo in [`firecrawl/skills`](https://github.com/firecrawl/skills) è in sola lettura, quindi non aprire mai un PR direttamente su di esso.

**Piattaforme**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[Vedi tutte le integrazioni →](https://www.firecrawl.dev/integrations)

**Ti manca il tuo strumento preferito?** [Apri una issue](https://github.com/firecrawl/firecrawl/issues) e faccelo sapere!

### Risorse

- [Documentazione](https://docs.firecrawl.dev)
- [Riferimento API](https://docs.firecrawl.dev/api-reference/introduction)
- [Playground](https://firecrawl.dev/playground)
- [Changelog](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) fa scrape, crawl e map dalla tua macchina senza database, code o container, e raggiunge Firecrawl Cloud quando i tuoi agenti IA hanno bisogno di ricerca o Alexandria. Si installa da crates.io. Servono Rust e un compilatore C: su macOS significa `xcode-select --install`, su Debian o Ubuntu `build-essential`.

```bash
cargo install firecrawl-local
```

Se non hai Rust, [Firecrawl Cloud](#firecrawl-cloud) esegue lo stesso scrape senza nulla da compilare e senza registrazione.

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

Fai lo scrape di una pagina e stampa il suo markdown.

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

Fai il crawl di un sito e salva un file markdown per ogni pagina.

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

Elenca tutti gli URL di un sito.

```bash
firecrawl-local map https://firecrawl.dev
```

Le pagine che richiedono JavaScript vengono renderizzate nel Chrome o Chromium già presente sulla tua macchina, e anche PDF e documenti Office vengono analizzati localmente. Senza un browser, le pagine statiche funzionano comunque e una pagina che ne avesse bisogno restituisce un avviso.

### Aggiungilo al tuo agente IA

`init` trova Claude Code, Claude Desktop, Cursor, Windsurf, Gemini CLI e Codex sulla tua macchina e aggiunge Firecrawl Local a ciascuno come server MCP. Fa il backup di ogni file di configurazione prima di iniziare, e il server MCP richiede Node.js 22 o superiore.

```bash
firecrawl-local init
```

Riavvia il tuo strumento IA dopo. I suoi strumenti di scrape, crawl, map e batch scrape girano sulla tua macchina, mentre gli altri strumenti Firecrawl passano da Firecrawl Cloud.

### Esegui l'API Firecrawl su localhost

`serve` risponde all'API Firecrawl v2 sulla porta 3002, quindi il codice scritto per Firecrawl funziona con esso senza modifiche e le rotte locali non richiedono API key.

```bash
firecrawl-local serve
```

Punta qualsiasi SDK Firecrawl su di esso impostando l'API URL.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

Il [README di Firecrawl Local](apps/local) copre ogni comando e opzione, i default di sicurezza per `serve` e l'esecuzione in Docker. Passa a [Firecrawl Cloud](#firecrawl-cloud) quando ti servono JSON strutturato, Interact, l'Agent o una scala che eccede una singola macchina.

---

## Cosa gira dove

| Funzionalità | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown, HTML, HTML grezzo e link | Aggiunge JSON strutturato, riassunti, screenshot e azioni nel browser |
| [Crawl](#crawl), [Map](#map) e [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDF e documenti Office | ✅ | ✅, più [Parse](https://docs.firecrawl.dev/features/parse) per i file caricati |
| [Search](#search) | Attraverso Firecrawl Cloud, senza account | ✅ |
| [Alexandria](#alexandria) | Attraverso Firecrawl Cloud dopo `firecrawl-local login` | ✅ |
| [Interact](#interact), [Agent](#agent) e [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

Scrape, crawl e map girano sulla tua macchina. Per default, uno scrape a pagina singola che non si carica lì viene invece recuperato da Firecrawl Cloud e marcato `"source": "firecrawl-cloud"` nel risultato. Quelle chiamate Cloud funzionano senza account a una velocità limitata, e `firecrawl-local login` le associa al tuo account Firecrawl. Imposta `FIRECRAWL_CLOUD=off` per tenere tutto sulla tua macchina.

---

## Self-hosting

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) è il modo più semplice per eseguire Firecrawl da te. Se vuoi davvero il server Firecrawl completo con le sue code, i suoi worker e i suoi database, tutto si trova comunque in questo repository e puoi eseguirlo sulla tua infrastruttura. Se preferisci non gestire nulla, [Firecrawl Cloud](#firecrawl-cloud) ti dà ogni funzionalità senza configurazione.

Il server si esegue con Docker Compose insieme a Redis, PostgreSQL e un servizio browser, e la [guida al self-hosting](https://docs.firecrawl.dev/contributing/self-host) ti accompagna dal checkout al tuo primo scrape.

[SELF_HOST.md](SELF_HOST.md) elenca i servizi e le impostazioni per la versione del repository in uso, e per distribuzioni più grandi si possono usare i [manifest Kubernetes](examples/kubernetes/cluster-install) o la [chart Helm](examples/kubernetes/firecrawl-helm). Alexandria gira su Firecrawl Cloud, quindi il server self-hosted non la include.

---

## Contribuire

Firecrawl è open source perché l'infrastruttura da cui dipendono gli agenti dovrebbe essere aperta. Issue e pull request sono benvenute. Leggi la [Guida al contributo](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md) prima di aprirne una.

### Contributori

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## Licenza

Questo progetto è concesso in licenza principalmente sotto GNU Affero General Public License v3.0 (AGPL-3.0). Gli SDK e alcuni componenti dell'interfaccia sono concessi in licenza sotto la MIT License. Vedi i file LICENSE nelle directory specifiche per i dettagli.

---

**È responsabilità esclusiva degli utenti finali rispettare le policy dei siti web durante lo scrape.** Gli utenti dovrebbero attenersi alle informative sulla privacy e ai termini d'uso applicabili. Per default, Firecrawl rispetta le direttive robots.txt. Usando Firecrawl, accetti di rispettare queste condizioni.

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ Torna in cima ↑
  </a>
</p>
