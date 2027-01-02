# Job Listings Extractor

A runnable TypeScript example that uses Firecrawl to collect job listings from a public careers page and write validated structured JSON.

The script maps the careers site to find job and career pages, scrapes each page into a JSON object with Firecrawl, validates every listing, deduplicates the results, and writes them to a file.

## Output fields

Each listing contains:

- `title` — role title
- `company` — company running the careers page
- `location` — city, country, or `Remote`
- `employmentType` — full-time, part-time, contract, internship, etc.
- `applyUrl` — absolute URL to the application form or job detail page
- `postedDate` — posting date if the page states one, otherwise `null`

Fields the page does not state are returned as `null`. Unknown URLs or malformed listings are dropped with a warning.

`sample-output.json` shows the expected output shape. Reading it needs no API key.

## Prerequisites

- Node.js 20 or newer
- A Firecrawl API key

## Setup

```bash
npm install
cp .env.example .env
```

Add your key to `.env`:

```
FIRECRAWL_API_KEY="fc-..."
```

## Run

```bash
npm run start -- https://example.com/careers
```

Optional flags:

- `--out <file>` — output path (default: `job-listings.json`)
- `--max-pages <n>` — maximum number of career pages to scrape (default: `25`)

For example:

```bash
npm run start -- https://example.com/careers --out listings.json --max-pages 10
```

The script prints the number of pages scanned, the number of listings kept, and how many duplicates were removed.

## Checks

```bash
npm run typecheck
npm test
```

The checks use the repository's sample data and make no network calls.

## How it works

1. `map` discovers career and job URLs on the careers site.
2. `scrape` extracts the listings from each page using the JSON schema in `src/schema.ts`.
3. `src/extract.ts` resolves relative apply URLs and validates each listing with Zod.
4. `src/dedupe.ts` normalizes apply URLs, removes tracking parameters, and merges duplicate listings.
