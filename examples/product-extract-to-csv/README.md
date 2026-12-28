# Product Extract to CSV

A self-contained example that extracts structured product data from one or more product pages with Firecrawl and writes the result to a CSV file.

## Features

- Scrapes product pages with a small JSON schema (`name`, `price`, `currency`, `availability`, `url`)
- Writes a clean CSV with the same columns for every page
- Fills missing or `null` fields with empty strings; if the extracted `url` is empty, the requested page URL is used
- Retries transient failures with exponential backoff, including HTTP 429 responses
- Keeps going when one URL fails and exits non-zero so a scheduler can notice
- Appends to an existing CSV when `--append` is passed

## Prerequisites

- Python 3.8+
- A Firecrawl API key from [firecrawl.dev](https://firecrawl.dev)

## Installation

```bash
cd examples/product-extract-to-csv
pip install -r requirements.txt
cp .env.example .env
```

Then edit `.env` and add your key:

```
FIRECRAWL_API_KEY=fc-your-key-here
```

## Usage

Extract one page:

```bash
python extract_products.py --url https://example.com/product --out products.csv
```

Extract several pages by repeating `--url`:

```bash
python extract_products.py \
  --url https://example.com/product-1 \
  --url https://example.com/product-2 \
  --out products.csv
```

Append to an existing file:

```bash
python extract_products.py --url https://example.com/product-3 --out products.csv --append
```

Options:

| Option | Default | Description |
| --- | --- | --- |
| `--url` | required | Product page URL (repeatable) |
| `--out` | `products.csv` | CSV output path |
| `--append` | off | Append to an existing CSV instead of overwriting |
| `--max-retries` | `3` | Retries per scrape with exponential backoff |
| `--retry-delay` | `2.0` | Base delay in seconds for the backoff |

## Example output

`products.csv`:

```csv
name,price,currency,availability,url
Example Widget,19.99,USD,In stock,https://example.com/product-1
```

Console:

```
2026-12-27 12:00:00 INFO OK https://example.com/product-1 -> {'name': 'Example Widget', 'price': '19.99', ...}
2026-12-27 12:00:02 INFO Wrote 1 row(s) to products.csv
```

## How it works

1. `extract_product()` calls `Firecrawl.scrape(url, formats=[{"type": "json", "schema": Product}])` and retries transient failures with exponential backoff.
2. `to_row()` keeps only the CSV columns, turns missing values into empty strings, and falls back to the requested URL when the extracted `url` is empty.
3. `write_rows()` writes the header when creating a new file; it appends rows only when `--append` is supplied for an existing file.
4. A failed page is logged and skipped; the script exits non-zero if any page failed so schedulers can notice.

## Notes

- Only scrape pages you are allowed to crawl, and respect each site's `robots.txt` and terms of service.
- Product data on live pages changes; the extracted fields are best-effort and may be empty when a page does not expose them.
- Do not commit `.env` or generated CSV files.
