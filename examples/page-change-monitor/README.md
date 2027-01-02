# Page Change Monitor

A small, self-contained example that uses the Firecrawl Python SDK to watch a public page for changes. Each run scrapes the page to Markdown, compares it with the previous snapshot, and prints a unified diff of the changed lines.

## Features

- Scrape any public page to Markdown with the Firecrawl Python SDK
- Keep a snapshot history on disk (`.monitor/history/`) and a `latest.md`
- Print a unified diff of the changed lines when the page changes
- Detect "no change" with a SHA-256 digest so repeated checks are cheap to inspect
- Retry transient failures with exponential backoff (including HTTP 429 responses)
- Run once (cron/scheduler friendly) or continuously with `--interval`

## Prerequisites

- Python 3.8+
- A Firecrawl API key from [firecrawl.dev](https://firecrawl.dev)

## Installation

```bash
cd examples/page-change-monitor
pip install -r requirements.txt
cp .env.example .env
```

Then edit `.env` and add your key:

```
FIRECRAWL_API_KEY=fc-your-key-here
```

## Usage

Run once (for example from cron every hour):

```bash
python monitor.py --url https://example.com/pricing --once
```

Run continuously, checking every hour:

```bash
python monitor.py --url https://example.com/pricing --interval 3600
```

Stop with `Ctrl+C`.

Useful options:

| Option | Default | Description |
| --- | --- | --- |
| `--url` | required | Public page to monitor |
| `--interval` | `0` | Seconds between checks; `0` runs once |
| `--state-dir` | `.monitor` | Where snapshots, history and `state.json` live |
| `--max-retries` | `3` | Retries per scrape with exponential backoff |
| `--retry-delay` | `2.0` | Base delay in seconds for the backoff |
| `--ignore-whitespace` | off | Ignore trailing whitespace when comparing snapshots |

## Example output

First run (no previous snapshot yet):

```
2026-12-27 12:00:00 INFO First snapshot for https://example.com/pricing - no diff to show
```

Second run after the page changed:

```diff
--- https://example.com/pricing (previous)
+++ https://example.com/pricing (current)
@@ -12,7 +12,7 @@
 ## Pro
-- **$20** / month
+- **$25** / month
```

When nothing changed:

```
2026-12-27 13:00:00 INFO No changes for https://example.com/pricing (checked 20261227T120000123456Z)
```

## How it works

1. `scrape_markdown()` calls `Firecrawl.scrape(url, formats=["markdown"])` and retries only transient failures (rate limits, 5xx, transport errors) with exponential backoff; deterministic 4xx errors are raised immediately.
2. `check_once()` normalizes the Markdown, hashes it, and compares the digest with `state.json`.
3. On the first call, or when the digest changed, the previous snapshot (`latest.md`) and the current one are passed to `difflib.unified_diff`, and the new snapshot is written to `.monitor/history/`.
4. With `--interval 0` the script exits after one check, so it can be driven by cron, systemd timers, or any scheduler.

## Notes

- Only scrape pages you are allowed to crawl, and respect each site's `robots.txt` and terms of service.
- The monitor stores Markdown snapshots locally; do not commit `.monitor/` or `.env` (both are ignored).
- Firecrawl handles JavaScript rendering, so a page that looks empty in plain `curl` can still produce useful Markdown.
