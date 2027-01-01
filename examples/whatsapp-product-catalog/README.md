# WhatsApp Product Catalog (Python)

Crawl a small shop's website with the [Firecrawl Python SDK](https://docs.firecrawl.dev/sdks/python) and turn it into two things a shop owner can use immediately:

1. **`catalog.csv`** — a WhatsApp-catalog-shaped product file (`name, price, description, link, image`)
2. **`promo_messages.txt`** — ready-to-send WhatsApp promo texts (plain text, no WhatsApp Business API account needed)

Products are extracted with a JSON schema, so there are no CSS selectors to maintain when the shop changes its theme.

## What it does

- Crawls a configurable shop or product-listing URL with a page limit and include/exclude path globs
- Extracts structured products (`name`, `price`, `currency`, `availability`, `image_url`, `product_url`, `description`) through Firecrawl's JSON format + schema
- Normalizes messy data: `$12.50` / `12,50 EUR` / `1.234,56 €` → `12.50 USD` / `12.50 EUR` / `1234.56 EUR`, `In Stock` / `sold out` / `Pre-Order` → `in stock` / `out of stock` / `preorder`, relative image/product URLs resolved against the page URL
- Dedupes products by canonical URL and by content hash (name + price + image), so a product shown on both a collection page and its own page is only written once
- Tolerates per-page failures: a page with a broken payload, a crawl error, or a robots-blocked URL never kills the run
- Prints a final summary: `Pages: 2 succeeded, 1 failed, 1 skipped | Products: 3 (1 duplicates dropped, 0 incomplete items skipped)`

## Setup

Requires Python 3.9+.

```bash
cd examples/whatsapp-product-catalog
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # then put your FIRECRAWL_API_KEY in .env, or export it
```

Get an API key at [firecrawl.dev](https://firecrawl.dev).

## Usage

```bash
export FIRECRAWL_API_KEY=fc-your-api-key

python catalog.py \
  --url https://shop.example.com \
  --limit 25 \
  --include-path "/products/*" \
  --include-path "/collections/*" \
  --exclude-path "/cart/*" \
  --exclude-path "/checkout/*" \
  --shop-name "Acme Store" \
  --out-dir out
```

Outputs:

```
out/catalog.csv
out/promo_messages.txt
```

### CLI flags

| Flag | Default | Description |
| --- | --- | --- |
| `--url` | *(required)* | Shop or product-listing URL to crawl |
| `--limit` | `25` | Maximum pages to crawl |
| `--include-path GLOB` | none | Only crawl URLs matching this path glob (repeatable) |
| `--exclude-path GLOB` | none | Skip URLs matching this path glob (repeatable) |
| `--shop-name` | `Our shop` | Shop name used in promo messages |
| `--promo-count` | `3` | How many promo messages to generate (max 3 templates) |
| `--out-dir` | `out` | Where `catalog.csv` and `promo_messages.txt` are written |
| `--timeout` | none | Overall crawl timeout in seconds |
| `--api-key` | `FIRECRAWL_API_KEY` | Firecrawl API key |
| `--api-url` | `FIRECRAWL_API_URL` | Override for self-hosted Firecrawl |

### Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `FIRECRAWL_API_KEY` | yes | Firecrawl API key (or pass `--api-key`) |
| `FIRECRAWL_API_URL` | no | Self-hosted Firecrawl endpoint (defaults to `https://api.firecrawl.dev`) |
| `SHOP_NAME` | no | Default for `--shop-name` |
| `CATALOG_PAGE_LIMIT` | no | Default for `--limit` |
| `CATALOG_OUT_DIR` | no | Default for `--out-dir` |

A `.env` file next to `catalog.py` (or in the current directory) is loaded automatically; variables already exported in your shell win. Nothing else is required beyond `firecrawl-py`.

Exit codes: `0` when at least one product was written, `1` when the crawl failed or no products were extracted, `2` for invalid arguments.

## Example output

`catalog.csv` (columns match what WhatsApp catalog imports expect):

```csv
name,price,description,link,image
Cotton Tote Bag,12.50 USD,Sturdy 12oz canvas tote with reinforced handles.,https://shop.example.com/products/tote-bag,https://shop.example.com/images/tote.jpg
Enamel Mug,8.00 USD,"350ml enamel mug, dishwasher safe.",https://shop.example.com/products/mug,https://shop.example.com/images/mug.jpg
Winter Scarf,22.00 USD,Merino blend scarf.,https://shop.example.com/products/scarf,https://shop.example.com/images/scarf.jpg
```

`promo_messages.txt` (three messages separated by `---`; `*bold*` is WhatsApp's native markup):

```text
*Acme Store* — featured this week

1. *Cotton Tote Bag* — 12.50 USD
   https://shop.example.com/products/tote-bag
2. *Enamel Mug* — 8.00 USD
   https://shop.example.com/products/mug

Reply with the product name to order.

---

*Acme Store* — price list

• Cotton Tote Bag — 12.50 USD
• Enamel Mug — 8.00 USD

Full catalog: catalog.csv

---

*Acme Store* — how to order

1. Reply with the product name and quantity.
2. We confirm price and delivery.
3. Pay on delivery or by transfer.

Out of stock right now: Winter Scarf. Ask us about restocks.

2 products ready to order.
```

Promo messages only feature in-stock products (or all products if nothing is marked in stock), while `catalog.csv` keeps every extracted product so the shop owner decides what to import.

## Tests

The unit tests are fully offline — no API key, no network, no `firecrawl-py` install required. Firecrawl responses are mocked with small in-memory fakes:

```bash
pip install pytest
python -m pytest tests -q
```

Coverage:

- price, currency and availability normalization
- extraction mapping (list, `{"products": [...]}`, single-product payloads, relative URLs, missing fields, malformed payloads)
- dedupe by canonical URL and by content hash
- `catalog.csv` column shape, quoting, and blank-price handling
- promo message generation (in-stock filtering, deterministic output, message limit)
- crawl option wiring (limit, include/exclude paths, JSON schema) and the succeeded/failed/skipped summary with per-page failures

## Respect the site and its terms

- Only crawl sites you own or have permission to scrape.
- Firecrawl respects `robots.txt` by default (`sitemap: include`, `ignore_robots_txt` is never set here). Robots-blocked URLs show up in the `skipped` count.
- Keep `--limit` small for small shops; the example defaults to 25 pages to stay cheap on credits.
- Prices, availability and product descriptions are only as accurate as the site at crawl time — spot-check `catalog.csv` before sending promos to customers.
- Product images are linked by URL, not downloaded or re-hosted. Make sure you have the right to reuse them in WhatsApp.

## Notes

- This is an example, not a production integration: it writes files only and never calls the WhatsApp Business API.
- Firecrawl's JSON extraction returns `{"products": [...]}` for the bundled schema, but the mapper also accepts a bare list or a single product object, so it keeps working if you tweak the schema.
- If no products are extracted, check `--include-path` / `--exclude-path` and whether the site renders product data client-side; you can raise `--limit` or pass `--timeout` for larger crawls.
