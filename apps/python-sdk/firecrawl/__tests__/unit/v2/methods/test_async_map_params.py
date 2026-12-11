"""AsyncFirecrawlClient.map accepts the same options as FirecrawlClient.map and sends the same body."""
from unittest.mock import AsyncMock, Mock

import pytest

from firecrawl.v2.client import FirecrawlClient
from firecrawl.v2.client_async import AsyncFirecrawlClient
from firecrawl.v2.types import Location


def response():
    result = Mock(status_code=200, ok=True)
    result.json.return_value = {"success": True, "links": []}
    return result


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "options",
    [
        {"ignore_query_parameters": True},
        {"ignore_query_parameters": False},
        {"location": Location(country="DE", languages=["de"])},
    ],
)
async def test_async_map_sends_same_body_as_sync(options):
    sync_client = FirecrawlClient(api_key="fc-test")
    sync_client.http_client.post = Mock(return_value=response())
    async_client = AsyncFirecrawlClient(api_key="fc-test")
    async_client.async_http_client.post = AsyncMock(return_value=response())

    sync_client.map("https://example.com", **options)
    await async_client.map("https://example.com", **options)

    sync_body = sync_client.http_client.post.call_args.args[1]
    async_body = async_client.async_http_client.post.call_args.args[1]
    assert async_body == sync_body
    assert {"ignoreQueryParameters", "location"} & async_body.keys()
