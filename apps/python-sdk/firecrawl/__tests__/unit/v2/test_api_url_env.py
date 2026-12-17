"""FIRECRAWL_API_URL resolution for the v2 and top-level clients."""

import pytest

from firecrawl import AsyncFirecrawl, Firecrawl
from firecrawl.v2.client import FirecrawlClient
from firecrawl.v2.client_async import AsyncFirecrawlClient
from firecrawl.v2.utils.http_client import DEFAULT_API_URL

SELF_HOST = "http://localhost:3002"
CLIENTS = [Firecrawl, AsyncFirecrawl, FirecrawlClient, AsyncFirecrawlClient]


def _api_urls(client):
    if isinstance(client, (Firecrawl, AsyncFirecrawl)):
        v2 = client._v2_client
        urls = [client.api_url, v2.http_client.api_url]
        if isinstance(v2, FirecrawlClient):
            urls.append(v2.config.api_url)
        else:
            urls.append(v2.async_http_client.api_url)
        return urls
    if isinstance(client, FirecrawlClient):
        return [client.config.api_url, client.http_client.api_url]
    return [client.http_client.api_url, client.async_http_client.api_url]


def _assert_url(client, expected):
    urls = _api_urls(client)
    assert urls == [expected] * len(urls)


def _api_key(client):
    if isinstance(client, (Firecrawl, AsyncFirecrawl)):
        return client._v2_client.http_client.api_key
    return client.http_client.api_key


@pytest.fixture(autouse=True)
def _clear_firecrawl_env(monkeypatch):
    monkeypatch.delenv("FIRECRAWL_API_URL", raising=False)
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)


@pytest.mark.parametrize("cls", CLIENTS)
def test_omitted_api_url_uses_env(cls, monkeypatch):
    monkeypatch.setenv("FIRECRAWL_API_URL", SELF_HOST)
    _assert_url(cls(api_key="fc-test"), SELF_HOST)


@pytest.mark.parametrize("cls", CLIENTS)
def test_none_api_url_uses_env(cls, monkeypatch):
    monkeypatch.setenv("FIRECRAWL_API_URL", SELF_HOST)
    _assert_url(cls(api_key="fc-test", api_url=None), SELF_HOST)


@pytest.mark.parametrize("cls", CLIENTS)
@pytest.mark.parametrize(
    "explicit",
    [
        "https://explicit.example",
        "https://api.firecrawl.dev",
        "https://api.firecrawl.dev/",
        "  https://explicit.example/  ",
    ],
)
def test_explicit_api_url_overrides_env(cls, monkeypatch, explicit):
    monkeypatch.setenv("FIRECRAWL_API_URL", SELF_HOST)
    _assert_url(cls(api_key="fc-test", api_url=explicit), explicit.strip().rstrip("/"))


@pytest.mark.parametrize("cls", CLIENTS)
@pytest.mark.parametrize("value", [None, "", "   ", "\n\t"])
def test_unset_or_blank_env_falls_back_to_cloud(cls, monkeypatch, value):
    if value is None:
        monkeypatch.delenv("FIRECRAWL_API_URL", raising=False)
    else:
        monkeypatch.setenv("FIRECRAWL_API_URL", value)
    _assert_url(cls(api_key="fc-test"), DEFAULT_API_URL)
    _assert_url(cls(api_key="fc-test", api_url=None), DEFAULT_API_URL)


@pytest.mark.parametrize("cls", CLIENTS)
@pytest.mark.parametrize(
    "raw",
    [
        "http://localhost:3002/",
        "http://localhost:3002///",
        "  http://localhost:3002/  ",
        "\thttp://localhost:3002/\n",
    ],
)
def test_env_strips_whitespace_and_trailing_slashes(cls, monkeypatch, raw):
    monkeypatch.setenv("FIRECRAWL_API_URL", raw)
    _assert_url(cls(api_key="fc-test"), SELF_HOST)


@pytest.mark.parametrize("cls", CLIENTS)
@pytest.mark.parametrize("blank", ["", "   ", "///"])
def test_explicit_blank_does_not_read_env(cls, monkeypatch, blank):
    monkeypatch.setenv("FIRECRAWL_API_URL", SELF_HOST)
    _assert_url(cls(api_key="fc-test", api_url=blank), DEFAULT_API_URL)


@pytest.mark.parametrize("cls", CLIENTS)
def test_self_hosted_env_without_api_key(cls, monkeypatch):
    monkeypatch.setenv("FIRECRAWL_API_URL", SELF_HOST + "/")
    client = cls()
    _assert_url(client, SELF_HOST)
    assert _api_key(client) is None
    if isinstance(client, (Firecrawl, AsyncFirecrawl)):
        # The resolved URL is forwarded once. v1 must not fall back to the
        # cloud default or read FIRECRAWL_API_URL again.
        assert client.v1._client.api_url == SELF_HOST
        assert client.v1._client.api_key is None


@pytest.mark.parametrize("cls", [Firecrawl, AsyncFirecrawl])
def test_v1_keeps_url_resolved_at_construction(cls, monkeypatch):
    monkeypatch.setenv("FIRECRAWL_API_URL", SELF_HOST)
    client = cls(api_key="fc-test")
    monkeypatch.setenv("FIRECRAWL_API_URL", "http://other.example:9")
    assert client.api_url == SELF_HOST
    assert client.v1._client.api_url == SELF_HOST
    assert client._v2_client.http_client.api_url == SELF_HOST
