"""Batch waiters must not sleep past (or poll after) their timeout."""

import asyncio
import time
from unittest.mock import Mock

import pytest

from firecrawl.v2.client_async import AsyncFirecrawlClient
from firecrawl.v2.methods import batch as batch_module
from firecrawl.v2.methods.aio import batch as aio_batch
from firecrawl.v2.types import BatchScrapeJob


def test_sync_wait_for_batch_completion_respects_timeout_between_polls(monkeypatch):
    calls = {"count": 0}

    def fake_status(client, job_id):
        calls["count"] += 1
        return BatchScrapeJob(status="scraping", completed=0, total=1, data=[])

    monkeypatch.setattr(batch_module, "get_batch_scrape_status", fake_status)

    started = time.monotonic()
    with pytest.raises(TimeoutError):
        batch_module.wait_for_batch_completion(Mock(), "job-1", poll_interval=5, timeout=0.2)
    elapsed = time.monotonic() - started

    assert elapsed < 1.0, f"waited {elapsed:.2f}s for a 0.2s timeout"
    # No second status request after the deadline.
    assert calls["count"] == 1


@pytest.mark.asyncio
async def test_async_wait_batch_scrape_respects_timeout_between_polls(monkeypatch):
    calls = {"count": 0}

    class Status:
        status = "scraping"

    async def fake_status(client, job_id):
        calls["count"] += 1
        return Status()

    monkeypatch.setattr(aio_batch, "get_batch_scrape_status", fake_status)
    client = AsyncFirecrawlClient(api_key="test-key", api_url="http://localhost")

    started = time.monotonic()
    with pytest.raises(TimeoutError):
        await client.wait_batch_scrape("job-1", poll_interval=5, timeout=0.2)
    elapsed = time.monotonic() - started

    assert elapsed < 1.0, f"waited {elapsed:.2f}s for a 0.2s timeout"
    assert calls["count"] == 1


def test_sync_batch_scrape_wait_timeout_does_not_overshoot(monkeypatch):
    from firecrawl.v2.client import FirecrawlClient

    client = FirecrawlClient(api_key="test-key", api_url="http://localhost")

    start_resp = Mock(ok=True, status_code=200)
    start_resp.json.return_value = {"success": True, "id": "job-1", "url": "http://localhost/job-1"}
    status_resp = Mock(ok=True, status_code=200)
    status_resp.json.return_value = {
        "success": True,
        "status": "scraping",
        "completed": 0,
        "total": 1,
        "data": [],
    }
    client.http_client.post = Mock(return_value=start_resp)
    client.http_client.get = Mock(return_value=status_resp)

    started = time.monotonic()
    with pytest.raises(TimeoutError):
        client.batch_scrape(["https://example.com"], poll_interval=5, wait_timeout=0.2)
    elapsed = time.monotonic() - started

    assert elapsed < 1.0, f"waited {elapsed:.2f}s for a 0.2s wait_timeout"
    assert client.http_client.get.call_count == 1


def test_sync_wait_timeout_zero_times_out_immediately(monkeypatch):
    calls = {"count": 0}

    def fake_status(client, job_id):
        calls["count"] += 1
        return BatchScrapeJob(status="scraping", completed=0, total=1, data=[])

    monkeypatch.setattr(batch_module, "get_batch_scrape_status", fake_status)
    with pytest.raises(TimeoutError):
        batch_module.wait_for_batch_completion(Mock(), "job-1", poll_interval=5, timeout=0)
    assert calls["count"] == 1


@pytest.mark.asyncio
async def test_async_wait_timeout_zero_times_out_immediately(monkeypatch):
    calls = {"count": 0}

    class Status:
        status = "scraping"

    async def fake_status(client, job_id):
        calls["count"] += 1
        return Status()

    monkeypatch.setattr(aio_batch, "get_batch_scrape_status", fake_status)
    client = AsyncFirecrawlClient(api_key="test-key", api_url="http://localhost")
    with pytest.raises(TimeoutError):
        await client.wait_batch_scrape("job-1", poll_interval=5, timeout=0)
    assert calls["count"] == 1


def test_sync_wait_does_not_return_terminal_status_after_deadline(monkeypatch):
    class Clock:
        now = 100.0

        def monotonic(self):
            return self.now

        def sleep(self, seconds):
            self.now += seconds

    clock = Clock()
    monkeypatch.setattr(batch_module.time, "monotonic", clock.monotonic)
    monkeypatch.setattr(batch_module.time, "sleep", clock.sleep)

    def fake_status(client, job_id):
        clock.now += 5.0
        return BatchScrapeJob(status="completed", completed=1, total=1, data=[])

    monkeypatch.setattr(batch_module, "get_batch_scrape_status", fake_status)
    with pytest.raises(TimeoutError):
        batch_module.wait_for_batch_completion(Mock(), "job-1", poll_interval=1, timeout=1)
