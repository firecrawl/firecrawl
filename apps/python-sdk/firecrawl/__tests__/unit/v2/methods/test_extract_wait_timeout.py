import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from firecrawl.v2.methods.extract import wait_extract
from firecrawl.v2.methods.aio.extract import wait_extract as wait_extract_async


class _Clock:
    def __init__(self):
        self.now = 0.0
        self.sleeps = []

    def time(self):
        return self.now

    def sleep(self, seconds):
        assert seconds >= 0
        self.sleeps.append(seconds)
        self.now += seconds


def _status(value):
    return SimpleNamespace(status=value)


def _async_sleep(clock):
    async def sleep(seconds):
        clock.sleep(seconds)

    return sleep


def test_sync_extract_waiter_does_not_sleep_past_timeout():
    clock = _Clock()
    with patch(
        "firecrawl.v2.methods.extract.get_extract_status",
        return_value=_status("processing"),
    ), patch("firecrawl.v2.methods.extract.time.time", clock.time), patch(
        "firecrawl.v2.methods.extract.time.sleep", clock.sleep
    ):
        result = wait_extract(None, "job", poll_interval=10, timeout=2)

    assert result.status == "processing"
    assert clock.now == 2
    assert clock.sleeps == [2]


def test_sync_extract_waiter_keeps_the_full_interval_without_timeout():
    clock = _Clock()
    statuses = [_status("processing"), _status("completed")]
    with patch(
        "firecrawl.v2.methods.extract.get_extract_status", side_effect=statuses
    ), patch("firecrawl.v2.methods.extract.time.time", clock.time), patch(
        "firecrawl.v2.methods.extract.time.sleep", clock.sleep
    ):
        result = wait_extract(None, "job", poll_interval=10)

    assert result.status == "completed"
    assert clock.sleeps == [10]


def test_async_extract_waiter_does_not_sleep_past_timeout():
    clock = _Clock()

    async def run():
        with patch(
            "firecrawl.v2.methods.aio.extract.get_extract_status",
            new=AsyncMock(return_value=_status("processing")),
        ), patch(
            "firecrawl.v2.methods.aio.extract.asyncio.get_event_loop",
            return_value=clock,
        ), patch(
            "firecrawl.v2.methods.aio.extract.asyncio.sleep", new=_async_sleep(clock)
        ):
            return await wait_extract_async(None, "job", poll_interval=10, timeout=2)

    result = asyncio.run(run())

    assert result.status == "processing"
    assert clock.now == 2
    assert clock.sleeps == [2]
