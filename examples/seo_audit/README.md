# SEO Audit Example

Crawl a website with the [Firecrawl Python SDK](https://docs.firecrawl.dev) and produce an SEO audit report covering:

- **Page titles** — missing or duplicated across pages
- **Meta descriptions** — missing or longer than a threshold (default 160 characters)
- **H1 headings** — missing or multiple per page
- **Thin content** — pages below a word-count threshold (default 100 words)
- **Broken internal links** — links to pages that were not crawled, checked for a non-200 status, with the page each broken link was found on

Outputs:

- `seo_report.md` — human-readable summary grouped by issue type
- `seo_report.csv` — one row per page with its issues
- a console summary

Already-crawled error statuses appear in the broken link report without extra scrapes. Set `--max-link-checks 0` to skip additional link requests. Negative limits are rejected.

## Setup

1. Install dependencies (Python 3.10+):

   ```bash
   pip install -r requirements.txt
   ```

2. Set your API key. Copy `.env.example` to `.env`, fill in your key from [firecrawl.dev](https://firecrawl.dev), and load it:

   ```bash
   cp .env.example .env
   # edit .env, then:
   set -a && source .env && set +a
   ```

   Or export it directly: `export FIRECRAWL_API_KEY=fc-your-key`

## Usage

```bash
python seo_audit.py https://example.com --limit 20
```

Options:

| Flag | Default | Description |
| --- | --- | --- |
| `--limit` | `20` | Max pages to crawl. This bounds the crawl cost. |
| `--max-description-length` | `160` | Flag meta descriptions longer than this. |
| `--min-words` | `100` | Flag pages with fewer words than this. |
| `--max-link-checks` | `100` | Max uncrawled internal links to verify with separate scrapes. |
| `--output-dir` | `.` | Where `seo_report.md` / `seo_report.csv` are written. |

## Sample output

Console summary:

```
Crawling https://example.com (limit 20 pages)...
Crawled 8 pages.
Checking uncrawled internal links...

Pages crawled:        8
Pages with issues:    7
  thin content: 6
  no H1 heading: 2
  duplicate title: 2
  missing title: 1
  meta description too long: 1
  multiple H1 headings: 1
Broken internal links: 1
  404 https://example.com/legacy (found on https://example.com/)

Reports written to:
  seo_report.md
  seo_report.csv
```

`seo_report.md` (excerpt):

```markdown
# SEO Audit Report

- Site: https://example.com
- Pages crawled: 8
- Pages with issues: 7
- Broken internal links: 1
- Thresholds: max meta description 160 chars, min word count 100

## Issues by type

| Issue | Pages affected |
| --- | --- |
| thin content | 6 |
| no H1 heading | 2 |
| duplicate title | 2 |
...

## Broken internal links

| Link | Status | Found on |
| --- | --- | --- |
| https://example.com/legacy | 404 | https://example.com/ |
```

`seo_report.csv` (excerpt):

```csv
url,title,meta_description,h1_count,word_count,issues
https://example.com/,Example Domain - Home,"The home page...",1,181,
https://example.com/thin,Thin Page,A page with very little content.,1,5,"thin content (5 words, min 100)"
```

## Credit cost

- The crawl costs roughly one credit per page; `--limit` bounds it.
- Each uncrawled internal link is verified with a separate scrape (~1 credit each); `--max-link-checks` bounds this. Links that point to pages already crawled are not re-checked.
- With the defaults (`--limit 20`, `--max-link-checks 100`), a full run costs at most ~120 credits.

## Site terms and robots.txt

Firecrawl respects `robots.txt` by default when crawling. Before auditing a site you don't own, check its terms of service and robots.txt to confirm crawling is welcome, and keep `--limit` modest for large sites. This example is for auditing your own sites or sites that permit crawling.

## Tests

The audit logic is pure (stdlib-only) functions over fixture page data, so the checks can be verified offline without spending credits or setting an API key:

```bash
python -m unittest test_seo_audit -v
```
