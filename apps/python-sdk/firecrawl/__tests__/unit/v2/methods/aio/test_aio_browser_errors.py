"""Error-handling tests for the async v2 browser session methods.

The async browser methods must surface API failures the same way the sync
methods do instead of returning an error payload as a response model.
"""

import pytest

from firecrawl.v2.methods.aio import browser as aio_browser
from firecrawl.v2.utils.error_handler import (
    BadRequestError,
    InternalServerError,
    RateLimitError,
    UnauthorizedError,
)


class FakeResponse:
    """Minimal stand-in for an httpx response."""

    def __init__(self, status_code=200, payload=None):
        self.status_code = status_code
        self._payload = {} if payload is None else payload
        self.text = str(self._payload)

    def json(self):
        return self._payload


class FakeAsyncHttpClient:
    def __init__(self, response):
        self._response = response

    async def post(self, endpoint, data=None, **kwargs):
        return self._response

    async def get(self, endpoint, **kwargs):
        return self._response

    async def delete(self, endpoint, **kwargs):
        return self._response


@pytest.mark.asyncio
async def test_browser_raises_bad_request_error():
    client = FakeAsyncHttpClient(
        FakeResponse(400, {"success": False, "error": "invalid ttl"})
    )
    with pytest.raises(BadRequestError) as exc:
        await aio_browser.browser(client, ttl=1)
    assert "create browser session" in str(exc.value)
    assert exc.value.status_code == 400


@pytest.mark.asyncio
async def test_browser_execute_raises_unauthorized_error():
    client = FakeAsyncHttpClient(
        FakeResponse(401, {"success": False, "error": "Unauthorized"})
    )
    with pytest.raises(UnauthorizedError) as exc:
        await aio_browser.browser_execute(client, "session-1", "print(1)")
    assert "execute browser code" in str(exc.value)
    assert exc.value.status_code == 401


@pytest.mark.asyncio
async def test_delete_browser_raises_internal_server_error():
    client = FakeAsyncHttpClient(
        FakeResponse(500, {"success": False, "error": "session backend down"})
    )
    with pytest.raises(InternalServerError) as exc:
        await aio_browser.delete_browser(client, "session-1")
    assert "delete browser session" in str(exc.value)
    assert exc.value.status_code == 500


@pytest.mark.asyncio
async def test_list_browsers_raises_rate_limit_error():
    client = FakeAsyncHttpClient(
        FakeResponse(429, {"success": False, "error": "too many requests"})
    )
    with pytest.raises(RateLimitError) as exc:
        await aio_browser.list_browsers(client, status="active")
    assert "list browser sessions" in str(exc.value)
    assert exc.value.status_code == 429


@pytest.mark.asyncio
async def test_browser_success_response_is_still_returned():
    client = FakeAsyncHttpClient(
        FakeResponse(
            200,
            {
                "success": True,
                "id": "session-1",
                "cdpUrl": "wss://browser.example.com/cdp",
            },
        )
    )
    result = await aio_browser.browser(client)
    assert result.success is True
    assert result.id == "session-1"
    assert result.cdp_url == "wss://browser.example.com/cdp"
