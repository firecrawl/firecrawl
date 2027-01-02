import pytest

from firecrawl.v2.types import ScrapeOptions, Location
from firecrawl.v2.methods.aio.batch import _prepare as _prepare_batch, start_batch_scrape


class _FakeAsyncResponse:
    status_code = 200

    def json(self):
        return {"success": True, "id": "batch-1", "url": "https://api.firecrawl.dev/v2/batch/scrape/batch-1"}


class _RecordingAsyncClient:
    def __init__(self):
        self.post_calls = []

    async def post(self, endpoint, data, **kwargs):
        self.post_calls.append((endpoint, data, kwargs.get("headers")))
        return _FakeAsyncResponse()


class TestAsyncBatchRequestPreparation:
    def test_urls_validation_and_conversion(self):
        payload = _prepare_batch(["https://example.com", "http://foo.bar"], options=None)
        assert payload["urls"] == ["https://example.com", "http://foo.bar"]

    def test_options_and_batch_fields(self):
        opts = ScrapeOptions(formats=["markdown"], only_main_content=True)
        payload = _prepare_batch(
            ["https://example.com"],
            options=opts,
            webhook="https://hook.example",
            append_to_id="00000000-0000-0000-0000-000000000000",
            ignore_invalid_urls=True,
            max_concurrency=3,
            zero_data_retention=True,
            integration="zapier",
        )
        assert payload["webhook"] == "https://hook.example"
        assert payload["appendToId"] == "00000000-0000-0000-0000-000000000000"
        assert payload["ignoreInvalidURLs"] is True
        assert payload["maxConcurrency"] == 3
        assert payload["zeroDataRetention"] is True
        assert payload["integration"] == "zapier"


class TestAsyncBatchScrapeStart:
    @pytest.mark.asyncio
    async def test_forwards_idempotency_key_as_header(self):
        client = _RecordingAsyncClient()
        result = await start_batch_scrape(client, ["https://example.com"], idempotency_key="dedupe-1")
        assert result.id == "batch-1"
        endpoint, payload, headers = client.post_calls[0]
        assert endpoint == "/v2/batch/scrape"
        assert payload["urls"] == ["https://example.com"]
        assert "idempotency_key" not in payload
        assert headers == {"x-idempotency-key": "dedupe-1"}

    @pytest.mark.asyncio
    async def test_omits_idempotency_header_when_unset(self):
        client = _RecordingAsyncClient()
        await start_batch_scrape(client, ["https://example.com"])
        assert client.post_calls[0][2] is None

    @pytest.mark.asyncio
    async def test_async_client_forwards_idempotency_key(self, monkeypatch):
        import httpx

        from firecrawl.v2.client_async import AsyncFirecrawlClient
        from firecrawl.v2.utils.http_client_async import AsyncHttpClient

        captured = {}

        async def fake_post(self, endpoint, data, headers=None, timeout=None):
            captured["endpoint"] = endpoint
            captured["headers"] = headers
            return httpx.Response(200, json={"success": True, "id": "batch-1", "url": "https://api.firecrawl.dev/v2/batch/scrape/batch-1"})

        monkeypatch.setattr(AsyncHttpClient, "post", fake_post)
        client = AsyncFirecrawlClient(api_key="test", api_url="http://localhost")
        start = await client.start_batch_scrape(["https://example.com"], idempotency_key="dedupe-1")
        assert start.id == "batch-1"
        assert captured == {"endpoint": "/v2/batch/scrape", "headers": {"x-idempotency-key": "dedupe-1"}}
