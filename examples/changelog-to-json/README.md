# Changelog to JSON

Turn a public release page or a local changelog into a JSON feed of recent releases.

## Features

- Read files offline or fetch a public URL as Markdown through the Firecrawl REST API.
- Detect Keep a Changelog Markdown, GitHub release Markdown and JSON.
- Extract entries deterministically with Node.js built-ins, without an LLM or npm dependencies.
- Preserve source order and limit the number of entries.

## Requirements

Use Node.js 18.3 or later. Only URL mode requires a [Firecrawl API key](https://www.firecrawl.dev/app/api-keys).

## Usage

Run commands from this directory. No install step is needed.

### Local files

```sh
node changelog-to-json.js test/fixtures/keepachangelog.md --limit 1 --stdout
node changelog-to-json.js --file test/fixtures/github-releases.md --output releases.json
node changelog-to-json.js test/fixtures/releases.json --format json --stdout
```

### Public URLs

Set `FIRECRAWL_API_KEY` in your shell before running either command.

```sh
node changelog-to-json.js https://keepachangelog.com/en/1.1.0/ --limit 5
node changelog-to-json.js --url https://keepachangelog.com/en/1.1.0/ --stdout
```

### Options

| Argument | Meaning |
| --- | --- |
| `URL` or `path` | One positional source. HTTP and HTTPS select URL mode. |
| `--file <path>` | Read a UTF-8 file locally. |
| `--url <url>` | Request Markdown from Firecrawl. |
| `--output <file>` | Write or replace a file. Defaults to `CHANGELOG_OUTPUT` or `changelog.json`. |
| `--stdout` | Print JSON and skip file output. |
| `--limit <n>` | Positive integer. Defaults to `MAX_ENTRIES` or 10. |
| `--format <type>` | Choose `auto` (default), `keepachangelog`, `github-release` or `json`. |
| `--help` | Print usage. |

Choose one source. If omitted, the CLI reads `CHANGELOG_URL`. An explicit file always works offline. Missing credentials, unreadable files and zero matching releases produce an error on stderr and exit code 1.

## Output format

The top-level object contains an `entries` array. Missing values are `null`.

| Field | Meaning |
| --- | --- |
| `version` | Version or tag, including any leading `v`. |
| `date` | Release date as `YYYY-MM-DD`. Timestamps are converted to UTC. |
| `title` | First subsection, release title or JSON title. |
| `summary` | Plain text up to 280 Unicode code points, including a final `…` when shortened. |
| `link` | First inline link in the Markdown body or the JSON release URL. Relative links resolve against the input URL and stay relative for files. |

## Sample output

The first local command above produces this result from `test/fixtures/keepachangelog.md`.

```json
{
  "entries": [
    {
      "version": "2.1.0",
      "date": "2025-03-12",
      "title": "Added",
      "summary": "Added Export a route as GeoJSON. See the export guide. Changed Keep waypoint names when importing GPX files.",
      "link": "https://example.org/docs/export"
    }
  ]
}
```

## How it works

URL mode posts the page URL to Firecrawl's `/v2/scrape` endpoint with `formats: ["markdown"]`. The same parser handles returned Markdown and local text.

1. **JSON** is detected by an opening object or array of objects. Read a release array directly or under `releases`, `entries`, `versions` or `changelog`. GitHub fields such as `tag_name`, `name`, `published_at`, `body` and `html_url` map to the output fields. The CLI also reads its own output.
2. **Keep a Changelog** is selected when a heading matches `## [2.1.0] - 2025-03-12` with optional brackets. The first `###` heading supplies the title. Unreleased sections are skipped.
3. **GitHub release Markdown** is the fallback. Headings such as `## v1.4.0`, `## Release 1.3.1` and `## [v1.3.0]` start entries. A parenthesized date or a following date line can use ISO or English month notation. Text after the version supplies the title, falling back to the first body line.

The parser strips common Markdown formatting, collapses whitespace and takes the first matching entries in document order. Put newest releases first for a recent-release feed.

## Tests

```sh
npm test
```

The suite runs offline. It compares all three fixtures with saved JSON, checks round trips and exercises the CLI with a simulated Firecrawl response.

## Notes

This standalone example leaves the Firecrawl SDK and API unchanged. It expects structured release headings. Custom page layouts may need a different heading rule in `lib/parse.js`.
