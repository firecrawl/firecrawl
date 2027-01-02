import pytest

from firecrawl.v2.client_async import AsyncFirecrawlClient
from firecrawl.v2.methods.aio.extract import (
    extract,
    get_extract_status,
    start_extract,
)
from firecrawl.v2.types import AgentOptions
from firecrawl.v2.utils.error_handler import BadRequestError


class _FakeAsyncResponse:
    def __init__(self, status_code, payload):
        self.status_code = status_code
        self._payload = payload
        self.headers = {}
        self.text = str(payload)

    def json(self):
        return self._payload


class _FakeAsyncClient:
    def __init__(self, *, post_response=None, get_response=None):
        self.post_response = post_response
        self.get_response = get_response
        self.post_calls = []
        self.get_calls = []

    async def post(self, endpoint, payload):
        self.post_calls.append((endpoint, payload))
        return self.post_response

    async def get(self, endpoint):
        self.get_calls.append(endpoint)
        return self.get_response


class TestAsyncExtractParity:
    @pytest.mark.asyncio
    async def test_start_extract_forwards_agent_and_normalizes_response(self):
        client = _FakeAsyncClient(
            post_response=_FakeAsyncResponse(
                200,
                {
                    "success": True,
                    "id": "extract-1",
                    "status": "processing",
                    "expiresAt": "2026-01-01T00:00:00Z",
                    "creditsUsed": 3,
                    "tokensUsed": 9,
                },
            )
        )

        result = await start_extract(
            client,
            ["https://example.com"],
            prompt="Extract the title",
            agent=AgentOptions(model="FIRE-1"),
        )

        endpoint, payload = client.post_calls[0]
        assert endpoint == "/v2/extract"
        assert payload["agent"] == {"model": "FIRE-1"}
        assert payload["prompt"] == "Extract the title"
        assert result.id == "extract-1"
        assert result.expires_at is not None
        assert result.credits_used == 3
        assert result.tokens_used == 9

    @pytest.mark.asyncio
    async def test_start_extract_raises_firecrawl_error_on_http_error(self):
        client = _FakeAsyncClient(
            post_response=_FakeAsyncResponse(
                400, {"success": False, "error": "Invalid extract request"}
            )
        )

        with pytest.raises(BadRequestError) as exc_info:
            await start_extract(client, ["https://example.com"], prompt="Extract")

        assert exc_info.value.status_code == 400
        assert "Invalid extract request" in str(exc_info.value)

    @pytest.mark.asyncio
    async def test_get_extract_status_handles_errors_and_normalizes(self):
        success_client = _FakeAsyncClient(
            get_response=_FakeAsyncResponse(
                200,
                {
                    "success": True,
                    "id": "extract-1",
                    "status": "completed",
                    "expiresAt": "2026-01-01T00:00:00Z",
                    "creditsUsed": 2,
                    "tokensUsed": 5,
                },
            )
        )

        result = await get_extract_status(success_client, "extract-1")

        assert success_client.get_calls == ["/v2/extract/extract-1"]
        assert result.expires_at is not None
        assert result.credits_used == 2
        assert result.tokens_used == 5

        error_client = _FakeAsyncClient(
            get_response=_FakeAsyncResponse(
                400, {"success": False, "error": "Extract job not found"}
            )
        )

        with pytest.raises(BadRequestError):
            await get_extract_status(error_client, "missing")

    @pytest.mark.asyncio
    async def test_get_extract_status_returns_failed_job_response(self):
        client = _FakeAsyncClient(
            get_response=_FakeAsyncResponse(
                200,
                {
                    "success": False,
                    "id": "extract-1",
                    "status": "failed",
                    "error": "Extraction failed",
                },
            )
        )

        result = await get_extract_status(client, "extract-1")

        assert result.success is False
        assert result.status == "failed"
        assert result.error == "Extraction failed"

    @pytest.mark.asyncio
    async def test_extract_waits_and_forwards_agent(self):
        client = _FakeAsyncClient(
            post_response=_FakeAsyncResponse(
                200, {"success": True, "id": "extract-1", "status": "processing"}
            ),
            get_response=_FakeAsyncResponse(
                200,
                {
                    "success": True,
                    "id": "extract-1",
                    "status": "completed",
                    "data": {"title": "Done"},
                    "creditsUsed": 2,
                },
            ),
        )

        result = await extract(
            client,
            ["https://example.com"],
            prompt="Extract the title",
            agent=AgentOptions(model="v3-beta"),
        )

        assert client.post_calls[0][1]["agent"] == {"model": "v3-beta"}
        assert client.get_calls == ["/v2/extract/extract-1"]
        assert result.status == "completed"
        assert result.data == {"title": "Done"}
        assert result.credits_used == 2

    @pytest.mark.asyncio
    async def test_async_client_start_extract_forwards_agent(self):
        client = AsyncFirecrawlClient(api_key="fc-test")
        fake_http = _FakeAsyncClient(
            post_response=_FakeAsyncResponse(
                200, {"success": True, "id": "extract-1", "status": "processing"}
            )
        )
        client.async_http_client = fake_http

        result = await client.start_extract(
            ["https://example.com"],
            prompt="Extract the title",
            agent=AgentOptions(model="FIRE-1"),
        )

        endpoint, payload = fake_http.post_calls[0]
        assert endpoint == "/v2/extract"
        assert payload["agent"] == {"model": "FIRE-1"}
        assert result.id == "extract-1"

    @pytest.mark.asyncio
    async def test_async_client_extract_forwards_agent(self):
        client = AsyncFirecrawlClient(api_key="fc-test")
        fake_http = _FakeAsyncClient(
            post_response=_FakeAsyncResponse(
                200, {"success": True, "id": "extract-1", "status": "processing"}
            ),
            get_response=_FakeAsyncResponse(
                200,
                {
                    "success": True,
                    "id": "extract-1",
                    "status": "completed",
                    "data": {"title": "Done"},
                },
            ),
        )
        client.async_http_client = fake_http

        result = await client.extract(
            ["https://example.com"],
            prompt="Extract the title",
            agent=AgentOptions(model="FIRE-1"),
        )

        assert fake_http.post_calls[0][1]["agent"] == {"model": "FIRE-1"}
        assert fake_http.get_calls == ["/v2/extract/extract-1"]
        assert result.status == "completed"
        assert result.data == {"title": "Done"}
