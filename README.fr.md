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

🌐 **Langue :** [English](README.md) · [Français](README.fr.md)

**Infrastructure de connaissances pour rendre vos agents plus intelligents.**

Firecrawl connecte vos agents au web, et à [Alexandria](#alexandria), notre bibliothèque de tout le reste. Sur le web, votre agent peut rechercher, lire n'importe quelle page et agir sur elle. Dans Alexandria, il fait appel à des fournisseurs de données pour les dépôts d'entreprises, les décisions de justice, les articles de recherche et plus encore, et obtient la réponse directement à la source. Une seule clé, et elle fonctionne dans les outils que vos agents utilisent déjà.

Vous pouvez utiliser Firecrawl de trois façons. Ce dépôt contient le code de Firecrawl Local et du serveur auto-hébergé, ainsi que des SDK compatibles avec les trois.

- **[Firecrawl Local](#firecrawl-local).** Un seul binaire sur votre propre machine. Markdown épuré, un serveur MCP pour votre agent, et l'API Firecrawl en localhost.
- **[Firecrawl Cloud](#firecrawl-cloud).** Tout ce que fait Local, à grande échelle, sans rien à faire tourner. Cloud ajoute la recherche et [Alexandria](https://alexandria.firecrawl.dev).
- **[Self-hosting](#self-hosting).** Déployez le serveur Firecrawl complet depuis `apps/api` sur votre propre infrastructure.

Essayez-le maintenant, sans inscription ni clé API :

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_Psst. Toi, oui toi, rejoins nos stargazers :_)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="GitHub stars">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud exécute à grande échelle tout ce que fait Firecrawl Local, sans navigateur ni machine à entretenir. Il ajoute aussi la recherche, [Alexandria](#alexandria), Interact et Agent, le tout via une seule API.

- **Fonctionne sur le web réel.** Gère les pages riches en JavaScript et les applications dynamiques.
- **Rapide.** Conçu pour les agents IA temps réel.
- **Depuis la source.** Avec [Alexandria](#alexandria), votre agent fait appel à des fournisseurs de données pour les dépôts d'entreprises, les décisions de justice, les articles de recherche et plus encore.
- **Markdown épuré ou données structurées.** Plus les captures d'écran et autres, pour que vos agents IA consomment moins de jetons.

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) fonctionne sans clé API ni inscription via MCP, la CLI et l'API, avec une limite par adresse IP et par jour. Un compte gratuit ajoute 1 000 crédits par mois. Pour une clé API, inscrivez-vous sur [firecrawl.dev](https://firecrawl.dev) et essayez-le dans le [playground](https://firecrawl.dev/playground).

### Search

Recherchez sur le web et obtenez le contenu complet des résultats.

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

Obtenez du Markdown épuré, du JSON structuré, des captures d'écran et plus encore depuis n'importe quelle page.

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

Scrapez une page, puis interagissez avec elle via des prompts IA ou du code.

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

Décrivez ce dont vous avez besoin, et notre agent IA recherche, navigue et récupère l'information sans qu'aucune URL ne soit nécessaire.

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

Fournissez un schéma pour recevoir des données structurées en retour.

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

La [documentation de l'Agent](https://docs.firecrawl.dev/features/agent) couvre les URLs de départ, les niveaux d'effort et le modèle `spark-2`.

### Crawl

Parcourez un site web entier et obtenez le contenu de toutes ses pages.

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

Il renvoie un ID de tâche, et les [SDK](#sdks) l'interrogent pour vous jusqu'à la fin du crawl.

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

Découvrez instantanément toutes les URLs d'un site web.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Returns URLs ordered by relevance to "pricing"
```

### Batch Scrape

Scrapez plusieurs URLs en une fois.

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) est une bibliothèque de fournisseurs de données que vos agents peuvent appeler. Disponible sur Firecrawl Cloud. La meilleure réponse se trouve souvent à la source : les dépôts d'une entreprise, un avis de justice, un article de recherche ou le statut en direct d'un vol. Votre agent va donc à la source plutôt qu'à une page qui en parle, et chaque réponse indique d'où elle vient. Les fournisseurs de données sont rémunérés quand les agents utilisent leurs données. Tout fonctionne avec le compte Firecrawl, la clé et les crédits que vous avez déjà. Vous utilisez déjà le plugin Firecrawl ou le MCP ? Vous avez déjà Alexandria.

Votre agent découvre un outil de données, vérifie ses entrées et son prix, puis l'exécute. La découverte est gratuite, et l'exécution d'un outil consomme les crédits qui y sont indiqués. Installez-le dans votre agent IA depuis [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev), ou consultez la [documentation d'Alexandria](https://docs.firecrawl.dev/features/alexandria) pour les usages CLI, MCP, SDK et API. Firecrawl Local peut l'utiliser une fois que vous vous connectez avec `firecrawl-local login`.

### Connecter votre agent IA

La CLI Firecrawl donne à votre agent IA tous les outils Cloud en une seule commande. Elle fonctionne avec [Claude Code](https://claude.ai/code), [Antigravity](https://antigravity.google), [OpenCode](https://opencode.ai) et plus encore ; redémarrez votre agent après l'installation.

```bash
npx -y firecrawl-cli@latest init --all --browser
```

N'importe quel client MCP peut se connecter avec cette configuration.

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

Un agent IA peut inscrire son utilisateur et obtenir une clé API en récupérant la skill d'onboarding.

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

Consultez la [documentation Skill et CLI](https://docs.firecrawl.dev/sdks/cli) pour toutes les commandes, et [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) pour le MCP.

### SDKs

Les SDK couvrent toutes les fonctionnalités de Firecrawl et interrogent les tâches asynchrones pour vous. Ils fonctionnent avec Firecrawl Cloud, et avec Firecrawl Local une fois l'API URL réglée sur `http://localhost:3002`.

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

#### Autres langages

| Langage | Installation | Guide |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | `com.firecrawl:firecrawl-java` from Maven Central | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `{:firecrawl, "~> 1.0"}` in `mix.exs` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### Intégrations

**Agents et outils IA**
- [Catalogue Firecrawl Skills](https://github.com/firecrawl/skills), installé avec `npx skills add firecrawl/skills`
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

Les build skills pour intégrer Firecrawl dans du code produit se trouvent dans ce dépôt sous [`skills/`](./skills), et la CI les réplique dans le catalogue. Pour contribuer une skill, envoyez les CLI skills (y compris les research et developer index skills) à [`firecrawl/cli`](https://github.com/firecrawl/cli), les build et SDK skills au dossier `skills/` de ce dépôt, et les workflow skills à [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows). Le catalogue [`firecrawl/skills`](https://github.com/firecrawl/skills) est en lecture seule : n'y ouvrez jamais de PR directement.

**Plateformes**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[Voir toutes les intégrations →](https://www.firecrawl.dev/integrations)

**Il manque votre outil préféré ?** [Ouvrez une issue](https://github.com/firecrawl/firecrawl/issues) et faites-le-nous savoir !

### Ressources

- [Documentation](https://docs.firecrawl.dev)
- [Référence de l'API](https://docs.firecrawl.dev/api-reference/introduction)
- [Playground](https://firecrawl.dev/playground)
- [Changelog](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) scrape, crawl et mappe depuis votre propre machine, sans base de données, file d'attente ni conteneur, et il rejoint Firecrawl Cloud quand vos agents IA ont besoin de recherche ou d'Alexandria. Il s'installe depuis crates.io. Il vous faut Rust et un compilateur C, ce qui signifie `xcode-select --install` sur macOS et `build-essential` sur Debian ou Ubuntu.

```bash
cargo install firecrawl-local
```

Si vous n'avez pas Rust, [Firecrawl Cloud](#firecrawl-cloud) exécute le même scrape sans rien à compiler et sans inscription.

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

Scrapez une page et affichez son markdown.

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

Parcourez un site et enregistrez un fichier markdown par page.

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

Listez toutes les URLs d'un site.

```bash
firecrawl-local map https://firecrawl.dev
```

Les pages qui nécessitent JavaScript sont rendues par le Chrome ou Chromium déjà présent sur votre machine, et les PDF et documents Office sont aussi analysés localement. Sans navigateur, les pages statiques fonctionnent quand même et une page qui en aurait besoin revient avec un avertissement.

### L'ajouter à votre agent IA

`init` détecte Claude Code, Claude Desktop, Cursor, Windsurf, Gemini CLI et Codex sur votre machine et ajoute Firecrawl Local à chacun comme serveur MCP. Il sauvegarde d'abord chaque fichier de configuration, et le serveur MCP lui-même exige Node.js 22 ou plus récent.

```bash
firecrawl-local init
```

Redémarrez votre outil IA ensuite. Ses outils scrape, crawl, map et batch scrape tournent sur votre machine, et les autres outils Firecrawl passent par Firecrawl Cloud.

### Exécuter l'API Firecrawl en localhost

`serve` répond à l'API Firecrawl v2 sur le port 3002 : le code écrit pour Firecrawl fonctionne contre elle sans modification, et les routes locales n'exigent aucune clé API.

```bash
firecrawl-local serve
```

Dirigez n'importe quel SDK Firecrawl vers elle en réglant l'API URL.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

Le [README de Firecrawl Local](apps/local) couvre chaque commande et option, les réglages de sécurité par défaut de `serve` et son exécution dans Docker. Passez à [Firecrawl Cloud](#firecrawl-cloud) quand il vous faut du JSON structuré, Interact, l'Agent ou une échelle au-delà d'une seule machine.

---

## Ce qui tourne où

| Fonctionnalité | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown, HTML, HTML brut et liens | Ajoute du JSON structuré, des résumés, des captures d'écran et des actions navigateur |
| [Crawl](#crawl), [Map](#map) et [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDF et documents Office | ✅ | ✅, plus [Parse](https://docs.firecrawl.dev/features/parse) pour les fichiers téléversés |
| [Search](#search) | Via Firecrawl Cloud, sans compte nécessaire | ✅ |
| [Alexandria](#alexandria) | Via Firecrawl Cloud après `firecrawl-local login` | ✅ |
| [Interact](#interact), [Agent](#agent) et [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

Le scrape, le crawl et le map tournent sur votre machine. Par défaut, un scrape de page unique qui ne se charge pas là est plutôt récupéré par Firecrawl Cloud et marqué `"source": "firecrawl-cloud"` dans le résultat. Ces appels Cloud fonctionnent sans compte à un débit limité, et `firecrawl-local login` les rattache à votre compte Firecrawl. Réglez `FIRECRAWL_CLOUD=off` pour tout garder sur votre machine.

---

## Self-hosting

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) est la façon la plus simple d'exécuter Firecrawl vous-même. Si vous voulez vraiment le serveur Firecrawl complet avec ses propres files d'attente, workers et bases de données, tout vit toujours dans ce dépôt et vous pouvez le faire tourner sur votre propre infrastructure. Si vous préférez ne rien faire tourner vous-même, [Firecrawl Cloud](#firecrawl-cloud) vous donne toutes les fonctionnalités sans aucune configuration.

Le serveur tourne avec Docker Compose aux côtés de Redis, PostgreSQL et d'un service de navigateur, et le [guide d'auto-hébergement](https://docs.firecrawl.dev/contributing/self-host) vous mène du checkout à votre premier scrape.

[SELF_HOST.md](SELF_HOST.md) liste les services et les réglages pour la révision que vous avez extraite, et les déploiements plus vastes peuvent partir des [manifestes Kubernetes](examples/kubernetes/cluster-install) ou du [chart Helm](examples/kubernetes/firecrawl-helm). Alexandria tourne sur Firecrawl Cloud, donc le serveur auto-hébergé ne l'inclut pas.

---

## Contribuer

Firecrawl est open source parce que l'infrastructure dont dépendent les agents devrait l'être. Les issues et les pull requests sont les bienvenues. Veuillez lire le [guide de contribution](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md) avant d'en ouvrir une.

### Contributeurs

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## Licence

Ce projet est principalement sous licence GNU Affero General Public License v3.0 (AGPL-3.0). Les SDK et certains composants d'interface sont sous licence MIT. Consultez les fichiers LICENSE des répertoires concernés pour plus de détails.

---

**Il relève de la seule responsabilité des utilisateurs finaux de respecter les politiques des sites web lors du scraping.** Les utilisateurs sont invités à respecter les politiques de confidentialité et les conditions d'utilisation applicables. Par défaut, Firecrawl respecte les directives robots.txt. En utilisant Firecrawl, vous acceptez de vous conformer à ces conditions.

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ Haut de page ↑
  </a>
</p>