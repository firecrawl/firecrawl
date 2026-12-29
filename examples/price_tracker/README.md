# Competitor price tracker

A runnable example that watches a list of product pages, records every price it
finds in a CSV ledger, and alerts a Slack or Discord channel when a price drops
past a threshold or lands below a target price.

Structured extraction does the reading: instead of CSS selectors that break on
the next redesign, the scrape asks Firecrawl for a JSON object with a price,
currency, availability and discount, and the script normalises whatever comes
back (`$1,299.00`, `1.299,00 EUR`, `1 299,00`) into a `Decimal`.

```
examples/price_tracker/
├── price_tracker.py        # the script (Firecrawl SDK + standard library)
├── test_price_tracker.py   # offline tests: no API key, no network
├── products.example.json   # copy to products.json and edit
├── .env.example            # copy to .env and edit
└── README.md
```

## Setup

```bash
python -m venv .venv && source .venv/bin/activate
pip install firecrawl-py
cp products.example.json products.json
cp .env.example .env            # then put your key in it
set -a && source .env && set +a
```

## Run

```bash
# one pass, alerts posted to the webhook in PRICE_ALERT_WEBHOOK_URL
python price_tracker.py --products products.json --history price_history.csv

# print the alert payloads instead of posting them
python price_tracker.py --products products.json --dry-run

# a 5% default threshold, or 12% for this run
python price_tracker.py --threshold 12

# only the first three products
python price_tracker.py --limit 3
```

| Flag | Default | Effect |
| --- | --- | --- |
| `--products` | `products.json` | Products file to read. |
| `--history` | `price_history.csv` | CSV ledger to append to; created with its header on the first run. |
| `--webhook-url` | `PRICE_ALERT_WEBHOOK_URL` | Slack or Discord incoming webhook. |
| `--threshold` | `5` | Default drop threshold in percent, for products without their own. |
| `--dry-run` | off | Print alert payloads instead of posting them. |
| `--limit` | `0` (all) | Scrape at most this many products. |

## Products file

```json
{
  "products": [
    {
      "name": "Aeropress Go",
      "url": "https://www.example-store.com/aeropress-go",
      "target_price": 29.95,
      "drop_threshold_percent": 10
    }
  ]
}
```

`name` and `url` are required; `target_price` and `drop_threshold_percent` are
optional per product. A plain JSON list works too. An alert fires when the price
falls by at least the product's threshold (or the run's `--threshold`), or when
the price is at or below `target_price`.

## The ledger

One row per product per run, appended, header written once:

```
scraped_at,name,url,price,currency,availability,discount_percent,change_percent
2026-12-29T09:15:02Z,Aeropress Go,https://www.example-store.com/aeropress-go,27.50,USD,in stock,8.33,-10.57
```

`change_percent` compares against the last price recorded for that URL, so the
first run has no change and never alerts on a drop. Text that came from the page
is neutralised before it is written: a product name or availability string
starting with `=`, `+`, `-` or `@` gets a leading apostrophe, so it cannot run as
a spreadsheet formula when you open the ledger. Point the script at the same
`--history` file every time; that file is the state.

## The alert

Slack gets `{"text": ...}` and Discord gets `{"content": ...}`, chosen from the
webhook host, so one flag works for both:

```
Aeropress Go: USD 27.50
was USD 30.75
-10.57% (price drop)
https://www.example-store.com/aeropress-go
```

## Schedule it

Cron, twice a day:

```cron
0 9,21 * * * cd /srv/price-tracker && /srv/price-tracker/.venv/bin/python price_tracker.py --products products.json >> tracker.log 2>&1
```

GitHub Actions, daily. The ledger has to survive between runs, so it is
cached under a stable key and restored before the scrape; the artifact is
only there so you can look at the file:

```yaml
name: price tracker
on:
  schedule: [{ cron: "0 9 * * *" }]
  workflow_dispatch:
jobs:
  track:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with: { python-version: "3.12" }
      # Restores the previous ledger; a cache save happens automatically at
      # the end of a successful job, so the next run compares against it.
      - uses: actions/cache@v4
        with:
          path: price_history.csv
          key: price-history-${{ github.run_id }}
          restore-keys: price-history-
      - run: pip install firecrawl-py
      # products.json has to exist in the repository: copy
      # examples/price_tracker/products.example.json to it, or keep your own
      # list under that path.
      - run: python examples/price_tracker/price_tracker.py --products examples/price_tracker/products.json
        env:
          FIRECRAWL_API_KEY: ${{ secrets.FIRECRAWL_API_KEY }}
          PRICE_ALERT_WEBHOOK_URL: ${{ secrets.PRICE_ALERT_WEBHOOK_URL }}
      - uses: actions/upload-artifact@v4
        with: { name: price-history, path: price_history.csv }
```

A cache is best effort: GitHub evicts entries that go unused for a week, and a
miss simply means that run has no previous price to compare against. If the
history matters more than that, commit the ledger to a private repository or
copy it to object storage instead.

## Tests

```bash
cd examples/price_tracker
python -m unittest -v test_price_tracker
```

The tests are offline by design: they cover price normalisation, threshold
boundaries, the CSV ledger, the alert payload for both webhook shapes, a failing
product that must not stop the run, and the structured-request the script sends
to Firecrawl. The Firecrawl client is replaced by a stub, so no key and no
network are needed.

## Before you point it at a site

Check the site's terms and `robots.txt`, keep the interval reasonable (twice a
day is plenty for most shops), and do not track pages behind a login. Prices
move for reasons the page may not state (regional pricing, member prices,
shipping added at checkout), so treat a drop as a signal to check the page, not
as a promise about the final cost.
