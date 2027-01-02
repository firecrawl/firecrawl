# Docs-site crawler → searchable offline knowledge base

Crawl a documentation site with [Firecrawl](https://docs.firecrawl.dev), store every page in a local SQLite database with an FTS5 full-text index, and search it offline from the command line — ranked results, cited source URLs, and highlighted snippets.

- **Map + scrape to Markdown** — Firecrawl discovers the site's pages (`map`) and returns clean Markdown (`scrape`).
- **Persistent full-text search** — pages live in SQLite with an FTS5 index; querying works fully offline, no embeddings and no API key at search time.
- **Content-hash dedupe + incremental re-crawl** — pages are hashed on ingest; re-running the crawler only writes and re-indexes pages whose content actually changed.
- **Stdlib + firecrawl-py only** — no other dependencies; the tests need neither an API key nor network access.

## Files

| File | Purpose |
| --- | --- |
| `db.py` | SQLite schema (pages table + FTS5 index), hash-based upsert, ranked search |
| `crawler.py` | Map → scrape → index pipeline (Firecrawl client injected for testability) |
| `crawl.py` | CLI entry point: build/refresh the knowledge base |
| `search.py` | CLI entry point: query the knowledge base offline |
| `tests/test_offline.py` | Offline unit tests with a stubbed Firecrawl client |

## Setup

Requires Python 3.10+ with a SQLite build that includes FTS5 (standard in CPython 3.12+; verify with `python -c "import sqlite3; sqlite3.connect(':memory:').execute('CREATE VIRTUAL TABLE t USING fts5(x)')"`).

```bash
cd examples/docs_site_knowledge_base
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

cp .env.example .env
# then edit .env and set FIRECRAWL_API_KEY (get one at https://firecrawl.dev)
```

## Usage

### Crawl (or refresh) a documentation site

```bash
python crawl.py --url https://docs.firecrawl.dev --db docs_kb.sqlite --limit 500
```

Re-run the same command any time to refresh the knowledge base. Unchanged pages are skipped; changed pages are re-indexed:

```
Crawling https://docs.example.com (limit 500) into docs_kb.sqlite ...
mapped 3 pages: 0 new, 1 updated, 2 unchanged, 0 failed
Knowledge base now holds 3 pages (last crawl: 2027-01-01T12:00:00+00:00).
Search it with:  python search.py --db docs_kb.sqlite "your query"
```

### Search offline

```bash
python search.py "authenticate API keys" --db docs_kb.sqlite --limit 5
```

Sample output (matches are ranked by relevance via bm25, with the source URL cited and the hit highlighted):

```
1 result(s) for 'authenticate API keys':

1. Authentication
   https://docs.example.com/auth
   # Authentication
Use [API] [keys] to [authenticate] requests.
```

## Tests (offline, no API key)

```bash
cd examples/docs_site_knowledge_base
python -m unittest discover -s tests -t . -v
```

All tests run against a stubbed Firecrawl client and a temporary SQLite file — no network, no credentials:

```
Ran 11 tests

OK
```

## Site terms & robots notes

- **Robots.txt**: Firecrawl's `map` and `scrape` endpoints respect robots.txt by default, so the crawl behaves like a well-mannered crawler. Check the target site's robots.txt if a page is unexpectedly missing.
- **Terms of use**: before republishing or embedding crawled content anywhere beyond this local index, confirm the documentation site's terms allow it (many docs sites are CC-licensed; some are not). This example keeps the content in a local SQLite file for your own search use.
- **Cost** — Every run maps the site and scrapes up to `--limit` pages, even when nothing changed. Deduplication saves database writes after scraping. Check your plan before scheduling runs. The CLI returns a failure status if any scrape fails or the map returns no eligible pages.

## How it works

1. `fc.map(site_url, limit=...)` returns the site's page URLs; links outside the site's origin are filtered out.
2. Each URL is scraped with `fc.scrape(url, formats=["markdown"], only_main_content=True)`.
3. The title and SHA-256 hash of the Markdown are compared with the stored values. New or changed pages replace their row in `pages` and their entry in the `pages_fts` FTS5 table inside one transaction; unchanged pages are not touched.
4. `search.py` runs an FTS5 `MATCH` query (user input is tokenized and quoted so it can't break the query syntax), orders by `bm25()`, and prints `snippet()` output with `[...]` markers around the hits plus the source URL.
