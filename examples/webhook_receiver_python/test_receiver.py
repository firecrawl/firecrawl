"""Offline unit + HTTP integration tests for receiver.py and start_crawl.py."""

from __future__ import annotations

import http.client
import json
import threading
import unittest
from typing import Any, Dict, Tuple

from receiver import (
    MAX_BODY_BYTES,
    SIGNATURE_HEADER,
    Store,
    WebhookHandler,
    WebhookServer,
    compute_signature,
    handle_event,
    parse_event,
    verify_signature,
    verify_terminal_status,
)
from start_crawl import _positive_int, validate_job_args, validate_webhook_url

TEST_SECRET = "whsec_test_secret_123"


def _post(
    port: int,
    raw_body: bytes,
    *,
    path: str = "/webhook",
    headers: Dict[str, str] | None = None,
) -> Tuple[int, Dict[str, Any]]:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    req_headers = {"Content-Type": "application/json", "Content-Length": str(len(raw_body))}
    if headers:
        req_headers.update(headers)
    conn.request("POST", path, body=raw_body, headers=req_headers)
    resp = conn.getresponse()
    body = json.loads(resp.read().decode("utf-8"))
    conn.close()
    return resp.status, body


class TestSignatureVerification(unittest.TestCase):
    def test_valid_and_invalid_signatures(self) -> None:
        raw = b'{"type":"crawl.started","id":"j1","webhookId":"w1","success":true,"data":[]}'
        sig = compute_signature(raw, TEST_SECRET)
        self.assertTrue(verify_signature(raw, sig, TEST_SECRET))
        self.assertFalse(verify_signature(raw, None, TEST_SECRET))
        self.assertFalse(verify_signature(raw, "md5=" + "0" * 64, TEST_SECRET))
        self.assertFalse(verify_signature(raw, "sha256=nothex", TEST_SECRET))
        self.assertFalse(verify_signature(raw, sig, "wrong_secret"))
        self.assertFalse(verify_signature(raw + b" ", sig, TEST_SECRET))


class TestParseEvent(unittest.TestCase):
    def test_rejects_missing_or_non_list_data(self) -> None:
        missing_data = {"type": "crawl.started", "id": "j1", "webhookId": "w1", "success": True}
        event, err = parse_event(missing_data)
        self.assertIsNone(event)
        self.assertIn("data", err or "")

        none_data = {**missing_data, "data": None}
        event, err = parse_event(none_data)
        self.assertIsNone(event)
        self.assertIn("data", err or "")

        dict_data = {**missing_data, "data": {}}
        event, err = parse_event(dict_data)
        self.assertIsNone(event)
        self.assertIn("data", err or "")

    def test_accepts_v2_and_v0_job_id(self) -> None:
        event, err = parse_event(
            {"type": "crawl.started", "jobId": "job-v0", "webhookId": "w0", "success": True, "data": []}
        )
        self.assertIsNone(err)
        self.assertEqual(event["job_id"], "job-v0")

    def test_legacy_string_content_populates_markdown(self) -> None:
        event, err = parse_event(
            {
                "type": "crawl.page",
                "id": "job-legacy",
                "webhookId": "w-legacy",
                "success": True,
                "data": [{"url": "https://example.com/old", "content": "# Legacy MD"}],
            }
        )
        self.assertIsNone(err)
        self.assertEqual(event["pages"][0]["markdown"], "# Legacy MD")


class TestAtomicProcessingAndOutOfOrder(unittest.TestCase):
    def test_rollback_leaves_delivery_retryable_on_crash(self) -> None:
        store = Store(":memory:")
        page_event = {
            "type": "crawl.page",
            "id": "job-1",
            "webhookId": "wh-page-1",
            "success": True,
            "data": [{"url": "https://example.com", "title": "Ex", "markdown": "# Hi"}],
        }

        def simulate_crash() -> None:
            raise RuntimeError("simulated crash before commit")

        with self.assertRaises(RuntimeError):
            handle_event(page_event, store, on_before_commit=simulate_crash)

        # Neither delivery claim nor page row was committed.
        self.assertEqual(store.delivery_count(), 0)
        self.assertEqual(store.pages_for("job-1"), [])

        # Retry succeeds and persists the page exactly once.
        status, body = handle_event(page_event, store)
        self.assertEqual(status, 200)
        self.assertEqual(body["status"], "accepted")
        self.assertEqual(store.delivery_count(), 1)
        self.assertEqual(len(store.pages_for("job-1")), 1)

        # Duplicate retry is skipped.
        status2, body2 = handle_event(page_event, store)
        self.assertEqual(status2, 200)
        self.assertEqual(body2["status"], "duplicate")
        self.assertEqual(store.delivery_count(), 1)
        store.close()

    def test_failed_page_delivery_is_stored_with_ok_false_and_error(self) -> None:
        store = Store(":memory:")
        failed_event = {
            "type": "crawl.page",
            "id": "job-fail",
            "webhookId": "wh-fail-1",
            "success": False,
            "error": "scrape timed out",
            "data": [
                {
                    "metadata": {
                        "sourceURL": "https://slow.example.com/page",
                        "error": "Request timed out",
                    }
                }
            ],
        }
        status, body = handle_event(failed_event, store)
        self.assertEqual(status, 200)
        self.assertEqual(body["status"], "accepted")
        self.assertEqual(body["pagesStored"], 0)
        self.assertEqual(body["pagesFailed"], 1)

        pages = store.pages_for("job-fail")
        self.assertEqual(len(pages), 1)
        self.assertEqual(pages[0]["url"], "https://slow.example.com/page")
        self.assertFalse(pages[0]["ok"])
        self.assertEqual(pages[0]["error"], "scrape timed out")
        self.assertEqual(store.page_counts("job-fail"), (0, 1, 0))
        store.close()

    def test_late_page_after_terminal_is_stored_and_flagged(self) -> None:
        store = Store(":memory:")

        def fake_verifier(job_id: str, kind: str) -> Dict[str, Any]:
            return {"jobId": job_id, "kind": kind, "status": "cancelled", "completed": 1, "total": 3, "errors": [], "robotsBlocked": []}

        status, body = handle_event(
            {"type": "crawl.completed", "id": "job-2", "webhookId": "wh-done", "success": True, "data": []},
            store,
            verifier=fake_verifier,
        )
        self.assertEqual(status, 200)
        self.assertEqual(body["verification"]["status"], "cancelled")

        status2, body2 = handle_event(
            {
                "type": "crawl.page",
                "id": "job-2",
                "webhookId": "wh-late",
                "success": True,
                "data": [{"url": "https://example.com/late", "markdown": "# Late"}],
            },
            store,
        )
        self.assertEqual(status2, 200)
        self.assertTrue(body2["late"])
        self.assertEqual(store.page_counts("job-2"), (1, 0, 1))
        store.close()

    def test_verify_terminal_status_routes_batch_and_crawl(self) -> None:
        class FakeClient:
            def get_crawl_status(self, job_id: str, pagination_config: Any = None) -> Dict[str, Any]:
                return {"status": "completed", "completed": 4, "total": 5}

            def get_crawl_errors(self, job_id: str) -> Dict[str, Any]:
                return {"errors": [{"url": "https://bad.example", "error": "timeout"}], "robots_blocked": ["https://deny.example"]}

            def get_batch_scrape_status(self, job_id: str, pagination_config: Any = None) -> Dict[str, Any]:
                return {"status": "failed", "completed": 1, "total": 2}

            def get_batch_scrape_errors(self, job_id: str) -> Dict[str, Any]:
                return {"errors": [], "robots_blocked": []}

        crawl_res = verify_terminal_status("c1", "crawl", FakeClient())
        self.assertEqual(crawl_res["status"], "completed")
        self.assertEqual(len(crawl_res["errors"]), 1)
        self.assertEqual(crawl_res["robotsBlocked"], ["https://deny.example"])

        batch_res = verify_terminal_status("b1", "batch_scrape", FakeClient())
        self.assertEqual(batch_res["status"], "failed")


class TestStartCrawlValidation(unittest.TestCase):
    def test_rejects_missing_http_and_private_webhook_urls(self) -> None:
        for bad in (
            "",
            "http://example.com/webhook",
            "http://localhost:8000/webhook",
            "https://localhost./webhook",
            "https://foo.localhost/webhook",
            "https://printer.local/webhook",
            "https://127.0.0.1/webhook",
            "https://192.168.1.5/webhook",
            "https://[::ffff:127.0.0.1]/webhook",
            "https://0.0.0.0/webhook",
            "https://100.64.0.1/webhook",
        ):
            with self.assertRaises(ValueError, msg=bad):
                validate_webhook_url(bad)

        self.assertEqual(
            validate_webhook_url("https://8.8.8.8/webhook"),
            "https://8.8.8.8/webhook",
        )

        self.assertEqual(
            validate_webhook_url("http://localhost:8000/webhook", allow_local=True),
            "http://localhost:8000/webhook",
        )
        self.assertEqual(
            validate_webhook_url("https://demo.trycloudflare.com/webhook"),
            "https://demo.trycloudflare.com/webhook",
        )

    def test_rejects_non_positive_limit(self) -> None:
        import argparse

        self.assertEqual(_positive_int("1"), 1)
        self.assertEqual(_positive_int("25"), 25)
        for bad in ("0", "-1"):
            with self.assertRaises(argparse.ArgumentTypeError):
                _positive_int(bad)

    def test_rejects_multiple_urls_in_crawl_mode(self) -> None:
        with self.assertRaises(ValueError):
            validate_job_args("crawl", ["https://a.example", "https://b.example"])
        validate_job_args("crawl", ["https://a.example"])
        validate_job_args("batch_scrape", ["https://a.example", "https://b.example"])


class TestWebhookHTTPServer(unittest.TestCase):
    def setUp(self) -> None:
        self.store = Store(":memory:")
        self.server = WebhookServer(("127.0.0.1", 0), self.store, webhook_secret=TEST_SECRET)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.store.close()

    def test_rejects_missing_and_bad_signature_with_401(self) -> None:
        raw = json.dumps(
            {"type": "crawl.started", "id": "j1", "webhookId": "w1", "success": True, "data": []}
        ).encode("utf-8")

        status, _ = _post(self.port, raw)
        self.assertEqual(status, 401)
        status, _ = _post(self.port, raw, headers={SIGNATURE_HEADER: "sha256=" + "a" * 64})
        self.assertEqual(status, 401)
        self.assertEqual(self.store.delivery_count(), 0)

    def test_accepts_signed_event_and_dedupes_retry(self) -> None:
        raw = json.dumps(
            {"type": "crawl.started", "id": "j1", "webhookId": "w-ok", "success": True, "data": []}
        ).encode("utf-8")
        headers = {SIGNATURE_HEADER: compute_signature(raw, TEST_SECRET)}

        status, body = _post(self.port, raw, headers=headers)
        self.assertEqual(status, 200)
        self.assertEqual(body["status"], "accepted")

        status2, body2 = _post(self.port, raw, headers=headers)
        self.assertEqual(status2, 200)
        self.assertEqual(body2["status"], "duplicate")

    def test_rejects_signed_payload_missing_data_with_400(self) -> None:
        raw = json.dumps(
            {"type": "crawl.started", "id": "j1", "webhookId": "w-bad", "success": True}
        ).encode("utf-8")
        headers = {SIGNATURE_HEADER: compute_signature(raw, TEST_SECRET)}
        status, body = _post(self.port, raw, headers=headers)
        self.assertEqual(status, 400)
        self.assertIn("data", body["error"])

    def test_rejects_payload_over_1_mib_with_413(self) -> None:
        self.assertIsNotNone(WebhookHandler.timeout)
        self.assertGreater(WebhookHandler.timeout, 0)
        oversized = b"x" * (MAX_BODY_BYTES + 1)
        headers = {SIGNATURE_HEADER: compute_signature(oversized, TEST_SECRET)}
        status, body = _post(self.port, oversized, headers=headers)
        self.assertEqual(status, 413)
        self.assertEqual(body["error"], "payload too large")


if __name__ == "__main__":
    unittest.main()
