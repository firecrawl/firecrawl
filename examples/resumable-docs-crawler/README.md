# Resumable Docs Crawler (Markdown + `index.json`)

A self-contained Python example using the **Firecrawl Python SDK (`v2`)** to crawl a public documentation site into clean Markdown files with:

- **One `.md` file per page** + a structured **`index.json`** (`url`, `title`, `file`, `fetched_at`)
- **Crash-safe resume** — re-running skips already-fetched pages so interrupted crawls never re-spend credits
- **Rate-limit backoff & per-page error isolation** — `429` / transient timeouts retry with exponential backoff + jitter, and one bad page never kills the crawl
- **Dry-run preview** (`--dry-run`) to inspect discovered URLs before spending scrape credits

## Setup

```bash
cd examples/resumable-docs-crawler
python -m venv .venv
# Linux / macOS:
source .venv/bin/activate
# Windows (PowerShell):
.venv\Scripts\Activate.ps1

pip install -r requirements.txt
```

## Environment Variables

Copy `.env.example` to `.env` and add your Firecrawl API key:

```bash
cp .env.example .env
```

```env
FIRECRAWL_API_KEY=fc-your-api-key-here
```

Or export it directly in your shell:

```bash
export FIRECRAWL_API_KEY="fc-your-api-key-here"
```

## Usage

Preview discovered URLs without spending scrape credits:

```bash
python main.py --url https://docs.firecrawl.dev --limit 10 --dry-run
```

Crawl up to 10 pages to `./output`:

```bash
python main.py --url https://docs.firecrawl.dev --limit 10 --output ./output
```

Resume an interrupted crawl (skips already-fetched pages):

```bash
python main.py --url https://docs.firecrawl.dev --limit 10 --output ./output
```

### CLI Options

| Flag | Default | Description |
| --- | --- | --- |
| `--url` | `https://docs.firecrawl.dev` | Start URL to map and crawl |
| `--limit` | `25` | Maximum number of pages to discover/scrape |
| `--output` | `./output` | Output directory for `pages/*.md` and `index.json` |
| `--delay` | `0.5` | Delay in seconds between page scrapes |
| `--max-retries` | `3` | Max retries for rate limits and transient errors |
| `--include-subdomains` | `false` | Include subdomains during URL discovery |
| `--same-path-prefix` | `false` | Keep only URLs sharing the start URL path prefix |
| `--force` | `false` | Re-scrape pages even if already in `index.json` |
| `--dry-run` | `false` | Map URLs and show pending vs. skipped without scraping |

## Example Output

```text
Mapping up to 5 URLs from https://docs.firecrawl.dev ...
Discovered 5 URL(s).
[1/5] Scraping: https://docs.firecrawl.dev/introduction
[2/5] Scraping: https://docs.firecrawl.dev/features/scrape
[3/5] SKIP (already fetched): https://docs.firecrawl.dev/features/crawl
[4/5] Scraping: https://docs.firecrawl.dev/features/map
[5/5] Scraping: https://docs.firecrawl.dev/sdks/python

--- Crawl Summary ---
Mode        : live
Discovered  : 5
Succeeded   : 4
Skipped     : 1
Failed      : 0
Elapsed     : 6.42s
Output dir  : /path/to/examples/resumable-docs-crawler/output
```

Generated `output/index.json`:

```json
[
  {
    "url": "https://docs.firecrawl.dev/features/scrape",
    "title": "Scrape | Firecrawl",
    "file": "pages/features/scrape.md",
    "fetched_at": "2026-12-26T18:10:00.123456+00:00"
  }
]
```

## Running Tests

```bash
python -m unittest test_crawler.py -v
```

## Respecting Site Terms & `robots.txt`

- Always check and respect the target site's `robots.txt` and Terms of Service before crawling.
- Keep `--limit` reasonable and use `--delay` (default `0.5s`) to avoid putting excessive load on public documentation servers.
- Only crawl publicly accessible documentation you are permitted to archive or index.
