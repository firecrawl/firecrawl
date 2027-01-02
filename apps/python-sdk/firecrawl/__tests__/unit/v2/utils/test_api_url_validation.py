"""Public clients reject malformed base URLs before making a request."""

import asyncio

import pytest

from firecrawl import AsyncFirecrawl, Firecrawl
from firecrawl.v2.client import FirecrawlClient
from firecrawl.v2.client_async import AsyncFirecrawlClient


CLIENTS = [Firecrawl, AsyncFirecrawl, FirecrawlClient, AsyncFirecrawlClient]


def _v2(client):
    return getattr(client, "_v2_client", client)


def _close(client):
    if isinstance(client, (AsyncFirecrawl, AsyncFirecrawlClient)):
        asyncio.run(_v2(client).async_http_client.close())


@pytest.mark.parametrize("client_class", CLIENTS)
@pytest.mark.parametrize(
    "api_url",
    [
        "localhost:3002",
        "api.firecrawl.dev",
        "127.0.0.1:3002",
        "",
        "http://",
        "ftp://localhost:3002",
        "http://:3002",
        "http://[::1",
        "http://localhost:nope",
        "http://localhost:65536",
        "http://localhost:-1",
    ],
)
def test_invalid_api_url_fails_at_construction(client_class, api_url):
    with pytest.raises(ValueError, match=r"api_url.*http:// or https://.*host"):
        client = client_class(api_key="fc-test", api_url=api_url)
        _close(client)


@pytest.mark.parametrize("client_class", CLIENTS)
@pytest.mark.parametrize(
    "api_url",
    ["https://api.firecrawl.dev", "http://localhost:3002", "http://127.0.0.1:3002/prefix/", "http://[::1]:3002"],
)
def test_valid_api_url_is_preserved(client_class, api_url):
    client = client_class(api_key="fc-test", api_url=api_url)
    try:
        assert _v2(client).http_client.api_url == api_url
        if isinstance(client, (AsyncFirecrawl, AsyncFirecrawlClient)):
            assert _v2(client).async_http_client.api_url == api_url
    finally:
        _close(client)


@pytest.mark.parametrize("client_class", CLIENTS)
def test_none_api_url_uses_default(client_class):
    client = client_class(api_key="fc-test", api_url=None)
    try:
        assert _v2(client).http_client.api_url == "https://api.firecrawl.dev"
        if isinstance(client, (AsyncFirecrawl, AsyncFirecrawlClient)):
            assert _v2(client).async_http_client.api_url == "https://api.firecrawl.dev"
    finally:
        _close(client)


@pytest.mark.parametrize("client_class", CLIENTS)
def test_invalid_api_url_does_not_disclose_embedded_credentials(client_class):
    with pytest.raises(ValueError, match=r"api_url.*http:// or https://.*host") as exc:
        client = client_class(api_key="fc-test", api_url="ftp://user:example-secret@localhost:3002")
        _close(client)
    assert "example-secret" not in str(exc.value)
