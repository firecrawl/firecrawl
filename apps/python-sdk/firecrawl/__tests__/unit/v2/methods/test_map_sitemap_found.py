from unittest.mock import AsyncMock, Mock

import pytest

from firecrawl.v2.methods.aio.map import map as async_map
from firecrawl.v2.methods.map import map as map_urls


def response(body):
    result = Mock(status_code=200, ok=True)
    result.json.return_value = body
    return result


@pytest.mark.parametrize("value", [True, False, None])
def test_sync_map_returns_sitemap_found(value):
    body = {"success": True, "links": []}
    if value is not None:
        body["sitemapFound"] = value
    client = Mock()
    client.post.return_value = response(body)
    assert map_urls(client, "https://example.com").sitemap_found is value


@pytest.mark.asyncio
@pytest.mark.parametrize("value", [True, False, None])
async def test_async_map_returns_sitemap_found(value):
    body = {"success": True, "links": []}
    if value is not None:
        body["sitemapFound"] = value
    client = Mock()
    client.post = AsyncMock(return_value=response(body))
    result = await async_map(client, "https://example.com")
    assert result.sitemap_found is value
