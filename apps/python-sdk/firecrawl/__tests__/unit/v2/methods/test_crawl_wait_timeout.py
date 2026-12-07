"""wait_for_crawl_completion must not sleep or poll past its timeout.

With timeout=5 and poll_interval=10, the waiter used to sleep the full
10 seconds and only raise after the deadline had passed. Time is faked,
so the tests do not wait on a real clock.
"""

import pytest

from firecrawl.v2.methods import crawl as crawl_module
from firecrawl.v2.types import CrawlJob
from firecrawl.v2.utils.error_handler import CrawlJobTimeoutError


class FakeClock:
    """A clock that only moves forward when the waiter sleeps."""

    def __init__(self):
        self.now = 0.0
        self.sleeps = []

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        if seconds < 0:
            raise ValueError("sleep length must be non-negative")
        self.sleeps.append(seconds)
        self.now += seconds
        if len(self.sleeps) > 20:
            raise RuntimeError("waiter did not stop at the timeout")


def fake_status(clock, statuses):
    """Return a get_crawl_status stand-in that records when it was called."""
    calls = []

    def get_crawl_status(client, job_id, **kwargs):
        calls.append(clock.now)
        status = statuses.pop(0) if statuses else "scraping"
        return CrawlJob(id=job_id, status=status, completed=0, total=1, data=[])

    return get_crawl_status, calls


def test_wait_does_not_sleep_or_poll_past_timeout(monkeypatch):
    clock = FakeClock()
    get_status, calls = fake_status(clock, [])
    monkeypatch.setattr(crawl_module, "time", clock)
    monkeypatch.setattr(crawl_module, "get_crawl_status", get_status)

    with pytest.raises(CrawlJobTimeoutError):
        crawl_module.wait_for_crawl_completion(
            None, "job", poll_interval=10, timeout=5)

    # slept only the 5 seconds that were left, not 10
    assert clock.sleeps == [5]
    assert clock.now == 5        # gave up right at the deadline
    # no extra status request at or after the deadline
    assert calls == [0.0]


def test_wait_polls_normally_when_far_from_timeout(monkeypatch):
    clock = FakeClock()
    get_status, calls = fake_status(
        clock, ["scraping", "scraping", "completed"])
    monkeypatch.setattr(crawl_module, "time", clock)
    monkeypatch.setattr(crawl_module, "get_crawl_status", get_status)

    job = crawl_module.wait_for_crawl_completion(
        None, "job", poll_interval=2, timeout=60)

    assert job.status == "completed"
    assert clock.sleeps == [2, 2]


def test_wait_without_timeout_sleeps_full_interval(monkeypatch):
    clock = FakeClock()
    get_status, calls = fake_status(clock, ["scraping", "completed"])
    monkeypatch.setattr(crawl_module, "time", clock)
    monkeypatch.setattr(crawl_module, "get_crawl_status", get_status)

    job = crawl_module.wait_for_crawl_completion(
        None, "job", poll_interval=10, timeout=None)

    assert job.status == "completed"
    assert clock.sleeps == [10]


def test_async_wait_does_not_sleep_or_poll_past_timeout(monkeypatch):
    import asyncio

    from firecrawl import AsyncFirecrawl
    from firecrawl.v2 import client_async
    from firecrawl.v2.methods.aio import crawl as async_crawl_module

    clock = FakeClock()
    get_status, calls = fake_status(clock, [])

    async def fake_get_status(client, job_id, **kwargs):
        return get_status(client, job_id, **kwargs)

    async def fake_sleep(seconds):
        clock.sleep(seconds)

    monkeypatch.setattr(client_async, "time", clock)
    monkeypatch.setattr(client_async.asyncio, "sleep", fake_sleep)
    monkeypatch.setattr(async_crawl_module,
                        "get_crawl_status", fake_get_status)

    client = AsyncFirecrawl(api_key="fake-local-only")

    async def run():
        with pytest.raises(CrawlJobTimeoutError):
            await client._v2_client.wait_crawl("job", poll_interval=10, timeout=5)

    asyncio.run(run())

    assert clock.sleeps == [5]
    assert clock.now == 5
    assert calls == [0.0]
