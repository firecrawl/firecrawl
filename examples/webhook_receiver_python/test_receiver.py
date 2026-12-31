"""Offline tests for the Firecrawl webhook receiver example.

No API key, network access, or firecrawl-py install is required: terminal
status verification is exercised with a fake client/verifier.
"""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from types import SimpleNamespace

import pytest

from receiver import (
    Store,
    WebhookServer,
    format_summary,
    handle_event,
    parse_event,
    verify_terminal_status,
)

JOB_ID = "crawl-job-1"
BATCH_JOB_ID = "batch-job-1"


def make_payload(event_type: str, webhook_id: str, **overrides):
    payload = {
        "success": True,
        "type": event_type,
        "id": JOB_ID if event_type.startswith("crawl.") else BATCH_JOB_ID,
        "webhookId": webhook_id,
        "data": [],
        "metadata": {"example": "webhook_receiver_python"},
    }
    payload.update(overrides)
    return payload


def started_payload(webhook_id="wh-started-1", **overrides):
    return make_payload("crawl.started", webhook_id, **overrides)


def page_payload(webhook_id="wh-page-1", **overrides):
    return make_payload(
        "crawl.page",
        webhook_id,
        data=[
            {
                "markdown": "# Hello\n\nBody text.",
                "metadata": {
                    "sourceURL": "https://example.com/hello",
                    "title": "Hello",
                },
            }
        ],
        **overrides,
    )


def failed_page_payload(webhook_id="wh-page-failed", **overrides):
    return make_payload(
        "crawl.page",
        webhook_id,
        success=False,
        error="Blocked by robots.txt",
        data=[{"metadata": {"sourceURL": "https://example.com/blocked"}}],
        **overrides,
    )


def completed_payload(webhook_id="wh-completed-1", **overrides):
    return make_payload(
        "crawl.completed",
        webhook_id,
        data=[
            {
                "content": {
                    "markdown": "# Completed doc",
                    "metadata": {
                        "sourceURL": "https://example.com/completed",
                        "title": "Completed",
                    },
                },
                "source": "https://example.com/completed",
            }
        ],
        **overrides,
    )


def batch_page_payload(webhook_id="wh-batch-page-1", **overrides):
    return make_payload(
        "batch_scrape.page",
        webhook_id,
        data=[
            {
                "url": "https://example.com/batch-a",
                "title": "Batch A",
                "markdown": "Batch body",
            }
        ],
        **overrides,
    )


def batch_completed_payload(webhook_id="wh-batch-completed-1", **overrides):
    return make_payload("batch_scrape.completed", webhook_id, **overrides)


class FakeClient:
    def __init__(self, status_payload, errors_payload):
        self.status_payload = status_payload
        self.errors_payload = errors_payload
        self.calls = []

    def get_crawl_status(self, job_id, pagination_config=None):
        self.calls.append(("get_crawl_status", job_id, pagination_config))
        return self.status_payload

    def get_crawl_errors(self, job_id):
        self.calls.append(("get_crawl_errors", job_id))
        return self.errors_payload

    def get_batch_scrape_status(self, job_id, pagination_config=None):
        self.calls.append(("get_batch_scrape_status", job_id, pagination_config))
        return self.status_payload

    def get_batch_scrape_errors(self, job_id):
        self.calls.append(("get_batch_scrape_errors", job_id))
        return self.errors_payload


def fake_verifier_from(status_payload, errors_payload):
    client = FakeClient(status_payload, errors_payload)

    def verifier(job_id, kind):
        return verify_terminal_status(job_id, kind, client)

    verifier.client = client
    return verifier


@pytest.fixture
def store():
    store = Store(":memory:")
    yield store
    store.close()


def test_started_event_is_recorded(store):
    status, body = handle_event(started_payload(), store)

    assert status == 200
    assert body["status"] == "accepted"
    assert body["event"] == "crawl.started"
    job = store.job(JOB_ID)
    assert job is not None
    assert job["kind"] == "crawl"
    assert job["started_at"] is not None
    assert store.delivery_count() == 1


def test_page_event_upserts_document(store):
    status, body = handle_event(page_payload(), store)

    assert status == 200
    assert body["pagesStored"] == 1
    assert body["pagesFailed"] == 0
    assert body["late"] is False
    pages = store.pages_for(JOB_ID)
    assert len(pages) == 1
    assert pages[0]["url"] == "https://example.com/hello"
    assert pages[0]["title"] == "Hello"
    assert pages[0]["markdown"] == "# Hello\n\nBody text."
    assert pages[0]["ok"] is True
    assert pages[0]["late"] is False


def test_v0_job_id_and_top_level_url_are_accepted(store):
    payload = make_payload(
        "crawl.page",
        "wh-v0",
        id=None,
        jobId="v0-job",
        data=[{"url": "https://example.com/v0", "markdown": "v0 body"}],
    )
    del payload["id"]

    status, body = handle_event(payload, store)

    assert status == 200
    assert body["jobId"] == "v0-job"
    pages = store.pages_for("v0-job")
    assert [p["url"] for p in pages] == ["https://example.com/v0"]
    assert pages[0]["markdown"] == "v0 body"


def test_duplicate_delivery_is_deduped(store):
    payload = page_payload()
    first_status, first = handle_event(payload, store)
    # Same webhookId with different content: must not overwrite the stored page.
    retry = page_payload()
    retry["data"][0]["markdown"] = "should not be stored"
    second_status, second = handle_event(retry, store)

    assert first_status == 200
    assert first["status"] == "accepted"
    assert second_status == 200
    assert second["status"] == "duplicate"
    assert store.delivery_count() == 1
    pages = store.pages_for(JOB_ID)
    assert len(pages) == 1
    assert pages[0]["markdown"] == "# Hello\n\nBody text."


def test_failed_page_is_recorded_with_error(store):
    status, body = handle_event(failed_page_payload(), store)

    assert status == 200
    assert body["pagesStored"] == 0
    assert body["pagesFailed"] == 1
    pages = store.pages_for(JOB_ID)
    assert len(pages) == 1
    assert pages[0]["url"] == "https://example.com/blocked"
    assert pages[0]["ok"] is False
    assert pages[0]["error"] == "Blocked by robots.txt"


def test_page_after_completed_is_stored_and_flagged_late(store):
    verifier = fake_verifier_from(
        SimpleNamespace(status="completed", completed=2, total=2),
        SimpleNamespace(errors=[], robots_blocked=[]),
    )
    completed_status, _ = handle_event(completed_payload(), store, verifier)
    late_status, body = handle_event(
        page_payload(webhook_id="wh-late-page"), store, verifier
    )

    assert completed_status == 200
    assert late_status == 200
    assert body["late"] is True
    assert body["pagesStored"] == 1
    pages = {p["url"]: p for p in store.pages_for(JOB_ID)}
    # The late page is kept, not dropped, and explicitly flagged.
    assert pages["https://example.com/hello"]["late"] is True
    assert pages["https://example.com/hello"]["markdown"] == "# Hello\n\nBody text."
    # Documents attached to the completed event were stored too.
    assert "https://example.com/completed" in pages


def test_completed_verifies_terminal_status_instead_of_payload_success(store):
    verifier = fake_verifier_from(
        SimpleNamespace(status="cancelled", completed=2, total=5),
        SimpleNamespace(
            errors=[
                {"url": "https://example.com/a", "error": "Timeout"},
                {"url": "https://example.com/b", "error": "Blocked"},
            ],
            robots_blocked=["https://example.com/robots"],
        ),
    )
    payload = completed_payload()
    assert payload["success"] is True  # always true on crawl.completed

    status, body = handle_event(payload, store, verifier)

    assert status == 200
    verification = body["verification"]
    assert verification["verified"] is True
    assert verification["status"] == "cancelled"
    assert verification["completed"] == 2
    assert verification["total"] == 5
    assert len(verification["errors"]) == 2
    assert verification["robotsBlocked"] == ["https://example.com/robots"]
    assert verifier.client.calls[0][0] == "get_crawl_status"
    assert verifier.client.calls[0][1] == JOB_ID
    assert verifier.client.calls[1] == ("get_crawl_errors", JOB_ID)

    assert "status=cancelled" in body["summary"]
    assert "completed=2/5" in body["summary"]
    assert "errors=2" in body["summary"]
    assert "robotsBlocked=1" in body["summary"]

    job = store.job(JOB_ID)
    assert job["verified_status"] == "cancelled"
    assert job["verification"]["errors"][0]["error"] == "Timeout"


def test_completed_summary_counts_ok_and_failed_pages(store):
    verifier = fake_verifier_from(
        SimpleNamespace(status="completed", completed=2, total=2),
        SimpleNamespace(
            errors=[{"url": "https://example.com/blocked", "error": "Blocked"}],
            robots_blocked=[],
        ),
    )
    handle_event(page_payload(), store)
    handle_event(failed_page_payload(), store)

    status, body = handle_event(completed_payload(), store, verifier)

    assert status == 200
    assert "status=completed" in body["summary"]
    assert "errors=1" in body["summary"]
    # 2 ok pages: the crawl.page one plus the document carried by completed.
    assert "ok=2" in body["summary"]
    assert "failed=1" in body["summary"]


def test_batch_scrape_events_use_batch_endpoints(store):
    verifier = fake_verifier_from(
        SimpleNamespace(status="failed", completed=1, total=3),
        SimpleNamespace(
            errors=[{"url": "https://example.com/batch-b", "error": "404"}],
            robots_blocked=[],
        ),
    )
    handle_event(
        make_payload("batch_scrape.started", "wh-batch-started"),
        store,
        verifier,
    )
    page_status, page_body = handle_event(batch_page_payload(), store, verifier)
    status, body = handle_event(batch_completed_payload(), store, verifier)

    assert page_status == 200
    assert page_body["pagesStored"] == 1
    assert status == 200
    assert body["verification"]["status"] == "failed"
    assert verifier.client.calls[0][0] == "get_batch_scrape_status"
    assert verifier.client.calls[0][1] == BATCH_JOB_ID
    assert verifier.client.calls[1] == (
        "get_batch_scrape_errors",
        BATCH_JOB_ID,
    )
    assert "failed" in body["summary"]
    pages = store.pages_for(BATCH_JOB_ID)
    assert [p["url"] for p in pages] == ["https://example.com/batch-a"]


@pytest.mark.parametrize(
    "payload",
    [
        ["not", "an", "object"],
        {"success": True, "webhookId": "wh-1", "id": JOB_ID, "data": []},
        {"type": "scrape.completed", "success": True, "webhookId": "wh-1", "id": JOB_ID},
        {"type": "crawl.started", "success": True, "id": JOB_ID},
        {"type": "crawl.started", "success": True, "webhookId": "  ", "id": JOB_ID},
        {"type": "crawl.started", "webhookId": "wh-1", "id": JOB_ID},
        {"type": "crawl.started", "success": True, "webhookId": "wh-1", "id": JOB_ID, "data": {}},
        {"type": "crawl.started", "success": True, "webhookId": "wh-1", "data": []},
        {
            "type": "crawl.page",
            "success": True,
            "webhookId": "wh-1",
            "id": JOB_ID,
            "data": [{"markdown": "no url anywhere"}],
        },
        {
            "type": "crawl.page",
            "success": True,
            "webhookId": "wh-1",
            "id": JOB_ID,
            "data": ["not a document"],
        },
        {
            "type": "crawl.page",
            "success": False,
            "webhookId": "wh-1",
            "id": JOB_ID,
            "error": 42,
            "data": [],
        },
    ],
)
def test_malformed_payloads_are_rejected_with_400(store, payload):
    status, body = handle_event(payload, store)

    assert status == 400
    assert "error" in body
    assert store.delivery_count() == 0


def test_parse_event_reports_specific_errors():
    event, error = parse_event({"type": "crawl.started"})
    assert event is None
    assert error == "missing webhookId"

    event, error = parse_event(page_payload())
    assert error is None
    assert event["job_id"] == JOB_ID
    assert event["pages"][0]["url"] == "https://example.com/hello"


def test_verification_failure_still_acknowledges_delivery(store):
    def broken_verifier(job_id, kind):
        raise RuntimeError("API unreachable")

    status, body = handle_event(completed_payload(), store, broken_verifier)

    assert status == 200
    assert body["verification"]["verified"] is False
    assert "API unreachable" in body["verification"]["error"]
    assert "verification FAILED" in body["summary"]
    job = store.job(JOB_ID)
    assert job["verification"]["verified"] is False


def test_state_persists_in_sqlite_file(tmp_path):
    db_path = str(tmp_path / "state.sqlite3")
    first = Store(db_path)
    handle_event(page_payload(), first)
    first.close()

    reopened = Store(db_path)
    try:
        pages = reopened.pages_for(JOB_ID)
        assert [p["url"] for p in pages] == ["https://example.com/hello"]
        # Dedupe survives a restart.
        status, body = handle_event(page_payload(), reopened)
        assert status == 200
        assert body["status"] == "duplicate"
    finally:
        reopened.close()


def test_format_summary_handles_unverified():
    line = format_summary(
        {"jobId": "j1", "kind": "crawl", "verified": False, "error": "boom"},
        pages_ok=1,
        pages_failed=0,
        late_pages=0,
    )
    assert "verification FAILED (boom)" in line
    assert "ok=1" in line


def test_http_server_roundtrip(store):
    verifier = fake_verifier_from(
        SimpleNamespace(status="completed", completed=1, total=1),
        SimpleNamespace(errors=[], robots_blocked=[]),
    )
    server = WebhookServer(("127.0.0.1", 0), store, verifier)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{port}"

    def post(path, body):
        data = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
        request = urllib.request.Request(
            f"{base}{path}",
            data=data,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=5) as response:
                return response.status, json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read().decode("utf-8"))

    try:
        with urllib.request.urlopen(f"{base}/health", timeout=5) as response:
            assert response.status == 200
            assert json.loads(response.read().decode("utf-8")) == {"status": "ok"}

        status, body = post("/webhook", page_payload())
        assert status == 200
        assert body["status"] == "accepted"

        status, body = post("/webhook", page_payload())
        assert status == 200
        assert body["status"] == "duplicate"

        status, body = post("/webhook", {"type": "crawl.page"})
        assert status == 400

        status, body = post("/webhook", b"{not json")
        assert status == 400

        status, body = post("/webhook", completed_payload())
        assert status == 200
        assert body["verification"]["status"] == "completed"

        status, body = post("/other", page_payload(webhook_id="wh-other"))
        assert status == 404
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
