from unittest.mock import AsyncMock, Mock

import pytest
from firecrawl.v2.client_async import AsyncFirecrawlClient
from firecrawl.v2.types import Location, MapOptions
from firecrawl.v2.methods.aio.map import _prepare_map_request


class TestAsyncMapRequestPreparation:
    def test_basic(self):
        payload = _prepare_map_request("https://example.com")
        assert payload["url"] == "https://example.com"

    def test_fields(self):
        opts = MapOptions(
            search="docs",
            include_subdomains=True,
            ignore_query_parameters=True,
            limit=10,
            sitemap="only",
            timeout=15000,
            integration="  _unit-test  ",
            location=Location(country="US", languages=["en"]),
        )
        payload = _prepare_map_request("https://example.com", opts)
        assert payload["search"] == "docs"
        assert payload["includeSubdomains"] is True
        assert payload["ignoreQueryParameters"] is True
        assert payload["limit"] == 10
        assert payload["sitemap"] == "only"
        assert payload["timeout"] == 15000
        assert payload["integration"] == "_unit-test"
        assert payload["location"] == {"country": "US", "languages": ["en"]}

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("kwargs", "expected_key", "expected_value"),
        [
            ({"ignore_query_parameters": True}, "ignoreQueryParameters", True),
            (
                {"location": Location(country="US", languages=["en"])},
                "location",
                {"country": "US", "languages": ["en"]},
            ),
        ],
    )
    async def test_async_client_forwards_option_independently(
        self, kwargs, expected_key, expected_value
    ):
        client = AsyncFirecrawlClient(api_key="fc-test")
        response = Mock(status_code=200)
        response.json.return_value = {"success": True, "links": []}
        client.async_http_client.post = AsyncMock(return_value=response)

        await client.map("https://example.com", **kwargs)

        path, body = client.async_http_client.post.call_args[0]
        assert path == "/v2/map"
        assert body == {
            "url": "https://example.com",
            "sitemap": "include",
            expected_key: expected_value,
        }

