# Crawl a docs site into a local Markdown knowledge base (Python)

Crawl a documentation site with [Firecrawl](https://firecrawl.dev) and save every page as a local Markdown file with YAML frontmatter, plus an `index.md` table of contents and a machine-readable `manifest.json`.

The key design choice: instead of mapping a site and then scraping pages one by one, this example uses Firecrawl's native asynchronous crawl job (`start_crawl` / `get_crawl_status`). The job ID is persisted to `<output-dir>/.crawl-state.json` immediately after the job is created, so **resume does not spend credits again** — kill the process while it is polling, re-run the same command, and it re-attaches to the same server-side job and only rewrites pages whose content changed. (Polling still downloads the job's accumulated results each interval; see Limitations.)

## Setup

```bash
cd examples/python-docs-markdown-kb
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
export FIRECRAWL_API_KEY=fc-...   # or copy .env.example to .env
```

## Usage

```bash
# Crawl up to 100 pages into ./knowledge-base
python crawl_docs.py https://docs.example.com --limit 100
# Interrupted (Ctrl+C, crash, timeout)? Re-run the exact same command.
# It resumes the same crawl job; no new credits are spent.
python crawl_docs.py https://docs.example.com --limit 100
# Scope the crawl
python crawl_docs.py https://docs.example.com --limit 200 --include-path '^/guide/' --exclude-path '/changelog/' --max-depth 3
# Start a brand-new crawl (spends new credits)
python crawl_docs.py https://docs.example.com --limit 100 --force-new
# Validate arguments without calling the API (no key needed)
python crawl_docs.py https://docs.example.com --dry-run
```

Run `python crawl_docs.py --help` for all options (`--output-dir`, `--poll-interval`, `--timeout`, `--max-retries`, `--no-only-main-content`, ...).

## Output

```text
knowledge-base/
  index.md             table of contents with failures
  manifest.json        url / title / path / sha256 / bytes per page
  .crawl-state.json    resumable crawl job state
  index-page.md        the site root (see note below)
  guide/
    install.md         one Markdown file per page, hierarchy preserved
    config.md
```

Each page carries frontmatter, so the folder drops straight into Obsidian, a static-site generator, or an embedding/RAG pipeline:

```markdown
---
title: "Install"
source_url: "https://docs.example.com/guide/install"
crawled_at: "2026-01-01T00:00:00+00:00"
---

# Install
```

A ready-made illustration lives in [`sample-output/`](sample-output/).

> Note: the site root is stored as `index-page.md` so it cannot collide with the generated `index.md` table of contents; query-string variants and other path collisions get a short hash suffix instead of overwriting each other.

## How resume and retries work

- **State immediately after job creation.** The job ID and an options fingerprint are written (atomically, via temp-file + rename) before the first status poll. The only unresumable window is a kill between the API creating the job and that write completing.
- **Options guard.** Re-running with a different URL or crawl options against the same output directory is refused rather than silently mixing two crawls; use another `--output-dir` or `--force-new`. A `--force-new` crawl does not inherit pages from the previous manifest.
- **Incremental writes.** Pages are written as they arrive and de-duplicated by canonical URL + a hash of title and Markdown (the `crawled_at` stamp is excluded), so a resumed run only writes what is new or changed. Empty pages and HTTP >= 400 pages are recorded in `manifest.json` under `failures` instead of producing empty files.
- **Credit-safe retries.** Polling retries transient failures (429, 5xx, network) with exponential backoff and jitter. Starting a crawl only retries a 429: after a 5xx or a dropped connection the job may already exist server-side, and retrying could pay for a duplicate crawl.
- **Expired jobs and partial downloads.** If a saved job has expired (404), the script says so and asks for `--force-new` instead of silently spending credits. If a completed job's results cannot be fully paginated, it errors and keeps the state file so re-running resumes the download instead of presenting a partial knowledge base as finished.
- **Timeouts and Ctrl+C** leave the job running server-side; re-running the same command picks it back up.

## Tests

Offline unit tests (fake Firecrawl client, no API key, no network):

```bash
python -m unittest test_crawl_docs -v
```

They cover URL canonicalization (including IPv6 and invalid ports), path mapping and traversal safety, frontmatter rendering, de-duplication across timestamps, path-collision chains, the site-root/index separation, the resume flow (including that a resume never calls `start_crawl`), the options guard, `--force-new` isolation, incomplete pagination, and the retry policy.

## Limitations

- One crawl job per output directory; run separate directories for separate sites.
- Polling downloads the job's accumulated pages each interval (the SDK auto-paginates), so very large crawls may want a larger `--poll-interval`.
- Only Markdown is saved. To also keep raw HTML, add `"html"` to the `formats` list in `run_crawl` and extend `KnowledgeBase.add_document`.
