"""A zero polling timeout checks status once without waiting for another poll."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from firecrawl.v2 import client_async
from firecrawl.v2.methods import batch


def test_batch_zero_timeout(monkeypatch):
    pending = SimpleNamespace(status="scraping")
    done = SimpleNamespace(status="completed")
    status = Mock(side_effect=[pending, done])
    monkeypatch.setattr(batch, "get_batch_scrape_status", status)

    with pytest.raises(TimeoutError):
        batch.wait_for_batch_completion(Mock(), "job", poll_interval=0, timeout=0)
    status.assert_called_once()
    assert batch.wait_for_batch_completion(Mock(), "job", timeout=0) is done


@pytest.mark.asyncio
async def test_async_batch_zero_timeout(monkeypatch):
    pending = SimpleNamespace(status="scraping")
    done = SimpleNamespace(status="completed")
    status = AsyncMock(side_effect=[pending, done])
    monkeypatch.setattr(client_async.async_batch, "get_batch_scrape_status", status)
    client = client_async.AsyncFirecrawlClient(api_key="fc-test")

    with pytest.raises(TimeoutError):
        await client.wait_batch_scrape("job", poll_interval=0, timeout=0)
    status.assert_awaited_once()
    assert await client.wait_batch_scrape("job", timeout=0) is done
