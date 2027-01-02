# Python webhook receiver example (idempotent, with terminal-status verification)

A small, production-shaped webhook receiver for Firecrawl `crawl.*` and
`batch_scrape.*` events. It uses only the Python standard library plus
`firecrawl-py` — no web framework — so it is easy to read and copy into a real
service.

It covers the parts that usually break in webhook integrations:

- **Idempotency** — every delivery is deduped on `webhookId` in SQLite, so
  Firecrawl retries and duplicate deliveries never double-store a page. The
  delivery claim and its mutations commit in one `BEGIN IMMEDIATE` transaction,
  so a crash mid-processing rolls back and the retry is processed normally.
- **Signature verification** — when `WEBHOOK_SECRET` is configured, the
  receiver verifies `X-Firecrawl-Signature: sha256=<hex>` (HMAC-SHA256 over the
  raw body bytes, constant-time compare) before dispatching.
- **Out-of-order safety** — a `crawl.page` that arrives after
  `crawl.completed` is still stored and flagged as `late`, not dropped.
- **Truthful terminal summary** — `crawl.completed.success` (and
  `batch_scrape.completed.success`) is always `true`, even when pages failed or
  the job was cancelled. On the terminal event the receiver calls
  `GET /v2/crawl/{id}` and `GET /v2/crawl/{id}/errors` (or the
  `batch/scrape` equivalents) to get the real final status before printing a
  summary.

## Files

| File | Purpose |
| --- | --- |
| `receiver.py` | Stdlib `http.server` receiver, SQLite store, terminal-status verification, CLI |
| `start_crawl.py` | Starts a crawl (or batch scrape) with the webhook config so the loop runs end to end |
| `test_receiver.py` | Offline pytest suite (no API key, no network) |
| `requirements.txt` | `firecrawl-py` and `pytest` |

## Setup

```bash
cd examples/webhook_receiver_python
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

## Run the receiver

```bash
python receiver.py --host 127.0.0.1 --port 8000 --db webhook_state.sqlite3
# or enable signature verification:
# python receiver.py --port 8000 --secret "$WEBHOOK_SECRET"
```

It listens on `POST /webhook` (and `POST /`), exposes `GET /health`, and writes
state to `webhook_state.sqlite3` (`--db` or `WEBHOOK_DB`).

For terminal verification it reads `FIRECRAWL_API_KEY` via `firecrawl-py`
(`from firecrawl import Firecrawl`), so export your key in the receiver's
environment:

```bash
export FIRECRAWL_API_KEY=fc-...
# Optional but recommended: verify X-Firecrawl-Signature (HMAC-SHA256).
# Set it to the secret configured on your Firecrawl webhook sender.
export WEBHOOK_SECRET=...
```

If verification fails (missing key, network error), the delivery is still
acknowledged with `200` and the summary says `verification FAILED (...)` — the
job is never silently reported as successful. If the API later becomes
reachable, a retried terminal delivery resumes verification.

## Expose the receiver locally

Firecrawl delivers webhooks over the public internet, so localhost is not
reachable. Start a tunnel and use its HTTPS URL as the webhook URL:

```bash
# any tunnel works; examples:
ngrok http 8000
# or
cloudflared tunnel --url http://localhost:8000
```

Self-hosted Firecrawl additionally blocks private webhook hosts unless
`ALLOW_LOCAL_WEBHOOKS=true` is set on the API.

## Signature verification

Firecrawl signs deliveries with `X-Firecrawl-Signature: sha256=<hex>`, an
HMAC-SHA256 of the exact JSON body string (see
`apps/api/src/services/webhook/delivery.ts`). Start the receiver with
`--secret` or `WEBHOOK_SECRET` to enforce it; requests with a missing or
mismatched signature get `401` and are not recorded, so a signed retry still
succeeds. If no secret is configured, verification is disabled and a warning
is printed at startup (handy for local experiments, not for production).

## Start a crawl

In a second terminal:

```bash
export FIRECRAWL_API_KEY=fc-...
python start_crawl.py \
  --url https://docs.firecrawl.dev \
  --limit 5 \
  --webhook-url https://<your-tunnel-host>/webhook \
  --metadata example=webhook_receiver_python
```

`--webhook-url` (or `WEBHOOK_URL`) is required and must be a publicly
reachable HTTPS URL, because hosted Firecrawl delivers from the internet.
For local/self-hosted runs with `ALLOW_LOCAL_WEBHOOKS=true`, pass
`--allow-private-webhook` to permit `http://localhost:...` targets.
`start_crawl.py` sends a webhook config with the URL, optional metadata, and
an event filter (`["started", "page", "completed"]`). Pass
`--mode batch_scrape` and repeat `--url` to exercise the `batch_scrape.*`
events instead; crawl mode accepts a single URL and rejects extras.

## Events handled

| Event | What the receiver does |
| --- | --- |
| `crawl.started` / `batch_scrape.started` | Records the job in `jobs` |
| `crawl.page` / `batch_scrape.page` | Upserts each document into `pages` keyed by `(job_id, url)`; failed pages (`success: false`, or a document with its own `error`) are stored with `ok = 0` and the error message |
| `crawl.completed` / `batch_scrape.completed` | Marks the job terminal, stores any attached documents, then verifies the real status and errors via the REST API and prints a summary |

Every payload must be a JSON object with `type`, `webhookId`, boolean `success`,
a `data` list (required, even for started/completed events), and a job id
(`id`, or `jobId` for v0 payloads). Page events must contain documents with a
URL (`url`, `source`, or `metadata.sourceURL`). Malformed payloads are rejected
with `400` and are not recorded, so Firecrawl's retry can still succeed.

Responses:

- `200 {"status": "accepted", ...}` — processed
- `200 {"status": "duplicate", ...}` — `webhookId` already seen; nothing re-applied
- `400 {"error": "..."}` — malformed payload
- `401 {"error": "..."}` — missing/invalid `X-Firecrawl-Signature` (when a secret is configured)
- `404` — unknown path
- `413` — body larger than 1 MiB
- `500 {"error": "..."}` — unexpected failure; the transaction was rolled back so the retry is safe

Each connection has a 10 second socket timeout (`WebhookHandler.timeout`), and
the receiver's API calls use `Firecrawl(timeout=10)`, so a stalled peer cannot
pin worker threads forever.

## The `crawl.completed` caveat

The terminal webhook carries `"success": true` even when the crawl was
cancelled or some pages failed. Do not use it to decide whether the job
succeeded. On the terminal event `receiver.py` calls:

- `GET /v2/crawl/{id}` and `GET /v2/crawl/{id}/errors` for crawls
- `GET /v2/batch/scrape/{id}` and `GET /v2/batch/scrape/{id}/errors` for batch scrapes

and prints one line with the authoritative result:

```text
[terminal] crawl job 2c3f...: verified status=completed (completed=8/10, errors=2, robotsBlocked=1) — stored pages ok=7 failed=1 late=0
```

`status` is one of `completed`, `failed`, or `cancelled`; `errors` lists failed
URLs with their messages, and `robotsBlocked` lists URLs blocked by
`robots.txt`. The verification result is also persisted in `jobs`
(`verified_status`, `verification_json`).

## Inspecting stored data

```bash
sqlite3 webhook_state.sqlite3 \
  "select job_id, url, ok, late, error from pages order by url;"
sqlite3 webhook_state.sqlite3 \
  "select job_id, kind, verified_status, verified_completed, verified_total from jobs;"
sqlite3 webhook_state.sqlite3 \
  "select count(*) from deliveries;"
```

- `deliveries.webhook_id` is the primary key used for dedupe.
- `pages` is keyed by `(job_id, url)`; `ok = 0` rows are failed pages with an
  `error`, and `late = 1` marks pages that arrived after the terminal event.
- `jobs` holds the terminal event timestamp and verified status/errors.

## Tests

The suite is fully offline — fixture payloads for every event type, duplicate
delivery dedupe, out-of-order page-after-completed, malformed payload
rejection, HMAC signature checks, atomic rollback, batch scrape routing,
SQLite persistence, an HTTP round-trip (including 413/401 paths), start-script
URL validation, and terminal verification with the status/errors calls mocked.

```bash
cd examples/webhook_receiver_python
pytest -q
```

No `FIRECRAWL_API_KEY` and no network access are required.
