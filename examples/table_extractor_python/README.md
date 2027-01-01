# Table Extractor (Python)

Turn tables buried in web pages into analysis-ready data. This example
scrapes pages to Markdown with [Firecrawl](https://firecrawl.dev),
parses every GitHub-flavored Markdown table on the page, normalizes it,
infers a type per column, and writes one tidy CSV per table plus a
`manifest.json` describing everything it found.

No brittle CSS/XPath selectors, and because Firecrawl renders the page
first, it also works on JavaScript-heavy pages that plain
`requests` + HTML parsing would miss. The only dependency is
`firecrawl-py`; everything else is the Python standard library, and no
LLM key is needed beyond Firecrawl itself.

## Setup

```bash
cd examples/table_extractor_python
pip install -r requirements.txt   # just firecrawl-py
cp .env.example .env              # then put your key in .env
```

Get an API key from [firecrawl.dev](https://firecrawl.dev) and set it
in `.env`:

```bash
FIRECRAWL_API_KEY=fc-your-key-here
```

(Exporting `FIRECRAWL_API_KEY` in your shell works too.)

## Usage

Scrape one or more URLs directly:

```bash
python table_extractor.py https://example.com/pricing
python table_extractor.py https://example.com/pricing https://example.com/features --out-dir out
```

Or keep the list in a file (one URL per line, `#` comments allowed —
see `urls.example.txt`):

```bash
cp urls.example.txt urls.txt   # edit to taste
python table_extractor.py --urls-file urls.txt --out-dir out
```

A summary table is printed at the end. If one URL fails, the rest
still run; the failure is reported in the summary and in
`manifest.json` under `errors`.

## What it does to each table

1. **Parse** — every GFM table in the scraped Markdown (tables inside
   fenced code blocks are ignored; escaped pipes `\|` in cells work).
2. **Normalize** — trims whitespace, pads ragged rows (rows wider
   than the header widen the table under generated `column_<n>`
   headers — extra cells are preserved, never truncated), drops
   fully-empty rows and columns (a header-only or all-empty table
   keeps its shape, with empty headers renamed `column_1`, …), and
   de-duplicates headers (`price`, `price_2`, …; empty headers become
   `column_3`, …).
3. **Infer types** — one type per column: `integer`, `float`,
   `boolean`, `date` (ISO 8601), or `string`. Thousands separators
   (`1,234`), currency symbols/codes (`$1,299.50`, `USD 9`), percent
   signs (`12.5%` → `12.5`, face value), and accounting negatives
   (`(1,234)` → `-1234`) are handled. Integers mixed with floats widen
   to `float`; anything ambiguous (e.g. `01/15/2024`) stays `string`,
   and values that don't parse are written unchanged.
4. **Write** — one CSV per table with type-converted values, plus
   `manifest.json`. String cells starting with `=`, `+`, `-` or `@`
   are apostrophe-escaped so a spreadsheet can't evaluate scraped
   text as a formula (genuine negative numbers stay numeric). URLs
   differing only by query string get a short hash suffix in the
   filename so their CSVs can't overwrite each other.

## Sample input / output

Given a page whose Markdown contains:

```markdown
| Plan | Price | Seats | Active | Since |
| --- | ---: | ---: | :---: | --- |
| Free | $0 | 1 | true | 2024-01-15 |
| Pro | $1,299.50 | 10 | true | 2024-06-01 |
| Team | $2,499 | 25 | false | 2025-02-20 |
```

you get `out/example-com-pricing-table-1.csv`:

```csv
Plan,Price,Seats,Active,Since
Free,0.0,1,True,2024-01-15
Pro,1299.5,10,True,2024-06-01
Team,2499.0,25,False,2025-02-20
```

and `out/manifest.json`:

```json
{
  "generated_at": "2027-01-01T00:00:00+00:00",
  "tables": [
    {
      "source_url": "https://example.com/pricing",
      "table_index": 1,
      "file": "example-com-pricing-table-1.csv",
      "row_count": 3,
      "column_count": 5,
      "columns": [
        {"name": "Plan", "type": "string"},
        {"name": "Price", "type": "float"},
        {"name": "Seats", "type": "integer"},
        {"name": "Active", "type": "boolean"},
        {"name": "Since", "type": "date"}
      ],
      "scraped_at": "2027-01-01T00:00:00+00:00"
    }
  ],
  "errors": []
}
```

The CSVs drop straight into pandas, a spreadsheet, or a database
loader; the manifest tells your pipeline where each table came from
and what shape it has.

## Tests

The unit tests are fully offline — Firecrawl responses are mocked with
Markdown fixtures, so no API key (and not even `firecrawl-py`) is
needed:

```bash
python -m unittest discover -s tests -v
# or, if you have pytest installed (it is not a dependency):
python -m pytest tests -q
```

They cover table parsing (including mixed ``` / ~~~ code fences),
header normalization, type inference, ragged rows widening the
table, empty rows/columns, CSV formula-injection escaping,
query-string filename collisions, CSV/manifest writing, both
Firecrawl SDK generations, and per-URL failure handling.

## Please scrape responsibly

Only scrape public pages you have the right to use. Respect each
site's terms of service and `robots.txt`, keep request rates modest,
and don't use this to collect personal data or content behind a
login/paywall you don't have access to. When in doubt, ask the site
owner first.
