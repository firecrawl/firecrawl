# Changelog Watcher

A Python example that watches a releases or changelog page and writes a Markdown digest of what changed since the last run.

## Features

- Scrapes a releases page to Markdown with the Firecrawl Python SDK
- Splits the page into version sections based on headings such as `## v1.2.3` or `## [1.2.3] - 2026-01-15`
- Stores a snapshot of section hashes in `snapshot.json`
- Writes `digest.md` containing only new, changed, and removed sections
- Reports scrape, snapshot, and parsing failures with a clear error instead of a traceback
- Includes offline unit tests that mock the Firecrawl client

## Installation

1. Install dependencies:

   ```
   pip install -r requirements.txt
   ```

2. Set your Firecrawl API key (get one from [firecrawl.dev](https://firecrawl.dev)):

   ```
   export FIRECRAWL_API_KEY=your_api_key_here
   ```

## Usage

Run the watcher against a releases page:

```bash
python changelog_watcher.py https://example.com/releases
```

Options:

- `--snapshot PATH` - snapshot file to read and update (default: `snapshot.json`)
- `--output PATH` - Markdown digest to write (default: `digest.md`)
- `--api-key KEY` - Firecrawl API key (defaults to `FIRECRAWL_API_KEY`)

On the first run, every version section on the page is included in `digest.md` as new. Later runs only include sections whose content changed, newly added versions, and versions that disappeared from the page. If nothing changed, `digest.md` states that there are no changes since the previous snapshot.

The snapshot only stores the version heading and the SHA-256 hash of each section, not the section content itself.

## Tests

The tests run offline against a mocked Firecrawl client:

```bash
pip install pytest
python -m pytest tests/
```

## Notes

- Section detection is heading-based, so pages whose version headings do not include a numeric version (such as `## Latest`) are not split into sections.
- The snapshot is updated after a successful run, so a failed scrape leaves the previous snapshot untouched.
- API usage may incur costs depending on your Firecrawl plan.
