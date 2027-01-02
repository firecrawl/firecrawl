import asyncio

import pytest

from firecrawl import AsyncFirecrawl, Firecrawl
from firecrawl.v2.client import FirecrawlClient
from firecrawl.v2.client_async import AsyncFirecrawlClient
from firecrawl.v2.utils.api_origin import validate_api_url


VALID_URLS = [
    "https://api.firecrawl.dev",
    "http://localhost:3002",
    "http://127.0.0.1:3002",
    "https://firecrawl.example.com/prefix",
]


INVALID_URLS = [
    "localhost:3002",
    "127.0.0.1:3002",
    "api.firecrawl.dev",
    "ftp://localhost:3002",
    "ws://localhost:3002",
    "http://",
    "",
    "   ",
    "http://localhost:abc",
    "http://local host:3002",
    "http://[::1",
]


@pytest.mark.parametrize("api_url", VALID_URLS)
def test_validate_api_url_accepts_absolute_http_urls(api_url):
    assert validate_api_url(api_url) == api_url


@pytest.mark.parametrize("api_url", INVALID_URLS)
def test_validate_api_url_rejects_invalid_urls(api_url):
    with pytest.raises(ValueError, match="api_url"):
        validate_api_url(api_url)


@pytest.mark.parametrize("api_url", INVALID_URLS)
def test_sync_clients_reject_invalid_api_url_at_construction(api_url):
    with pytest.raises(ValueError, match="api_url"):
        FirecrawlClient(api_key="fc-test", api_url=api_url)
    with pytest.raises(ValueError, match="api_url"):
        Firecrawl(api_key="fc-test", api_url=api_url)


@pytest.mark.parametrize("api_url", INVALID_URLS)
def test_async_clients_reject_invalid_api_url_at_construction(api_url):
    with pytest.raises(ValueError, match="api_url"):
        AsyncFirecrawlClient(api_key="fc-test", api_url=api_url)
    with pytest.raises(ValueError, match="api_url"):
        AsyncFirecrawl(api_key="fc-test", api_url=api_url)


def _close_async_transport(client):
    asyncio.run(client.async_http_client.close())


def test_valid_api_url_is_kept_on_sync_clients():
    url = "http://localhost:3002"
    direct = FirecrawlClient(api_key="fc-test", api_url=url)
    wrapper = Firecrawl(api_key="fc-test", api_url=url)

    assert direct.config.api_url == url
    assert direct.http_client.api_url == url
    assert wrapper.api_url == url
    assert wrapper._v2_client.http_client.api_url == url


def test_async_firecrawl_client_keeps_valid_api_url_on_both_transports():
    url = "http://localhost:3002"
    client = AsyncFirecrawlClient(api_key="fc-test", api_url=url)

    try:
        assert client.http_client.api_url == url
        assert client.async_http_client.api_url == url
    finally:
        _close_async_transport(client)


def test_async_firecrawl_wrapper_keeps_valid_api_url_on_both_transports():
    url = "http://localhost:3002"
    wrapper = AsyncFirecrawl(api_key="fc-test", api_url=url)
    inner = wrapper._v2_client

    try:
        assert wrapper.api_url == url
        assert inner.http_client.api_url == url
        assert inner.async_http_client.api_url == url
    finally:
        _close_async_transport(inner)
