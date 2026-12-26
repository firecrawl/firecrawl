# Changelog to JSON

A small Node.js script that uses [Firecrawl](https://www.firecrawl.dev) to scrape a public changelog or release-notes page and writes the most recent entries to a JSON file.

## Features

- Accepts any public changelog / release-notes URL
- Extracts structured entries: `version`, `date`, `title`, `summary`, `link`
- Writes a readable JSON file with the source URL and extraction timestamp
- Configurable entry limit and output path via CLI flags or environment variables

## Prerequisites

- Node.js 18+
- A [Firecrawl API key](https://www.firecrawl.dev/app/api-keys)

## Installation

```bash
cd examples/changelog-to-json
npm install
```

## Configuration

Set your Firecrawl API key in the environment:

```bash
export FIRECRAWL_API_KEY=fc-your-api-key
```

Or on Windows (PowerShell):

```powershell
$env:FIRECRAWL_API_KEY = "fc-your-api-key"
```

## Usage

```bash
node changelog-to-json.js <changelog-url> [--output <file>] [--limit <n>]
```

### Examples

```bash
# Basic usage — writes changelog.json in the current directory
node changelog-to-json.js https://github.com/facebook/react/blob/main/CHANGELOG.md

# Custom output file and entry limit
node changelog-to-json.js https://docs.example.com/changelog --output releases.json --limit 5

# Using environment variables instead of arguments
export CHANGELOG_URL=https://example.com/releases
export CHANGELOG_OUTPUT=changelog.json
export MAX_ENTRIES=10
node changelog-to-json.js
```

## Output

The script writes a JSON file like this:

```json
{
  "source": "https://example.com/changelog",
  "product": "Example Product",
  "extractedAt": "2026-12-26T12:00:00.000Z",
  "count": 2,
  "entries": [
    {
      "version": "v2.1.0",
      "date": "2026-12-20",
      "title": "New dashboard and faster search",
      "summary": "Added a redesigned dashboard and improved search performance.",
      "link": "https://example.com/changelog#v2-1-0"
    },
    {
      "version": "v2.0.1",
      "date": "2026-11-30",
      "title": "Bug fixes",
      "summary": "Fixed several issues reported by users.",
      "link": null
    }
  ]
}
```

## How it works

1. Validates `FIRECRAWL_API_KEY` and the changelog URL.
2. Calls `app.scrapeUrl()` with a `json` extraction format: a prompt describing the desired fields plus a JSON schema for `version`, `date`, `title`, `summary`, and `link`.
3. Keeps at most `--limit` entries (default `10`), newest first.
4. Writes the result to `--output` (default `changelog.json`).

## Troubleshooting

- **`FIRECRAWL_API_KEY is not set`** — export the key before running the script.
- **`Firecrawl did not return structured changelog data`** — the page may not be a changelog, or it may render content with JavaScript that the page does not expose in a scrapeable form. Try a different changelog URL.
- **Empty or partial entries** — some changelogs use unusual markup; adjust the `prompt` in `changelog-to-json.js` to describe that page's structure.

## License

MIT
