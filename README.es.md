<h3 align="center">
  <a name="readme-top"></a>
  <img
    src="https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/firecrawl_logo.png"
    height="200"
  >
</h3>

<div align="center">
  <a href="https://github.com/firecrawl/firecrawl/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/firecrawl/firecrawl" alt="Licencia">
  </a>
  <a href="https://pepy.tech/project/firecrawl-py">
    <img src="https://static.pepy.tech/badge/firecrawl-py" alt="Descargas">
  </a>
  <a href="https://GitHub.com/firecrawl/firecrawl/graphs/contributors">
    <img src="https://img.shields.io/github/contributors/firecrawl/firecrawl.svg" alt="Contribuidores de GitHub">
  </a>
  <a href="https://firecrawl.dev">
    <img src="https://img.shields.io/badge/Visit-firecrawl.dev-orange" alt="Visita firecrawl.dev">
  </a>
</div>

<div>
  <p align="center">
    <a href="https://twitter.com/firecrawl">
      <img src="https://img.shields.io/badge/Follow%20on%20X-000000?style=for-the-badge&logo=x&logoColor=white" alt="Síguenos en X" />
    </a>
    <a href="https://www.linkedin.com/company/104100957">
      <img src="https://img.shields.io/badge/Follow%20on%20LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white" alt="Síguenos en LinkedIn" />
    </a>
    <a href="https://discord.gg/firecrawl">
      <img src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Únete a nuestro Discord" />
    </a>
  </p>
</div>

---

# **🔥 Firecrawl**

**Infraestructura de conocimiento para hacer más inteligentes a tus agentes.**

Firecrawl conecta tus agentes a la web y a [Alexandria](#alexandria), nuestra biblioteca de todo lo demás. En la web, tu agente puede buscar, leer cualquier página y actuar sobre ella. En Alexandria, llama a proveedores de datos para filings de empresas, registros judiciales, papers de investigación y más, y obtiene la respuesta desde la fuente. Es una sola key, y funciona en las herramientas que tus agentes ya usan.

Puedes usar Firecrawl de tres formas. Este repo contiene el código de Firecrawl Local y del servidor autoalojado, junto con los SDKs que funcionan con las tres.

- **[Firecrawl Local](#firecrawl-local).** Un binario en tu propia máquina. Markdown limpio, un servidor MCP para tu agente y la API de Firecrawl en localhost.
- **[Firecrawl Cloud](#firecrawl-cloud).** Todo lo que hace Local, a escala, sin nada que ejecutar. Cloud añade búsqueda y [Alexandria](https://alexandria.firecrawl.dev).
- **[Self-hosting](#self-hosting).** Despliega el servidor completo de Firecrawl desde `apps/api` en tu propia infraestructura.

Pruébalo ahora, sin registro ni API key:

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_Pst. Ey, tú, únete a nuestros stargazers :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="Estrellas de GitHub">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud ejecuta todo lo que hace Firecrawl Local a escala, sin navegador ni máquina propia que cuidar. También añade búsqueda, [Alexandria](#alexandria), Interact y Agent, todo mediante una sola API.

- **Funciona en la web real.** Maneja páginas con mucho JavaScript y apps dinámicas.
- **Rápido.** Construido para agentes de IA en tiempo real.
- **Desde la fuente.** Con [Alexandria](#alexandria), tu agente llama a proveedores de datos para filings de empresas, registros judiciales, papers y más.
- **Markdown limpio o datos estructurados.** Además capturas y más, para que tus agentes de IA gasten menos tokens.

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) funciona sin API key ni registro en MCP, la CLI y la API, con límite por dirección IP por día. Una cuenta gratuita añade 1,000 créditos al mes. Para una API key, regístrate en [firecrawl.dev](https://firecrawl.dev) y pruébalo en el [playground](https://firecrawl.dev/playground).

### Search

Busca en la web y obtén el contenido completo de los resultados.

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

### Scrape

Obtén Markdown limpio, JSON estructurado, capturas y más de cualquier página.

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

Firecrawl ayuda a los agentes de IA a buscar, raspar e interactuar con la web.

## Features
- Search: encuentra información en toda la web
- Scrape: datos limpios de cualquier página
- Interact: haz clic, navega y opera páginas
- Agent: recolección autónoma de datos
```

### Interact

Raspa una página y luego interactúa con ella usando prompts de IA o código.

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

### Agent

Describe lo que necesitas y nuestro agente de IA lo busca, navega y recupera sin URLs requeridas.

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

Pasa un schema para recibir datos estructurados de vuelta.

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

La [documentación de Agent](https://docs.firecrawl.dev/features/agent) cubre URLs iniciales, niveles de esfuerzo y el modelo `spark-2`.

### Crawl

Raspa un sitio entero y obtén el contenido de todas las páginas.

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

Devuelve un job ID, y los [SDKs](#sdks) lo consultan por ti hasta que el crawl termine.

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Map

Descubre todas las URLs de un sitio al instante.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Devuelve URLs ordenadas por relevancia a "pricing"
```

### Batch Scrape

Raspa muchas URLs a la vez.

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) es una biblioteca de proveedores de datos que tus agentes pueden llamar. Disponible en Firecrawl Cloud. La mejor respuesta suele vivir en la fuente, como los filings de una empresa, una opinión judicial, un paper o el estado en vivo de un vuelo. Así tu agente va a la fuente en vez de a una página sobre ella, y cada respuesta muestra de dónde vino. Los proveedores de datos cobran cuando los agentes usan sus datos. Todo corre sobre la cuenta, key y créditos de Firecrawl que ya tienes. ¿Usas ya el plugin o MCP de Firecrawl? Ya tienes Alexandria.

Tu agente descubre una herramienta de datos, revisa sus entradas y precio, luego la ejecuta. El descubrimiento es gratis, y ejecutar una herramienta usa los créditos listados en ella. Instálala en tu agente de IA desde [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev), o mira la [documentación de Alexandria](https://docs.firecrawl.dev/features/alexandria) para uso en CLI, MCP, SDK y API. Firecrawl Local puede usarla cuando inicies sesión con `firecrawl-local login`.

### Conecta tu agente de IA

La CLI de Firecrawl le da a tu agente de IA cada herramienta de Cloud con un comando. Funciona con [Claude Code](https://claude.ai/code), [Antigravity](https://antigravity.google), [OpenCode](https://opencode.ai) y más, así que reinicia tu agente tras instalar.

```bash
npx -y firecrawl-cli@latest init --all --browser
```

Cualquier cliente MCP puede conectar con esta config.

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

Un agente de IA puede registrar a su usuario y obtener una API key haciendo fetch del onboarding skill.

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

Mira la [documentación de Skill y CLI](https://docs.firecrawl.dev/sdks/cli) para cada comando, y [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server) para MCP.

### SDKs

Los SDKs cubren cada característica de Firecrawl y consultan los jobs async por ti. Funcionan con Firecrawl Cloud y con Firecrawl Local cuando fijas la API URL a `http://localhost:3002`.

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

#### Más lenguajes

| Lenguaje | Install | Guía |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | `com.firecrawl:firecrawl-java` desde Maven Central | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `{:firecrawl, "~> 1.0"}` en `mix.exs` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### Integraciones

**Agentes y herramientas de IA**
- [Firecrawl Skills Catalog](https://github.com/firecrawl/skills), instalado con `npx skills add firecrawl/skills`
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

Los build skills para integrar Firecrawl en código de producto viven en este repo bajo [`skills/`](./skills), y CI los espeja al catálogo. Para contribuir un skill, manda los CLI skills (incluidos los de research y developer index) a [`firecrawl/cli`](https://github.com/firecrawl/cli), los build y SDK skills a la carpeta `skills/` de este repo, y los workflow skills a [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows). El catálogo en [`firecrawl/skills`](https://github.com/firecrawl/skills) es read-only, así que nunca abras un PR contra él directamente.

**Plataformas**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[Ver todas las integraciones →](https://www.firecrawl.dev/integrations)

**¿Falta tu herramienta favorita?** [Abre un issue](https://github.com/firecrawl/firecrawl/issues) y cuéntanos.

### Recursos

- [Documentación](https://docs.firecrawl.dev)
- [API Reference](https://docs.firecrawl.dev/api-reference/introduction)
- [Playground](https://firecrawl.dev/playground)
- [Changelog](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) raspa, hace crawl y mapea desde tu propia máquina sin base de datos, cola ni contenedor, y alcanza Firecrawl Cloud cuando tus agentes de IA necesitan búsqueda o Alexandria. Se instala desde crates.io. Necesitas Rust y un compilador C, que en macOS significa `xcode-select --install` y en Debian o Ubuntu significa `build-essential`.

```bash
cargo install firecrawl-local
```

Si no tienes Rust, [Firecrawl Cloud](#firecrawl-cloud) ejecuta el mismo scrape sin nada que construir y sin registro.

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

Raspa una página e imprime su markdown.

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

Haz crawl de un sitio y guarda un archivo markdown por página.

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

Lista todas las URLs de un sitio.

```bash
firecrawl-local map https://firecrawl.dev
```

Las páginas que necesitan JavaScript se renderizan en el Chrome o Chromium que ya tienes en tu máquina, y los PDF y documentos Office también se parsean localmente. Sin navegador, las páginas estáticas siguen funcionando y una página que necesitaba uno vuelve con un aviso.

### Añádelo a tu agente de IA

`init` encuentra Claude Code, Claude Desktop, Cursor, Windsurf, Gemini CLI y Codex en tu máquina y añade Firecrawl Local a cada uno como servidor MCP. Hace backup de cada archivo de config primero, y el servidor MCP en sí necesita Node.js 22 o nuevo.

```bash
firecrawl-local init
```

Reinicia tu herramienta de IA después. Sus herramientas de scrape, crawl, map y batch scrape corren en tu máquina, y las otras herramientas de Firecrawl van a Firecrawl Cloud.

### Corre la API de Firecrawl en localhost

`serve` responde la API Firecrawl v2 en el puerto 3002, así que el código escrito para Firecrawl corre contra él sin cambios y las rutas locales no necesitan API key.

```bash
firecrawl-local serve
```

Apunta cualquier SDK de Firecrawl a él fijando la API URL.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

El [README de Firecrawl Local](apps/local) cubre cada comando y opción, los defaults de seguridad para `serve` y correrlo en Docker. Pasa a [Firecrawl Cloud](#firecrawl-cloud) cuando necesites JSON estructurado, Interact, el Agent o escala más allá de una máquina.

---

## Qué corre dónde

| Característica | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Scrape](#scrape) | Markdown, HTML, HTML crudo y enlaces | Añade JSON estructurado, resúmenes, capturas y acciones de navegador |
| [Crawl](#crawl), [Map](#map) y [Batch Scrape](#batch-scrape) | ✅ | ✅ |
| PDF y documentos Office | ✅ | ✅, más [Parse](https://docs.firecrawl.dev/features/parse) para archivos subidos |
| [Search](#search) | Vía Firecrawl Cloud, sin cuenta | ✅ |
| [Alexandria](#alexandria) | Vía Firecrawl Cloud tras `firecrawl-local login` | ✅ |
| [Interact](#interact), [Agent](#agent) y [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

Scraping, crawling y mapping corren en tu máquina. Por defecto un scrape de una página que no carga ahí lo obtiene Firecrawl Cloud en vez y se marca `"source": "firecrawl-cloud"` en el resultado. Esas llamadas Cloud funcionan sin cuenta a una tasa limitada, y `firecrawl-local login` las pone en tu cuenta de Firecrawl. Fija `FIRECRAWL_CLOUD=off` para mantener todo en tu máquina.

---

## Self-hosting

![Open Source vs Cloud](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

[Firecrawl Local](#firecrawl-local) es la forma más fácil de correr Firecrawl tú mismo. Si de verdad quieres el servidor completo de Firecrawl con sus colas, workers y bases de datos, todo eso sigue viviendo en este repo y puedes correrlo en tu propia infraestructura. Si prefieres no correr nada tú mismo, [Firecrawl Cloud](#firecrawl-cloud) te da cada característica sin setup.

El servidor corre con Docker Compose junto a Redis, PostgreSQL y un servicio de navegador, y la [guía de self-hosting](https://docs.firecrawl.dev/contributing/self-host) te lleva del checkout a tu primer scrape.

[SELF_HOST.md](SELF_HOST.md) lista los servicios y ajustes para la revisión que chequeaste, y despliegues mayores pueden empezar desde los [Kubernetes manifests](examples/kubernetes/cluster-install) o el [Helm chart](examples/kubernetes/firecrawl-helm). Alexandria corre en Firecrawl Cloud, así que el servidor autoalojado no lo incluye.

---

## Contribuir

Firecrawl es open source porque la infraestructura de la que dependen los agentes debería ser abierta. Issues y pull requests son bienvenidos. Por favor lee la [Guía de Contribución](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md) antes de abrir uno.

### Contribuidores

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="contributors" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## Licencia

Este proyecto está licenciado principalmente bajo la GNU Affero General Public License v3.0 (AGPL-3.0). Los SDK y algunos componentes de UI están licenciados bajo la MIT License. Mira los archivos LICENSE en directorios específicos para detalles.

---

**Es responsabilidad exclusiva de los usuarios finales respetar las políticas de los sitios web al raspar.** Se recomienda a los usuarios adherirse a las políticas de privacidad y términos de uso aplicables. Por defecto, Firecrawl respeta las directivas robots.txt. Al usar Firecrawl, aceptas cumplir estas condiciones.

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ Volver arriba ↑
  </a>
</p>