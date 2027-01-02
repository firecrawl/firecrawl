from unittest.mock import Mock

from firecrawl.v2.methods.aio import batch as aio_batch
from firecrawl.v2.methods.batch import cancel_batch_scrape


def test_sync_cancel_batch_scrape_returns_false_on_409():
    client = Mock()
    response = Mock(ok=False, status_code=409)
    response.json.return_value = {"error": "Batch scrape is already completed"}
    client.delete.return_value = response

    assert cancel_batch_scrape(client, "batch-1") is False
    client.delete.assert_called_once_with("/v2/batch/scrape/batch-1")


def test_sync_cancel_batch_scrape_still_raises_on_other_errors():
    import pytest

    from firecrawl.v2.utils.error_handler import FirecrawlError

    client = Mock()
    response = Mock(ok=False, status_code=500)
    response.json.return_value = {"error": "boom"}
    client.delete.return_value = response

    with pytest.raises(FirecrawlError):
        cancel_batch_scrape(client, "batch-1")


def test_async_cancel_batch_scrape_returns_false_on_409():
    import asyncio

    response = Mock(status_code=409)
    response.json.return_value = {"error": "Batch scrape is already completed"}

    class FakeAsyncClient:
        async def delete(self, url):
            assert url == "/v2/batch/scrape/batch-1"
            return response

    assert asyncio.run(aio_batch.cancel_batch_scrape(FakeAsyncClient(), "batch-1")) is False


def test_async_cancel_batch_scrape_returns_true_when_cancelled():
    import asyncio

    response = Mock(status_code=200)
    response.json.return_value = {"status": "cancelled"}

    class FakeAsyncClient:
        async def delete(self, url):
            return response

    assert asyncio.run(aio_batch.cancel_batch_scrape(FakeAsyncClient(), "batch-1")) is True


def test_async_cancel_batch_scrape_raises_on_other_errors():
    import asyncio

    import pytest

    from firecrawl.v2.utils.error_handler import FirecrawlError

    response = Mock(status_code=500)
    response.json.return_value = {"error": "boom"}

    class FakeAsyncClient:
        async def delete(self, url):
            assert url == "/v2/batch/scrape/batch-1"
            return response

    with pytest.raises(FirecrawlError):
        asyncio.run(aio_batch.cancel_batch_scrape(FakeAsyncClient(), "batch-1"))
