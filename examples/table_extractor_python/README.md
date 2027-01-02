# Table Extractor (Python)

Turn tables buried in web pages into analysis-ready data. This example scrapes
one or more pages to Markdown with [Firecrawl](https://docs.firecrawl.dev),
parses every GitHub-flavored Markdown table on each page, normalizes them,
infers a type per column, and writes one tidy CSV per table plus a
`manifest.json`.

No brittle CSS/XPath selectors and no HTML parsing — Firecrawl converts the
page (including JS-rendered pages) to Markdown, and this script does
deterministic post-processing on the Markdown tables. Dependencies:
`firecrawl-py` and the Python standard library only.

## What it does

1. Reads one or more URLs from CLI arguments or a `urls.txt`-style file.
2. Scrapes each page to Markdown with Firecrawl.
3. Parses every Markdown table (`| header | header |` + `|---|---|` delimiter row).
4. Normalizes each table:
   - trims whitespace in every cell,
   - renames empty headers positionally (`column_3`) and de-duplicates
     repeated headers (`price`, `price_2`),
   - drops fully-empty rows and fully-empty columns,
   - pads ragged rows/columns to a rectangular shape.
5. Infers a type per column — `integer`, `float`, `boolean`, `iso_date`, or
   `string` — handling thousands separators (`1,299`), currency symbols
   (`$`, `€`, `£`, …), percentages (`12.5%`), and parenthesized negatives
   (`(500)` → `-500`). The inferred schema is printed and recorded.
6. Writes one tidy CSV per table plus `manifest.json` (source URL, table
   index, row/column counts, inferred types, scrape timestamp), ready for
   pandas, a spreadsheet, or a database loader.
7. Handles per-URL failures gracefully — one bad page does not kill the run —
   and prints a summary table at the end.

## Setup

Requires Python 3.9+ and a Firecrawl API key
([create one here](https://www.firecrawl.dev/app/api-keys)).

```bash
pip install firecrawl

cp .env.example .env
# edit .env and set FIRECRAWL_API_KEY=fc-...
```

You can also just export the key: `export FIRECRAWL_API_KEY=fc-...`.
A local `.env` file is loaded automatically if present.

## Usage

```bash
# Scrape one or more URLs directly
python table_extractor.py https://example.com/pricing https://example.com/specs

# Or read URLs from a file (one per line, # comments allowed)
python table_extractor.py --urls-file urls.txt

# With no arguments, ./urls.txt is used if it exists
cp urls.example.txt urls.txt
# Edit urls.txt and add at least one uncommented page URL before running.
python table_extractor.py

# Choose an output directory (default: ./output)
python table_extractor.py --urls-file urls.txt --out-dir data/
```

## Sample input

`urls.txt` (see `urls.example.txt`):

```
https://docs.firecrawl.dev/examples/web-table
```

Suppose that page contains:

```markdown
| Product | Price | Released |
|---------|-------|----------|
| Widget | $1,299.99 | 2024-03-01 |
| Gadget | $49 | 2023-11-15 |
```

CSV filenames include a digest of the full URL so different queries stay separate. Formula-like text receives a leading apostrophe for spreadsheet use. Remove it only if you trust the source.

## Sample output

```
Summary
==============================================================================
URL                              TABLE    ROWS  COLS  CSV
------------------------------------------------------------------------------
https://example.com/pricing      1           2     3  example.com_pricing_23a538fde85c5907_table_1.csv
                                            types: Product:string, Price:float, Released:iso_date
------------------------------------------------------------------------------
1 table(s) written to output (manifest: manifest.json)
```

`output/example.com_pricing_23a538fde85c5907_table_1.csv`:

```csv
Product,Price,Released
Widget,"$1,299.99",2024-03-01
Gadget,$49,2023-11-15
```

`output/manifest.json` (abridged):

```json
{
  "generated_at": "2026-01-01T12:00:00+00:00",
  "tables": [
    {
      "url": "https://example.com/pricing",
      "table_index": 1,
      "csv_file": "example.com_pricing_23a538fde85c5907_table_1.csv",
      "row_count": 2,
      "column_count": 3,
      "headers": ["Product", "Price", "Released"],
      "column_types": {
        "Product": "string",
        "Price": "float",
        "Released": "iso_date"
      },
      "scraped_at": "2026-01-01T12:00:00+00:00"
    }
  ],
  "errors": []
}
```

The inferred types are advisory (they help you cast columns when loading);
cell values are written to the CSV as they appear on the page, minus
surrounding whitespace.

## Tests

The test suite is fully offline — Firecrawl responses are stubbed with
Markdown fixtures, so no API key or network access is needed:

```bash
cd examples/table_extractor_python
python -m unittest discover -s tests -v
```

## Respecting the sites you scrape

- Check each site's terms of service and `robots.txt` before scraping, and
  only scrape public pages you have the right to use.
- Firecrawl supports rate limiting and per-request options
  (see the [Firecrawl docs](https://docs.firecrawl.dev/api-reference)); be a
  polite client — scrape what you need, not everything.
- This example scrapes pages one at a time, sequentially. For large jobs,
  consider adding a small delay between URLs or using Firecrawl's batch
  endpoints.

## Notes

- Cells containing escaped pipes (`\|`) are handled; tables are detected by
  the standard GFM shape (header row + delimiter row), so no HTML/CSS
  knowledge is required.
- Ragged tables are padded; empty/duplicate headers are renamed so every
  output column has a unique, non-empty name.
- A URL whose scrape fails, or whose page contains no Markdown tables, is
  recorded in `manifest.json` under `errors` and the run continues.
