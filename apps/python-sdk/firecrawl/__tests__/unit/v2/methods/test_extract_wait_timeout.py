import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from firecrawl.v2.methods.extract import wait_extract
from firecrawl.v2.methods.aio.extract import wait_extract as wait_extract_async


class _Clock:
    def __init__(self):
        self.now = 0.0
        self.sleeps = []

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds


@pytest.mark.parametrize("timeout, sleeps", [(0, []), (2, [2]), (12, [10, 2])])
def test_sync_waiter_stops_before_polling_again_at_the_deadline(timeout, sleeps):
    clock = _Clock()
    running = SimpleNamespace(status="processing")
    with patch("firecrawl.v2.methods.extract.time", clock), patch(
        "firecrawl.v2.methods.extract.get_extract_status", return_value=running
    ) as poll:
        result = wait_extract(None, "job", poll_interval=10, timeout=timeout)

    assert result is running
    assert clock.sleeps == sleeps
    assert poll.call_count == max(1, len(sleeps))


def test_sync_extract_waiter_keeps_the_full_interval_without_timeout():
    clock = _Clock()
    statuses = [SimpleNamespace(status="processing"), SimpleNamespace(status="completed")]
    with patch("firecrawl.v2.methods.extract.time", clock), patch(
        "firecrawl.v2.methods.extract.get_extract_status", side_effect=statuses
    ):
        result = wait_extract(None, "job", poll_interval=10)

    assert result.status == "completed"
    assert clock.sleeps == [10]


@pytest.mark.parametrize("timeout, sleeps", [(0, []), (2, [2]), (12, [10, 2])])
def test_async_waiter_stops_before_polling_again_at_the_deadline(timeout, sleeps):
    clock = _Clock()
    running = SimpleNamespace(status="processing")
    with patch("firecrawl.v2.methods.aio.extract.time", clock), patch(
        "firecrawl.v2.methods.aio.extract.asyncio.sleep", new=AsyncMock(side_effect=clock.sleep)
    ), patch(
        "firecrawl.v2.methods.aio.extract.get_extract_status", new=AsyncMock(return_value=running)
    ) as poll:
        result = asyncio.run(wait_extract_async(None, "job", poll_interval=10, timeout=timeout))

    assert result is running
    assert clock.sleeps == sleeps
    assert poll.await_count == max(1, len(sleeps))
