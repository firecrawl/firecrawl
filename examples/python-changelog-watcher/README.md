# Python example: changelog watcher

Scrape one or more public changelog / releases pages to Markdown with the
Firecrawl Python SDK, diff them section-by-section against a saved
snapshot, and emit a `digest.md` with only the sections that were added,
changed or removed since the last run. Built for cron: you read the digest
only when something actually shipped.

## Setup

```bash
pip install firecrawl-py
export FIRECRAWL_API_KEY=fc-...   # from firecrawl.dev
```

## Usage

```bash
# Watch one page (first run creates snapshot.json, digest lists everything)
python3 changelog_watcher.py https://example.com/changelog

# Watch several pages in one run / one snapshot
python3 changelog_watcher.py https://a.example/releases https://b.example/changelog

# Custom paths, digest to stdout, or check without updating the snapshot
python3 changelog_watcher.py URL --snapshot state.json --digest -
python3 changelog_watcher.py URL --dry-run

# Offline: diff a local Markdown file (no API key, no credits)
python3 changelog_watcher.py --markdown-file page.md
```

Exit codes: `0` no changes, `10` changes found, `1` error. A failed scrape
never updates the snapshot, so the next successful run still reports the
changes you missed. The snapshot is written atomically (temp file +
rename).

Example digest:

```markdown
# Changelog digest

## Source: https://example.com/changelog

### [added] v1.1

New feature.

### [removed] v0.9

_This section disappeared from the page._
```

## How it works

1. `Firecrawl.scrape(url, formats=["markdown"])` (the older
   `FirecrawlApp.scrape_url` shape is also handled).
2. Markdown is split into heading sections; duplicate headings are kept
   apart in document order.
3. Each section body is normalized before hashing — whitespace, tracking
   query parameters (`utm_*`, `ref`, `source`) and "last updated"
   timestamps are stripped, so cosmetic scrape churn does not read as a
   release change.
4. SHA-256 hashes are compared with `snapshot.json`; only
   added/changed/removed sections go into the digest.

## Scheduling

```cron
# Every morning at 9: mail yourself only when something changed
0 9 * * * cd ~/watcher && python3 changelog_watcher.py https://example.com/changelog || [ $? -eq 10 ] && cat digest.md
```

One scrape per URL per run, so cost is one credit per watched page per
check. Respect the target site's terms and robots rules, and don't poll
more often than the page realistically changes.

## Tests (offline, mocked client)

```bash
python3 -m unittest discover -s tests -v   # 13 tests, no network/key
```
