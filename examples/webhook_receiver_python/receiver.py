#!/usr/bin/env python3
"""Idempotent, HMAC-verified Firecrawl webhook receiver (stdlib + firecrawl-py only).

Receives ``crawl.*`` and ``batch_scrape.*`` webhook events, verifies
``X-Firecrawl-Signature`` (HMAC-SHA256 over raw bytes) before parsing, claims
``webhookId`` and persists all page/job state inside a single atomic SQLite
transaction, handles out-of-order deliveries safely, and verifies the real job
status via the REST API on terminal events (since ``*.completed.success`` is
always ``true`` even when pages failed or the job was cancelled).

Run:
    export FIRECRAWL_WEBHOOK_SECRET="whsec-..."
    export FIRECRAWL_API_KEY="fc-..."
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
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable, Dict, List, Optional, Tuple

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
SIGNATURE_HEADER = "X-Firecrawl-Signature"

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
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def compute_signature(raw_body: bytes, secret: str) -> str:
    """Compute Firecrawl's ``X-Firecrawl-Signature`` header value (``sha256=<hex>``)."""
    digest = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return f"sha256={digest}"


def verify_signature(raw_body: bytes, signature_header: Optional[str], secret: str) -> bool:
    """Verify ``X-Firecrawl-Signature`` against the raw request body in constant time."""
    if not signature_header or not secret:
        return False
    parts = signature_header.strip().split("=", 1)
    if len(parts) != 2:
        return False
    algo, received_hex = parts[0].strip().lower(), parts[1].strip().lower()
    if algo != "sha256" or len(received_hex) != 64:
        return False
    try:
        bytes.fromhex(received_hex)
    except ValueError:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest().lower()
    return hmac.compare_digest(received_hex, expected)


class Store:
    """SQLite-backed store with atomic per-delivery transactions."""

    def __init__(self, path: str = ":memory:"):
        self._lock = threading.Lock()
        # isolation_level=None lets us manage explicit BEGIN IMMEDIATE / COMMIT / ROLLBACK blocks.
        self._conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.executescript(SCHEMA)

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def apply_event_atomic(
        self,
        event: Dict[str, Any],
        *,
        on_before_commit: Optional[Callable[[], None]] = None,
    ) -> Tuple[bool, Dict[str, Any]]:
        """Atomically claim ``webhook_id`` and apply the event in one SQLite transaction.

        If anything fails before commit (including a simulated crash via ``on_before_commit``),
        the entire transaction rolls back — including the ``deliveries`` row — so Firecrawl's
        retry is NOT falsely dropped as a duplicate.

        Returns:
            ``(applied, meta)`` where ``applied`` is False on duplicate ``webhookId``.
        """
        event_type = event["type"]
        webhook_id = event["webhook_id"]
        job_id = event["job_id"]
        now = _now_iso()

        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                cursor = self._conn.execute(
                    "INSERT OR IGNORE INTO deliveries "
                    "(webhook_id, event_type, job_id, received_at) VALUES (?, ?, ?, ?)",
                    (webhook_id, event_type, job_id, now),
                )
                if cursor.rowcount == 0:
                    self._conn.execute("COMMIT")
                    return False, {}

                meta: Dict[str, Any] = {}
                if event_type in STARTED_EVENTS:
                    kind = STARTED_EVENTS[event_type]
                    self._conn.execute(
                        "INSERT INTO jobs (job_id, kind, started_at) VALUES (?, ?, ?) "
                        "ON CONFLICT(job_id) DO UPDATE SET "
                        "started_at = COALESCE(jobs.started_at, excluded.started_at)",
                        (job_id, kind, now),
                    )
                elif event_type in PAGE_EVENTS:
                    row = self._conn.execute(
                        "SELECT terminal_event_at FROM jobs WHERE job_id = ?", (job_id,)
                    ).fetchone()
                    late = bool(row and row["terminal_event_at"])
                    stored = 0
                    failed = 0
                    for page in event["pages"]:
                        self._upsert_page_locked(job_id, page, late=late, now=now)
                        if page["ok"]:
                            stored += 1
                        else:
                            failed += 1
                    meta.update({"pagesStored": stored, "pagesFailed": failed, "late": late})
                else:
                    kind = TERMINAL_EVENTS[event_type]
                    self._conn.execute(
                        "INSERT INTO jobs (job_id, kind, terminal_event_at) VALUES (?, ?, ?) "
                        "ON CONFLICT(job_id) DO UPDATE SET "
                        "terminal_event_at = COALESCE(jobs.terminal_event_at, excluded.terminal_event_at)",
                        (job_id, kind, now),
                    )
                    for page in event["pages"]:
                        self._upsert_page_locked(job_id, page, late=False, now=now)
                    meta["kind"] = kind

                if on_before_commit is not None:
                    on_before_commit()

                self._conn.execute("COMMIT")
                return True, meta
            except Exception:
                if self._conn.in_transaction:
                    try:
                        self._conn.execute("ROLLBACK")
                    except sqlite3.Error:
                        pass
                raise

    def _upsert_page_locked(self, job_id: str, page: Dict[str, Any], *, late: bool, now: str) -> None:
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

    def record_verification(self, job_id: str, summary: Dict[str, Any]) -> None:
        now = _now_iso()
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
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
                        now,
                        json.dumps(summary),
                    ),
                )
                self._conn.execute("COMMIT")
            except Exception:
                if self._conn.in_transaction:
                    try:
                        self._conn.execute("ROLLBACK")
                    except sqlite3.Error:
                        pass
                raise

    def pages_for(self, job_id: str) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT job_id, url, title, markdown, ok, error, late "
                "FROM pages WHERE job_id = ? ORDER BY url",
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
        """Return ``(ok, failed, late)`` page counts for a job."""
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
        or metadata.get("source_url")
        or metadata.get("url")
    )
    if not isinstance(url, str) or not url.strip():
        return None
    title = inner.get("title") or metadata.get("title")
    markdown = inner.get("markdown") if isinstance(inner.get("markdown"), str) else inner.get("content")
    doc_error = inner.get("error") or metadata.get("error")
    error = event_error or doc_error
    ok = bool(event_success) and not doc_error
    return {
        "url": url.strip(),
        "title": title if isinstance(title, str) else None,
        "markdown": markdown if isinstance(markdown, str) else None,
        "ok": ok,
        "error": error if isinstance(error, str) else (str(error) if error else None),
    }


def parse_event(payload: Any) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Validate a webhook payload. Returns ``(event, error_message)``."""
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
    if "data" not in payload or not isinstance(payload["data"], list):
        return None, "missing or invalid 'data' list"
    raw_data = payload["data"]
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
    """Fetch authoritative final status and errors for a finished crawl or batch scrape."""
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
    except Exception as exc:  # noqa: BLE001 - report failed verification truthfully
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
    return f"{head} — stored pages ok={pages_ok} failed={pages_failed} late={late_pages}"


def handle_event(
    payload: Any,
    store: Store,
    verifier: Optional[Callable[[str, str], Dict[str, Any]]] = None,
    *,
    on_before_commit: Optional[Callable[[], None]] = None,
) -> Tuple[int, Dict[str, Any]]:
    """Validate and atomically process one webhook delivery."""
    event, error = parse_event(payload)
    if error is not None:
        return 400, {"error": error}
    assert event is not None

    applied, meta = store.apply_event_atomic(event, on_before_commit=on_before_commit)
    event_type = event["type"]
    job_id = event["job_id"]
    webhook_id = event["webhook_id"]

    if not applied:
        return 200, {
            "status": "duplicate",
            "event": event_type,
            "jobId": job_id,
            "webhookId": webhook_id,
        }

    result: Dict[str, Any] = {
        "status": "accepted",
        "event": event_type,
        "jobId": job_id,
        "webhookId": webhook_id,
    }

    if event_type in PAGE_EVENTS:
        result.update(meta)
    elif event_type in TERMINAL_EVENTS:
        kind = meta["kind"]
        # Network verification runs strictly outside the SQLite write transaction.
        summary = verify_terminal(job_id, kind, store, verifier)
        pages_ok, pages_failed, late_pages = store.page_counts(job_id)
        line = format_summary(summary, pages_ok, pages_failed, late_pages)
        print(line)
        result["verification"] = summary
        result["summary"] = line

    return 200, result


class WebhookServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        address: Tuple[str, int],
        store: Store,
        *,
        webhook_secret: Optional[str] = None,
        allow_unsigned: bool = False,
        verifier: Optional[Callable[[str, str], Dict[str, Any]]] = None,
    ):
        if not webhook_secret and not allow_unsigned:
            raise ValueError(
                "webhook_secret is required unless allow_unsigned=True is explicitly set"
            )
        self.store = store
        self.webhook_secret = webhook_secret
        self.allow_unsigned = allow_unsigned
        self.verifier = verifier
        super().__init__(address, WebhookHandler)


class WebhookHandler(BaseHTTPRequestHandler):
    server_version = "FirecrawlWebhookReceiver/1.0"
    # Bound socket reads (including oversized 413 drains) so slow clients cannot pin threads.
    timeout = 10

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def _send_json(self, status: int, body: Dict[str, Any], *, close: bool = False) -> None:
        raw = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        if close:
            self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:  # noqa: N802
        if self.path.split("?", 1)[0] in ("/", "/health"):
            self._send_json(200, {"status": "ok"})
        else:
            self._send_json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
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
            # On Windows, closing immediately with unread bytes causes TCP RST (WinError 10053)
            # before clients can read the 413 JSON response; send Connection: close and drain only
            # up to a small cap (never unbounded) so clients reliably receive the 413 body.
            self.close_connection = True
            self._send_json(413, {"error": "payload too large"}, close=True)
            remaining = min(length, MAX_BODY_BYTES + 65_536) if length > 0 else 0
            while remaining > 0:
                chunk = self.rfile.read(min(remaining, 65_536))
                if not chunk:
                    break
                remaining -= len(chunk)
            return

        raw = self.rfile.read(length)
        if len(raw) != length:
            self.close_connection = True
            self._send_json(400, {"error": "incomplete request body"}, close=True)
            return
        server: WebhookServer = self.server  # type: ignore[assignment]

        # Verify HMAC-SHA256 against the exact raw bytes BEFORE parsing JSON or touching SQLite.
        if server.webhook_secret:
            sig = self.headers.get(SIGNATURE_HEADER)
            if not verify_signature(raw, sig, server.webhook_secret):
                self._send_json(401, {"error": "invalid or missing webhook signature"})
                return
        elif not server.allow_unsigned:
            self._send_json(401, {"error": "webhook secret not configured"})
            return

        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            self._send_json(400, {"error": f"invalid JSON: {exc}"})
            return

        status, body = handle_event(payload, server.store, server.verifier)
        self._send_json(status, body)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Idempotent, HMAC-verified Firecrawl webhook receiver"
    )
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--db", default=os.environ.get("WEBHOOK_DB", "webhook_state.sqlite3"))
    parser.add_argument(
        "--secret",
        default=os.environ.get("FIRECRAWL_WEBHOOK_SECRET", ""),
        help="Firecrawl webhook secret for X-Firecrawl-Signature verification",
    )
    parser.add_argument(
        "--allow-unsigned",
        action="store_true",
        help="Allow unsigned requests (local development only; never use in production)",
    )
    args = parser.parse_args(argv)

    secret = args.secret.strip() or None
    if not secret and not args.allow_unsigned:
        parser.error(
            "FIRECRAWL_WEBHOOK_SECRET (or --secret) is required. "
            "Pass --allow-unsigned only for local debugging."
        )

    store = Store(args.db)
    server = WebhookServer(
        (args.host, args.port),
        store,
        webhook_secret=secret,
        allow_unsigned=args.allow_unsigned,
    )
    print(
        f"listening on http://{args.host}:{args.port}/webhook (db={args.db}, "
        f"signature_verification={'on' if secret else 'OFF'})",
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
