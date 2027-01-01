<h3 align="center">
  <a name="readme-top"></a>
  <img
    src="https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/firecrawl_logo.png"
    height="200"
  >
</h3>

<div align="center">
  <a href="https://github.com/firecrawl/firecrawl/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/firecrawl/firecrawl" alt="Лицензия">
  </a>
  <a href="https://pepy.tech/project/firecrawl-py">
    <img src="https://static.pepy.tech/badge/firecrawl-py" alt="Скачивания">
  </a>
  <a href="https://GitHub.com/firecrawl/firecrawl/graphs/contributors">
    <img src="https://img.shields.io/github/contributors/firecrawl/firecrawl.svg" alt="Участники проекта на GitHub">
  </a>
  <a href="https://firecrawl.dev">
    <img src="https://img.shields.io/badge/Visit-firecrawl.dev-orange" alt="Перейти на firecrawl.dev">
  </a>
</div>

<div>
  <p align="center">
    <a href="https://twitter.com/firecrawl">
      <img src="https://img.shields.io/badge/Follow%20on%20X-000000?style=for-the-badge&logo=x&logoColor=white" alt="Подписаться в X" />
    </a>
    <a href="https://www.linkedin.com/company/104100957">
      <img src="https://img.shields.io/badge/Follow%20on%20LinkedIn-0077B5?style=for-the-badge&logo=linkedin&logoColor=white" alt="Подписаться в LinkedIn" />
    </a>
    <a href="https://discord.gg/firecrawl">
      <img src="https://img.shields.io/badge/Join%20our%20Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Присоединиться к нашему серверу Discord" />
    </a>
  </p>
</div>

<div align="center">
  <p>
    <a href="README.md">English</a> |
    <a href="README.ru.md">Русский</a>
  </p>
</div>

---

# **🔥 Firecrawl**

**Доступ к знаниям для ваших ИИ-агентов.**

Firecrawl подключает агентов к интернету и к нашей библиотеке источников данных [Alexandria](#alexandria). В интернете агент может искать информацию, читать страницы и выполнять на них действия. Через Alexandria он обращается к поставщикам данных и получает сведения из первоисточников — отчётности компаний, судебных документов, научных статей и других материалов. Для всего этого нужен один ключ, а работать можно в привычных для агента инструментах.

У Firecrawl есть три варианта использования. В этом репозитории находятся исходный код Firecrawl Local и сервера для самостоятельного развёртывания, а также SDK, которые поддерживают все три варианта.

- **[Firecrawl Local](#firecrawl-local).** Один исполняемый файл на вашем компьютере. Вы получаете очищенный Markdown, MCP-сервер для агента и доступ к API Firecrawl на localhost.
- **[Firecrawl Cloud](#firecrawl-cloud).** Все возможности Local для больших объёмов данных без необходимости запускать что-либо у себя. В облаке также доступны поиск и [Alexandria](https://alexandria.firecrawl.dev).
- **[Самостоятельное развёртывание](#самостоятельное-развёртывание).** Запустите полноценный сервер Firecrawl из каталога `apps/api` на своей инфраструктуре.

Попробуйте прямо сейчас без регистрации и ключа API.

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

_Понравился проект? Поставьте нам звезду на GitHub :)_

<a href="https://github.com/firecrawl/firecrawl">
  <img src="https://img.shields.io/github/stars/firecrawl/firecrawl.svg?style=social&label=Star&maxAge=2592000" alt="Звёзды на GitHub">
</a>

---

## Firecrawl Cloud

Firecrawl Cloud позволяет использовать все возможности Firecrawl Local в большом масштабе. Вам не придётся обслуживать браузер или сервер. Через тот же API доступны поиск, [Alexandria](#alexandria), Interact и Agent.

- **Работа с динамическими сайтами.** Firecrawl обрабатывает веб-приложения и страницы, на которых много JavaScript.
- **Быстрый отклик.** Сервис рассчитан на ИИ-агентов, работающих в реальном времени.
- **Данные из первоисточников.** Через [Alexandria](#alexandria) агент запрашивает у поставщиков данных отчётность компаний, судебные документы, научные статьи и другие материалы.
- **Очищенный Markdown и структурированные данные.** Можно также получать снимки экрана и выбирать другие форматы, чтобы агент тратил меньше токенов.

[Firecrawl Keyless](https://www.firecrawl.dev/blog/firecrawl-keyless-launch) работает без регистрации и ключа API через MCP, командную строку и API. Для каждого IP-адреса действует суточный лимит. Бесплатная учётная запись даёт ещё 1 000 кредитов в месяц. Чтобы получить ключ API, зарегистрируйтесь на [firecrawl.dev](https://firecrawl.dev) и попробуйте его в [интерактивной среде](https://firecrawl.dev/playground).

### Поиск (Search)

Найдите информацию в интернете и получите полное содержимое страниц из результатов поиска.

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

### Извлечение данных со страницы (Scrape)

Получите очищенный Markdown, структурированный JSON, снимки экрана и другие данные с любой страницы.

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

### Взаимодействие со страницей (Interact)

Извлеките данные со страницы, а затем выполняйте на ней действия с помощью запросов к ИИ или кода.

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

### Поиск с помощью агента (Agent)

Опишите, что вам нужно. ИИ-агент сам найдёт подходящие страницы, перейдёт по ссылкам и соберёт данные. Указывать URL не требуется.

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

Чтобы получить структурированные данные, передайте схему.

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

В [документации Agent](https://docs.firecrawl.dev/features/agent) описаны начальные URL, уровни интенсивности поиска и модель `spark-2`.

### Обход сайта (Crawl)

Обойдите весь сайт и получите содержимое каждой страницы.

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

В ответ вы получите идентификатор задания. Библиотеки [SDK](#sdk) автоматически проверяют его состояние до завершения обхода.

```json
{
  "success": true,
  "id": "123-456-789",
  "url": "https://api.firecrawl.dev/v2/crawl/123-456-789"
}
```

### Карта сайта (Map)

Быстро получите список всех URL на сайте.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_key="fc-YOUR_API_KEY")

result = app.map("https://firecrawl.dev", search="pricing")
# Returns URLs ordered by relevance to "pricing"
```

### Пакетное извлечение данных (Batch Scrape)

Соберите данные сразу с нескольких URL.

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

[Firecrawl Alexandria](https://alexandria.firecrawl.dev) — библиотека поставщиков данных, к которым могут обращаться ваши агенты. Она доступна в Firecrawl Cloud. За ответом агент идёт прямо к источнику, будь то отчётность компании, решение суда, научная статья или текущий статус рейса. В каждом ответе указано, откуда получены сведения. Поставщики получают оплату, когда агенты используют их данные. Для доступа подходят ваша учётная запись Firecrawl, ключ и кредиты. Если вы уже используете плагин Firecrawl или MCP, Alexandria у вас уже есть.

Агент находит инструмент для работы с данными, проверяет его входные параметры и стоимость, а затем запускает. Поиск инструментов бесплатный. При запуске списывается указанное в описании число кредитов. Подключите Alexandria к своему ИИ-агенту на [alexandria.firecrawl.dev](https://alexandria.firecrawl.dev) или откройте [документацию Alexandria](https://docs.firecrawl.dev/features/alexandria) с примерами для CLI, MCP, SDK и API. В Firecrawl Local доступ появляется после входа с помощью `firecrawl-local login`.

### Подключение ИИ-агента

С помощью Firecrawl CLI можно одной командой подключить к ИИ-агенту все облачные инструменты. Поддерживаются [Claude Code](https://claude.ai/code), [Antigravity](https://antigravity.google), [OpenCode](https://opencode.ai) и другие агенты. После установки перезапустите агента.

```bash
npx -y firecrawl-cli@latest init --all --browser
```

Так можно подключить любой MCP-клиент.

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

ИИ-агент может зарегистрировать пользователя и получить ключ API, загрузив инструкцию по подключению в формате навыка.

```bash
curl -s https://firecrawl.dev/agent-onboarding/SKILL.md
```

Все команды перечислены в [документации по навыкам и CLI](https://docs.firecrawl.dev/sdks/cli). О подключении по MCP см. [firecrawl-mcp-server](https://github.com/firecrawl/firecrawl-mcp-server).

### SDK

Библиотеки SDK поддерживают все функции Firecrawl и автоматически проверяют состояние асинхронных заданий. Они работают с Firecrawl Cloud, а если указать адрес API `http://localhost:3002`, то и с Firecrawl Local.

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

#### Другие языки

| Язык | Установка | Руководство |
|----------|---------|-------|
| Go | `go get github.com/firecrawl/firecrawl/apps/go-sdk` | [Go SDK](https://docs.firecrawl.dev/sdks/go) |
| Java | `com.firecrawl:firecrawl-java` из Maven Central | [Java SDK](https://docs.firecrawl.dev/sdks/java) |
| Rust | `cargo add firecrawl` | [Rust SDK](https://docs.firecrawl.dev/sdks/rust) |
| Ruby | `gem install firecrawl-sdk` | [Ruby SDK](https://docs.firecrawl.dev/sdks/ruby) |
| .NET | `dotnet add package firecrawl-sdk` | [.NET SDK](https://docs.firecrawl.dev/sdks/dotnet) |
| PHP | `composer require firecrawl/firecrawl-sdk` | [PHP SDK](https://docs.firecrawl.dev/sdks/php) |
| Elixir | `{:firecrawl, "~> 1.0"}` в файле `mix.exs` | [Elixir SDK](https://docs.firecrawl.dev/sdks/elixir) |

### Интеграции

**ИИ-агенты и инструменты**
- [Каталог навыков Firecrawl](https://github.com/firecrawl/skills) — установка командой `npx skills add firecrawl/skills`
- [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli)
- [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server)

Навыки для интеграции Firecrawl в код приложений хранятся в каталоге [`skills/`](./skills) этого репозитория. Система CI копирует их в общий каталог. Если хотите предложить навык для CLI (включая навыки для исследований и индекса разработчиков), отправьте PR в [`firecrawl/cli`](https://github.com/firecrawl/cli). Навыки для разработки и SDK добавляйте в папку `skills/` этого репозитория, а навыки для рабочих процессов — в [`firecrawl/firecrawl-workflows`](https://github.com/firecrawl/firecrawl-workflows). Каталог [`firecrawl/skills`](https://github.com/firecrawl/skills) доступен только для чтения. Отправлять PR в него напрямую не нужно.

**Платформы**
- [Lovable](https://docs.lovable.dev/integrations/firecrawl)
- [Zapier](https://zapier.com/apps/firecrawl/integrations)
- [n8n](https://n8n.io/integrations/firecrawl/)

[Все интеграции →](https://www.firecrawl.dev/integrations)

**Не нашли свой инструмент?** [Создайте задачу на GitHub](https://github.com/firecrawl/firecrawl/issues) и расскажите нам о нём!

### Полезные ссылки

- [Документация](https://docs.firecrawl.dev)
- [Справочник по API](https://docs.firecrawl.dev/api-reference/introduction)
- [Интерактивная среда](https://firecrawl.dev/playground)
- [История изменений](https://firecrawl.dev/changelog)

---

## Firecrawl Local

[Firecrawl Local](apps/local) извлекает данные, обходит сайты и составляет их карты на вашем компьютере. База данных, очередь и контейнеры не нужны. Если ИИ-агенту требуется поиск или Alexandria, Firecrawl Local обращается к Firecrawl Cloud. Пакет устанавливается с crates.io. Понадобятся Rust и компилятор C. В macOS установить компилятор можно командой `xcode-select --install`, в Debian и Ubuntu — с помощью пакета `build-essential`.

```bash
cargo install firecrawl-local
```

Если у вас нет Rust, выполните тот же запрос через [Firecrawl Cloud](#firecrawl-cloud). Сборка и регистрация не требуются.

```bash
npx -y firecrawl-cli@latest scrape https://firecrawl.dev
```

Извлеките содержимое страницы и выведите его в формате Markdown.

```bash
firecrawl-local scrape https://firecrawl.dev --markdown
```

Обойдите сайт и сохраните каждую страницу в отдельный файл Markdown.

```bash
firecrawl-local crawl https://docs.firecrawl.dev --limit 50 --out ./pages
```

Получите список всех URL сайта.

```bash
firecrawl-local map https://firecrawl.dev
```

Страницы, которым нужен JavaScript, загружаются в установленном на компьютере Chrome или Chromium. Документы PDF и Office также обрабатываются локально. Без браузера статические страницы по-прежнему доступны. Если для страницы был нужен браузер, вы получите предупреждение.

### Подключение локальной версии к ИИ-агенту

Команда `init` находит на вашем компьютере Claude Code, Claude Desktop, Cursor, Windsurf, Gemini CLI и Codex и добавляет Firecrawl Local как MCP-сервер в каждый из них. Сначала она создаёт резервную копию каждого файла настроек. Для самого MCP-сервера требуется Node.js 22 или новее.

```bash
firecrawl-local init
```

После настройки перезапустите ИИ-инструмент. Извлечение данных с одной или нескольких страниц, обход и построение карты сайта выполняются на вашем компьютере. Остальные инструменты обращаются к Firecrawl Cloud.

### Запуск API Firecrawl на localhost

Команда `serve` запускает сервер с API Firecrawl v2 на порту 3002. Существующий код для Firecrawl работает без изменений, а локальные запросы не требуют ключа API.

```bash
firecrawl-local serve
```

Чтобы подключить любую библиотеку SDK Firecrawl, укажите адрес локального API.

```python
from firecrawl import Firecrawl

app = Firecrawl(api_url="http://localhost:3002")
print(app.scrape("https://firecrawl.dev").markdown)
```

В [README Firecrawl Local](apps/local) описаны все команды и параметры, стандартные настройки безопасности `serve` и запуск в Docker. Если вам нужны структурированные данные в JSON, Interact, Agent или ресурсы нескольких машин, используйте [Firecrawl Cloud](#firecrawl-cloud).

---

## Где выполняются операции

| Возможность | Firecrawl Local | Firecrawl Cloud |
|---------|-----------------|-----------------|
| [Извлечение данных](#извлечение-данных-со-страницы-scrape) | Markdown, HTML, исходный HTML и ссылки | Дополнительно доступны структурированный JSON, сводки, снимки экрана и действия в браузере |
| [Обход сайта](#обход-сайта-crawl), [карта сайта](#карта-сайта-map) и [пакетное извлечение](#пакетное-извлечение-данных-batch-scrape) | ✅ | ✅ |
| Документы PDF и Office | ✅ | ✅, а также [Parse](https://docs.firecrawl.dev/features/parse) для загруженных файлов |
| [Поиск](#поиск-search) | Через Firecrawl Cloud без учётной записи | ✅ |
| [Alexandria](#alexandria) | Через Firecrawl Cloud после входа с помощью `firecrawl-local login` | ✅ |
| [Interact](#взаимодействие-со-страницей-interact), [Agent](#поиск-с-помощью-агента-agent) и [Monitor](https://docs.firecrawl.dev/features/monitoring) | | ✅ |

Извлечение данных, обход и построение карты сайта выполняются на вашем компьютере. Если при извлечении данных с одной страницы её не удаётся загрузить локально, по умолчанию запрос выполняет Firecrawl Cloud. В результате появится отметка `"source": "firecrawl-cloud"`. Облачные запросы доступны без учётной записи с ограничением частоты. После выполнения `firecrawl-local login` они учитываются в вашей учётной записи Firecrawl. Чтобы все операции оставались на вашем компьютере, задайте `FIRECRAWL_CLOUD=off`.

---

## Самостоятельное развёртывание

![Сравнение версии с открытым кодом и облачного сервиса](https://raw.githubusercontent.com/firecrawl/firecrawl/main/img/open-source-cloud.png)

Проще всего запустить Firecrawl у себя с помощью [Firecrawl Local](#firecrawl-local). Если нужен полноценный сервер Firecrawl со своими очередями, рабочими процессами и базами данных, всё необходимое есть в этом репозитории. Сервер можно развернуть на собственной инфраструктуре. В [Firecrawl Cloud](#firecrawl-cloud) все функции доступны без самостоятельной установки и настройки.

Сервер запускается через Docker Compose вместе с Redis, PostgreSQL и службой браузера. В [руководстве по самостоятельному развёртыванию](https://docs.firecrawl.dev/contributing/self-host) описаны все шаги от получения исходного кода до первого запроса.

В файле [SELF_HOST.md](SELF_HOST.md) перечислены сервисы и настройки для вашей версии кода. Для более крупных развёртываний можно взять за основу [манифесты Kubernetes](examples/kubernetes/cluster-install) или [чарт Helm](examples/kubernetes/firecrawl-helm). Alexandria работает в Firecrawl Cloud и в состав сервера для самостоятельного развёртывания не входит.

---

## Участие в разработке

Мы открыли исходный код Firecrawl, потому что считаем важным открытый доступ к инфраструктуре, от которой зависят агенты. Будем рады сообщениям о проблемах и предложениям изменений. Перед отправкой ознакомьтесь с [руководством для участников](https://github.com/firecrawl/firecrawl/blob/main/CONTRIBUTING.md).

### Участники проекта

<a href="https://github.com/firecrawl/firecrawl/graphs/contributors">
  <img alt="Участники проекта" src="https://contrib.rocks/image?repo=firecrawl/firecrawl"/>
</a>

---

## Лицензия

Основная часть проекта распространяется на условиях GNU Affero General Public License v3.0 (AGPL-3.0). Для SDK и некоторых компонентов интерфейса действует лицензия MIT. Подробности приведены в файлах LICENSE в соответствующих каталогах.

---

**Ответственность за соблюдение правил сайтов при сборе данных полностью лежит на конечном пользователе.** Рекомендуем соблюдать применимые политики конфиденциальности и условия использования. По умолчанию Firecrawl учитывает директивы robots.txt. Используя Firecrawl, вы соглашаетесь выполнять эти условия.

<p align="right" style="font-size: 14px; color: #555; margin-top: 20px;">
  <a href="#readme-top" style="text-decoration: none; color: #007bff; font-weight: bold;">
    ↑ Наверх ↑
  </a>
</p>
