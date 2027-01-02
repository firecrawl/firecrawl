#!/usr/bin/env python3
"""Idempotent Firecrawl webhook receiver (stdlib + firecrawl-py only).

Receives ``crawl.*`` and ``batch_scrape.*`` webhook deliveries, dedupes them on
``webhookId`` in SQLite, stores pages keyed by ``(job id, source URL)`` and, on
the terminal event, verifies the real job status against the REST API instead
of trusting ``payload["success"]`` (which is always ``true`` on
``crawl.completed`` / ``batch_scrape.completed``, even for cancelled or
partially failed jobs).

Run:
    python receiver.py --port 8000 --db webhook_state.sqlite3
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

SUPPORTED_EVENTS = frozenset(
    {
        "crawl.started",
        "crawl.page",
        "crawl.completed",
        "batch_scrape.started",
        "batch_scrape.page",
        "batch_scrape.completed",
    }
)
STARTED_EVENTS = {"crawl.started": "crawl", "batch_scrape.started": "batch_scrape"}
PAGE_EVENTS = frozenset({"crawl.page", "batch_scrape.page"})
TERMINAL_EVENTS = {"crawl.completed": "crawl", "batch_scrape.completed": "batch_scrape"}
MAX_BODY_BYTES = 1_048_576  # 1 MiB
MAX_DRAIN_BYTES = 8 * MAX_BODY_BYTES
SOCKET_TIMEOUT_SECONDS = 10

SCHEMA = """
CREATE TABLE IF NOT EXISTS deliveries (
    webhook_id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    job_id TEXT NOT NULL,
    received_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
    job_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    started_at TEXT,
    terminal_event_at TEXT,
    verified_status TEXT,
    verified_completed INTEGER,
    verified_total INTEGER,
    verified_at TEXT,
    verification_json TEXT
);

CREATE TABLE IF NOT EXISTS pages (
    job_id TEXT NOT NULL,
    url TEXT NOT NULL,
    title TEXT,
    markdown TEXT,
    ok INTEGER NOT NULL DEFAULT 1,
    error TEXT,
    late INTEGER NOT NULL DEFAULT 0,
    first_seen_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (job_id, url)
);
"""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class Store:
    """Small SQLite-backed store for deliveries, pages, and job state.

    Writes run in explicit transactions (``BEGIN IMMEDIATE``), so a delivery
    claim and the mutations it triggers are committed atomically: a crash
    mid-processing rolls everything back and the Firecrawl retry is processed
    normally instead of being dropped as a duplicate.
    """

    def __init__(self, path: str = ":memory:"):
        self._lock = threading.RLock()
        self._tx_depth = 0
        self._conn = sqlite3.connect(
            path, check_same_thread=False, isolation_level=None
        )
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.executescript(SCHEMA)

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    @contextmanager
    def transaction(self) -> Iterator[None]:
        """Atomic write scope. Nested calls join the outer transaction."""
        with self._lock:
            if self._tx_depth == 0:
                self._conn.execute("BEGIN IMMEDIATE")
            self._tx_depth += 1
            try:
                yield
            except BaseException:
                self._tx_depth -= 1
                if self._tx_depth == 0:
                    self._conn.execute("ROLLBACK")
                raise
            else:
                self._tx_depth -= 1
                if self._tx_depth == 0:
                    self._conn.execute("COMMIT")

    def claim_delivery(self, webhook_id: str, event_type: str, job_id: str) -> bool:
        """Record a delivery. Returns False when webhookId was already seen."""
        with self.transaction():
            cursor = self._conn.execute(
                "INSERT OR IGNORE INTO deliveries "
                "(webhook_id, event_type, job_id, received_at) VALUES (?, ?, ?, ?)",
                (webhook_id, event_type, job_id, _now_iso()),
            )
            return cursor.rowcount == 1

    def record_started(self, job_id: str, kind: str) -> None:
        with self.transaction():
            self._conn.execute(
                "INSERT INTO jobs (job_id, kind, started_at) VALUES (?, ?, ?) "
                "ON CONFLICT(job_id) DO UPDATE SET "
                "started_at = COALESCE(jobs.started_at, excluded.started_at)",
                (job_id, kind, _now_iso()),
            )

    def record_terminal(self, job_id: str, kind: str) -> None:
        with self.transaction():
            self._conn.execute(
                "INSERT INTO jobs (job_id, kind, terminal_event_at) VALUES (?, ?, ?) "
                "ON CONFLICT(job_id) DO UPDATE SET "
                "terminal_event_at = COALESCE(jobs.terminal_event_at, excluded.terminal_event_at)",
                (job_id, kind, _now_iso()),
            )

    def terminal_seen(self, job_id: str) -> bool:
        with self._lock:
            row = self._conn.execute(
                "SELECT terminal_event_at FROM jobs WHERE job_id = ?", (job_id,)
            ).fetchone()
        return bool(row and row["terminal_event_at"])

    def record_verification(self, job_id: str, summary: Dict[str, Any]) -> None:
        with self.transaction():
            self._conn.execute(
                "INSERT INTO jobs (job_id, kind, verified_status, verified_completed, "
                "verified_total, verified_at, verification_json) VALUES (?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(job_id) DO UPDATE SET "
                "verified_status = excluded.verified_status, "
                "verified_completed = excluded.verified_completed, "
                "verified_total = excluded.verified_total, "
                "verified_at = excluded.verified_at, "
                "verification_json = excluded.verification_json",
                (
                    job_id,
                    str(summary.get("kind") or "crawl"),
                    summary.get("status"),
                    summary.get("completed"),
                    summary.get("total"),
                    _now_iso(),
                    json.dumps(summary),
                ),
            )

    def verification_ok(self, job_id: str) -> bool:
        job = self.job(job_id)
        if not job:
            return False
        verification = job.get("verification") or {}
        return bool(verification.get("verified"))

    def upsert_page(
        self,
        job_id: str,
        page: Dict[str, Any],
        *,
        late: bool = False,
    ) -> None:
        now = _now_iso()
        with self.transaction():
            self._conn.execute(
                "INSERT INTO pages "
                "(job_id, url, title, markdown, ok, error, late, first_seen_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(job_id, url) DO UPDATE SET "
                "title = COALESCE(excluded.title, pages.title), "
                "markdown = COALESCE(excluded.markdown, pages.markdown), "
                "ok = excluded.ok, "
                "error = excluded.error, "
                "late = CASE WHEN pages.late = 1 OR excluded.late = 1 THEN 1 ELSE 0 END, "
                "updated_at = excluded.updated_at",
                (
                    job_id,
                    page["url"],
                    page.get("title"),
                    page.get("markdown"),
                    1 if page.get("ok") else 0,
                    page.get("error"),
                    1 if late else 0,
                    now,
                    now,
                ),
            )

    def pages_for(self, job_id: str) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT job_id, url, title, markdown, ok, error, late, first_seen_at, "
                "updated_at FROM pages WHERE job_id = ? ORDER BY url",
                (job_id,),
            ).fetchall()
        return [
            {
                "job_id": row["job_id"],
                "url": row["url"],
                "title": row["title"],
                "markdown": row["markdown"],
                "ok": bool(row["ok"]),
                "error": row["error"],
                "late": bool(row["late"]),
            }
            for row in rows
        ]

    def page_counts(self, job_id: str) -> Tuple[int, int, int]:
        """Returns (ok, failed, late) page counts for a job."""
        with self._lock:
            row = self._conn.execute(
                "SELECT "
                "COALESCE(SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END), 0) AS ok, "
                "COALESCE(SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END), 0) AS failed, "
                "COALESCE(SUM(CASE WHEN late = 1 THEN 1 ELSE 0 END), 0) AS late "
                "FROM pages WHERE job_id = ?",
                (job_id,),
            ).fetchone()
        return int(row["ok"]), int(row["failed"]), int(row["late"])

    def job(self, job_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM jobs WHERE job_id = ?", (job_id,)
            ).fetchone()
        if row is None:
            return None
        result = dict(row)
        if result.get("verification_json"):
            result["verification"] = json.loads(result["verification_json"])
        return result

    def delivery_count(self) -> int:
        with self._lock:
            row = self._conn.execute("SELECT COUNT(*) AS n FROM deliveries").fetchone()
        return int(row["n"])


def verify_signature(secret: str, body: bytes, header: Optional[str]) -> bool:
    """Verify ``X-Firecrawl-Signature: sha256=<hex>`` over the raw body bytes.

    Matches ``apps/api/src/services/webhook/delivery.ts`` (HMAC-SHA256 of the
    exact JSON payload string).
    """
    if not header:
        return False
    value = header.strip()
    prefix = "sha256="
    if not value.startswith(prefix):
        return False
    expected = hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(value[len(prefix):], expected)


def _normalize_document(
    doc: Any, event_success: bool, event_error: Optional[str]
) -> Optional[Dict[str, Any]]:
    """Flatten a page document (v0/v1 link shape or v2 Document shape)."""
    if not isinstance(doc, dict):
        return None
    source = doc.get("source")
    inner = doc.get("content") if isinstance(doc.get("content"), dict) else doc
    metadata = inner.get("metadata")
    if not isinstance(metadata, dict):
        metadata = {}
    url = (
        inner.get("url")
        or source
        or metadata.get("sourceURL")
        or metadata.get("url")
    )
    if not isinstance(url, str) or not url.strip():
        return None
    title = inner.get("title") or metadata.get("title")
    markdown = inner.get("markdown")
    doc_error = inner.get("error")
    error = event_error or doc_error
    ok = bool(event_success) and not doc_error
    return {
        "url": url.strip(),
        "title": title if isinstance(title, str) else None,
        "markdown": markdown if isinstance(markdown, str) else None,
        "ok": ok,
        "error": (
            error if isinstance(error, str) else (str(error) if error else None)
        ),
    }


def parse_event(payload: Any) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Validate a webhook payload. Returns (event, error_message)."""
    if not isinstance(payload, dict):
        return None, "payload must be a JSON object"
    event_type = payload.get("type")
    if not isinstance(event_type, str) or event_type not in SUPPORTED_EVENTS:
        return None, f"unsupported or missing event type: {event_type!r}"
    webhook_id = payload.get("webhookId")
    if not isinstance(webhook_id, str) or not webhook_id.strip():
        return None, "missing webhookId"
    success = payload.get("success")
    if not isinstance(success, bool):
        return None, "missing boolean 'success'"
    if "data" not in payload:
        return None, "missing 'data'"
    raw_data = payload["data"]
    if not isinstance(raw_data, list):
        return None, "'data' must be a list"
    job_id = payload.get("id") or payload.get("jobId")
    if not isinstance(job_id, str) or not job_id.strip():
        return None, "missing job id ('id' or 'jobId')"
    error = payload.get("error")
    if error is not None and not isinstance(error, str):
        return None, "'error' must be a string"

    pages: List[Dict[str, Any]] = []
    if event_type in PAGE_EVENTS:
        for index, doc in enumerate(raw_data):
            page = _normalize_document(doc, success, error)
            if page is None:
                return None, f"data[{index}] is not a valid page document"
            pages.append(page)
    elif event_type in TERMINAL_EVENTS:
        # v2 completed payloads may include documents; v0 sends an empty list.
        for doc in raw_data:
            page = _normalize_document(doc, True, None)
            if page is not None:
                pages.append(page)

    return {
        "type": event_type,
        "webhook_id": webhook_id.strip(),
        "job_id": job_id.strip(),
        "success": success,
        "error": error,
        "pages": pages,
    }, None


def _get(obj: Any, key: str, default: Any = None) -> Any:
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def _serialize_error(item: Any) -> Dict[str, Any]:
    if hasattr(item, "model_dump"):
        try:
            return item.model_dump(mode="json")
        except Exception:  # pragma: no cover - defensive
            pass
    if isinstance(item, dict):
        return dict(item)
    return {"error": str(item)}


def _no_pagination() -> Any:
    """Avoid auto-paginating every result page just to read the final status."""
    try:
        from firecrawl.v2.types import PaginationConfig

        return PaginationConfig(auto_paginate=False)
    except Exception:
        return None


def _status_call(fn: Callable[..., Any], job_id: str, pagination: Any) -> Any:
    if pagination is None:
        return fn(job_id)
    return fn(job_id, pagination_config=pagination)


def verify_terminal_status(job_id: str, kind: str, client: Any) -> Dict[str, Any]:
    """Fetch the authoritative final status and errors for a finished job.

    ``crawl.completed`` / ``batch_scrape.completed`` always carry
    ``success: true``, even when pages failed or the job was cancelled, so the
    receiver asks the API for the real status instead of trusting the event.
    """
    pagination = _no_pagination()
    if kind == "batch_scrape":
        status_resp = _status_call(client.get_batch_scrape_status, job_id, pagination)
        errors_resp = client.get_batch_scrape_errors(job_id)
    else:
        status_resp = _status_call(client.get_crawl_status, job_id, pagination)
        errors_resp = client.get_crawl_errors(job_id)

    errors = [_serialize_error(item) for item in (_get(errors_resp, "errors", []) or [])]
    robots_blocked = [str(item) for item in (_get(errors_resp, "robots_blocked", []) or [])]
    return {
        "jobId": job_id,
        "kind": kind,
        "verified": True,
        "status": _get(status_resp, "status", None),
        "completed": _get(status_resp, "completed", 0),
        "total": _get(status_resp, "total", 0),
        "errors": errors,
        "robotsBlocked": robots_blocked,
    }


def _default_client() -> Any:
    from firecrawl import Firecrawl

    return Firecrawl(timeout=10)


def default_verifier(job_id: str, kind: str) -> Dict[str, Any]:
    return verify_terminal_status(job_id, kind, _default_client())


def verify_terminal(
    job_id: str,
    kind: str,
    store: Store,
    verifier: Optional[Callable[[str, str], Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    if verifier is None:
        verifier = default_verifier
    try:
        summary = dict(verifier(job_id, kind))
        summary.setdefault("jobId", job_id)
        summary.setdefault("kind", kind)
        summary["verified"] = True
    except Exception as exc:  # noqa: BLE001 - never fail the webhook delivery
        summary = {
            "jobId": job_id,
            "kind": kind,
            "verified": False,
            "error": str(exc),
        }
    store.record_verification(job_id, summary)
    return summary


def format_summary(
    summary: Dict[str, Any], pages_ok: int, pages_failed: int, late_pages: int
) -> str:
    """One-line truthful summary for the terminal event."""
    if not summary.get("verified"):
        head = (
            f"[terminal] {summary.get('kind')} job {summary.get('jobId')}: "
            f"verification FAILED ({summary.get('error')})"
        )
    else:
        errors = summary.get("errors") or []
        robots = summary.get("robotsBlocked") or []
        head = (
            f"[terminal] {summary.get('kind')} job {summary.get('jobId')}: "
            f"verified status={summary.get('status')} "
            f"(completed={summary.get('completed')}/{summary.get('total')}, "
            f"errors={len(errors)}, robotsBlocked={len(robots)})"
        )
    return (
        f"{head} — stored pages ok={pages_ok} failed={pages_failed} "
        f"late={late_pages}"
    )


def _finish_terminal(
    job_id: str,
    kind: str,
    store: Store,
    verifier: Optional[Callable[[str, str], Dict[str, Any]]],
    result: Dict[str, Any],
) -> Dict[str, Any]:
    summary = verify_terminal(job_id, kind, store, verifier)
    pages_ok, pages_failed, late_pages = store.page_counts(job_id)
    line = format_summary(summary, pages_ok, pages_failed, late_pages)
    print(line)
    result["verification"] = summary
    result["summary"] = line
    return summary


def handle_event(
    payload: Any,
    store: Store,
    verifier: Optional[Callable[[str, str], Dict[str, Any]]] = None,
) -> Tuple[int, Dict[str, Any]]:
    """Process one webhook delivery. Returns (http_status, response_body)."""
    event, error = parse_event(payload)
    if error is not None:
        return 400, {"error": error}
    assert event is not None

    event_type = event["type"]
    job_id = event["job_id"]
    webhook_id = event["webhook_id"]

    duplicate = False
    pages_stored = 0
    pages_failed = 0
    late = False

    # Claim + mutations commit atomically. If anything raises, the claim is
    # rolled back so Firecrawl's retry is processed instead of dropped.
    with store.transaction():
        if not store.claim_delivery(webhook_id, event_type, job_id):
            duplicate = True
        elif event_type in STARTED_EVENTS:
            store.record_started(job_id, STARTED_EVENTS[event_type])
        elif event_type in PAGE_EVENTS:
            late = store.terminal_seen(job_id)
            for page in event["pages"]:
                store.upsert_page(job_id, page, late=late)
                if page["ok"]:
                    pages_stored += 1
                else:
                    pages_failed += 1
        else:  # terminal event
            store.record_terminal(job_id, TERMINAL_EVENTS[event_type])
            for page in event["pages"]:
                store.upsert_page(job_id, page, late=False)

    if duplicate:
        result: Dict[str, Any] = {
            "status": "duplicate",
            "event": event_type,
            "jobId": job_id,
            "webhookId": webhook_id,
        }
        if event_type in TERMINAL_EVENTS and not store.verification_ok(job_id):
            # A crash between persisting the terminal event and verifying it
            # leaves the job unverified; the retried delivery resumes here.
            _finish_terminal(
                job_id, TERMINAL_EVENTS[event_type], store, verifier, result
            )
        return 200, result

    result = {
        "status": "accepted",
        "event": event_type,
        "jobId": job_id,
        "webhookId": webhook_id,
    }
    if event_type in PAGE_EVENTS:
        result.update(
            {"pagesStored": pages_stored, "pagesFailed": pages_failed, "late": late}
        )
    elif event_type in TERMINAL_EVENTS:
        _finish_terminal(job_id, TERMINAL_EVENTS[event_type], store, verifier, result)
    return 200, result


class WebhookServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        address: Tuple[str, int],
        store: Store,
        verifier: Optional[Callable[[str, str], Dict[str, Any]]] = None,
        secret: Optional[str] = None,
    ):
        self.store = store
        self.verifier = verifier
        self.secret = secret
        super().__init__(address, WebhookHandler)


class WebhookHandler(BaseHTTPRequestHandler):
    server_version = "FirecrawlWebhookReceiver/1.0"
    timeout = SOCKET_TIMEOUT_SECONDS

    def _send_json(self, status: int, body: Dict[str, Any]) -> None:
        raw = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:  # noqa: N802 - stdlib naming
        if self.path.split("?", 1)[0] in ("/", "/health"):
            self._send_json(200, {"status": "ok"})
        else:
            self._send_json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802 - stdlib naming
        if self.path.split("?", 1)[0] not in ("/", "/webhook"):
            self._send_json(404, {"error": "not found"})
            return
        length_header = self.headers.get("Content-Length")
        if length_header is None:
            self._send_json(411, {"error": "Content-Length required"})
            return
        try:
            length = int(length_header)
        except ValueError:
            self._send_json(400, {"error": "invalid Content-Length"})
            return
        if length < 0 or length > MAX_BODY_BYTES:
            if 0 <= length <= MAX_DRAIN_BYTES:
                # Drain so the client can finish writing and read the 413.
                remaining = length
                while remaining > 0:
                    chunk = self.rfile.read(min(remaining, 65_536))
                    if not chunk:
                        break
                    remaining -= len(chunk)
            self.close_connection = True
            self._send_json(413, {"error": "payload too large"})
            return
        raw = self.rfile.read(length)
        server: WebhookServer = self.server  # type: ignore[assignment]
        if server.secret is not None:
            signature = self.headers.get("X-Firecrawl-Signature")
            if not verify_signature(server.secret, raw, signature):
                self._send_json(
                    401, {"error": "invalid or missing X-Firecrawl-Signature"}
                )
                return
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            self._send_json(400, {"error": f"invalid JSON: {exc}"})
            return
        try:
            status, body = handle_event(payload, server.store, server.verifier)
        except Exception as exc:  # noqa: BLE001 - transaction already rolled back
            self._send_json(500, {"error": f"internal error: {exc}"})
            return
        self._send_json(status, body)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Idempotent Firecrawl webhook receiver"
    )
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument(
        "--db", default=os.environ.get("WEBHOOK_DB", "webhook_state.sqlite3")
    )
    parser.add_argument(
        "--secret",
        default=os.environ.get("WEBHOOK_SECRET"),
        help="Shared secret for X-Firecrawl-Signature HMAC verification "
        "(env: WEBHOOK_SECRET). When unset, signatures are not verified.",
    )
    args = parser.parse_args(argv)

    store = Store(args.db)
    server = WebhookServer((args.host, args.port), store, secret=args.secret)
    print(
        f"listening on http://{args.host}:{args.port}/webhook (db={args.db})",
        flush=True,
    )
    if args.secret is None:
        print(
            "warning: WEBHOOK_SECRET/--secret is not set; "
            "X-Firecrawl-Signature verification is disabled",
            flush=True,
        )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        store.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
