# Crawl a docs site into a Markdown knowledge base

A runnable Python example that turns a public documentation site into a folder of
Markdown files plus an `index.json` manifest, using the [Firecrawl Python SDK](https://docs.firecrawl.dev/sdks/python).

It is built for **incremental** crawls: re-running the script skips pages that were
already fetched successfully, so an interrupted run (or a weekly refresh) does not
re-spend credits on pages you already have.

## What it does

1. Calls `map()` on the start URL to discover pages (configurable page limit, optional
   include/exclude regexes).
2. Scrapes the not-yet-fetched pages in batches with `batch_scrape()` (Markdown, main
   content only).
3. Writes one `.md` file per successfully scraped page and an `index.json` with
   `url`, `title`, `file`, `fetched_at` and `status`.
4. Retries `map()` and batches on rate limits / transient errors with exponential backoff, and
   records per-page failures without aborting the whole crawl.
5. Prints a summary: `succeeded`, `failed`, `skipped`.

## Setup

```bash
cd examples/crawl-to-markdown-kb
pip install -r requirements.txt
export FIRECRAWL_API_KEY="fc-your-key"
```

Get a key at [firecrawl.dev](https://www.firecrawl.dev).

## Usage

```bash
# Crawl up to 50 pages into ./markdown-kb
python crawl_to_markdown_kb.py --url https://docs.firecrawl.dev --limit 50

# Only a section of the docs, custom output folder
python crawl_to_markdown_kb.py \
  --url https://docs.firecrawl.dev \
  --include '/sdk/' \
  --exclude '/changelog/' \
  --limit 30 \
  --out ./firecrawl-kb

# Run it again later: already-fetched pages are skipped, failed ones are retried
python crawl_to_markdown_kb.py --url https://docs.firecrawl.dev --limit 50
```

| Flag | Default | Meaning |
|---|---|---|
| `--url` | (required) | Start URL |
| `--limit` | `50` | Maximum number of pages to crawl |
| `--out` | `./markdown-kb` | Output directory |
| `--include` / `--exclude` | none | Regex filters applied to discovered URLs |
| `--batch-size` | `10` | URLs per `batch_scrape()` call |
| `--retries` | `2` | Retries per batch on rate limits / transient errors |
| `--retry-delay` | `2` | Base backoff delay in seconds |

## Output

```
markdown-kb/
├── index.json
├── sdk-python.md
└── sdk-python-crawl.md
```

`index.json`:

```json
{
  "start_url": "https://docs.firecrawl.dev",
  "updated_at": "2026-01-15T10:00:00Z",
  "pages": {
    "https://docs.firecrawl.dev/sdk/python": {
      "url": "https://docs.firecrawl.dev/sdk/python",
      "title": "Python SDK",
      "file": "sdk-python.md",
      "status": "ok",
      "chars": 8421,
      "fetched_at": "2026-01-15T09:59:12Z"
    }
  }
}
```

A page that failed keeps `"status": "failed"` with an `error` field and is retried on
the next run. Delete an entry (or the whole `index.json`) to force a re-fetch.

## How resume works

`index.json` is saved after every batch, so killing the script mid-crawl keeps the
pages that already finished. The next run maps the site again, drops every URL whose
`status` is `ok`, and only scrapes the rest — failed pages, new pages, and pages that
were never reached.

## Rate limits and errors

- Page discovery (`map()`) and batches that fail with a rate limit or a transient error
  are retried with exponential backoff (`--retry-delay`, `--retries`). If `map()` still
  fails after the retries, the script exits with status `1`.
- `--batch-size` and `--limit` must be at least `1`; `--retries` and `--retry-delay` must
  be `0` or more (`--retry-delay` also rejects `nan`/`inf`).
- Exit status is `0` when at least one page succeeded or was skipped, `1` when nothing
  succeeded or skipped (or `map()` failed), and `2` for invalid arguments or a missing
  `FIRECRAWL_API_KEY`.
- If a batch still fails, its URLs are marked `failed` and the crawl continues with
  the next batch.
- A page that comes back without Markdown is recorded as failed instead of writing an
  empty file.

## Respecting the site

- Firecrawl honours `robots.txt` by default; this example does **not** pass
  `ignore_robots_txt`, so disallowed pages are skipped by the crawler.
- Keep `--limit` small and point `--include` at the section you actually need.
- Check the site's terms of service before crawling, and cache the output instead of
  re-crawling on every run — that is exactly what the resume logic is for.
