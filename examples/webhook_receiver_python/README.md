# Python Webhook Receiver Example (HMAC-Verified, Atomic SQLite)

A small, stdlib-only (+ `firecrawl-py`) webhook receiver for Firecrawl `crawl.*` and `batch_scrape.*` events that addresses every reliability and security pitfall commonly missed in webhook examples:

1. **HMAC-SHA256 verification** — validates `X-Firecrawl-Signature: sha256=<hex>` against the **raw request bytes** using `hmac.compare_digest` before JSON parsing or database writes (`401` on missing/invalid signature).
2. **Atomic idempotency** — claims `webhookId` and applies job/page updates in **one SQLite `BEGIN IMMEDIATE` transaction**. If processing crashes before commit, the transaction rolls back so Firecrawl's retry succeeds instead of being dropped as a duplicate. *(Note: terminal REST verification runs afterward in a separate transaction so network I/O never holds the SQLite write lock; if the process crashes or verification fails post-commit, the delivery stays claimed and verification is best-effort once.)*
3. **Out-of-order safety** — `crawl.page` / `batch_scrape.page` events arriving after `*.completed` are still stored and flagged with `late = 1`.
4. **Strict payload validation** — requires `type`, `webhookId`, boolean `success`, job id (`id` or `jobId`), and a `data` **list** (missing or invalid `data` returns `400`).
5. **Truthful terminal verification** — because `*.completed.success` is always `true` even on cancelled or partially failed jobs, the receiver queries the Firecrawl API (`get_crawl_status` / `get_crawl_errors` or `batch_scrape` equivalents) with a finite timeout (`Firecrawl(timeout=10)`) **outside** the write transaction and logs the real status.
6. **Safe starter script (`start_crawl.py`)** — requires an explicit public `https://` `--webhook-url` / `WEBHOOK_URL` (rejects `http://`, localhost, `*.localhost`, `*.local`, and private/non-public IPs unless `--allow-local-webhook` is passed), validates `--limit >= 1`, and rejects repeated `--url` flags in `crawl` mode.

## Setup

```bash
pip install -r requirements.txt
export FIRECRAWL_WEBHOOK_SECRET="whsec-your-secret"
export FIRECRAWL_API_KEY="fc-your-api-key"
```

On Windows PowerShell:

```powershell
$env:FIRECRAWL_WEBHOOK_SECRET="whsec-your-secret"
$env:FIRECRAWL_API_KEY="fc-your-api-key"
```

## Run the receiver

```bash
python receiver.py --host 127.0.0.1 --port 8000 --db webhook_state.sqlite3
```

You can also pass the webhook secret via `--secret` instead of `FIRECRAWL_WEBHOOK_SECRET`. Do not commit `*.sqlite3*` (or WAL `-wal`/`-shm` sidecar) files.

Expose it via a public HTTPS tunnel (e.g. `ngrok http 8000` or `cloudflared tunnel --url http://localhost:8000`). Use `--allow-unsigned` only for local debugging.

## Start a job

```bash
python start_crawl.py \
  --url https://docs.firecrawl.dev \
  --limit 5 \
  --webhook-url https://<your-tunnel-host>/webhook \
  --metadata example=webhook_receiver_python
```

For multiple URLs, pass `--mode batch_scrape` and repeat `--url`.

## HTTP responses

- `200 {"status": "accepted", ...}` — signature-verified (unless `--allow-unsigned` is used) and delivery state committed; for terminal events, check `verification.verified` for whether the follow-up REST status check succeeded
- `200 {"status": "duplicate", ...}` — `webhookId` already committed
- `400` — malformed JSON or missing/invalid required field (including `data`)
- `401` — missing or invalid `X-Firecrawl-Signature`
- `404` — unknown route
- `411` — missing `Content-Length`
- `413` — payload larger than 1 MiB (`1,048,576` bytes)

## Run offline tests

Requires only Python stdlib (no API key or network):

```bash
python -m unittest test_receiver.py -v
```
