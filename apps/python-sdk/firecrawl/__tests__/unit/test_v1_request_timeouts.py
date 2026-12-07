# v1 search, map, get and delete requests must carry a per-request timeout so
# a stalled API cannot hang the caller indefinitely.
# Default: the client-wide 30000 ms request timeout plus the 5 s buffer that
# scrape already applies, i.e. 35 s.

from unittest.mock import MagicMock, patch

from firecrawl.v1.client import V1FirecrawlApp

API_URL = "https://api.firecrawl.dev"
DEFAULT_TIMEOUT_S = 35.0


def _app():
    return V1FirecrawlApp(api_key="fc-test-key", api_url=API_URL)


def _response(payload):
    return MagicMock(status_code=200, json=MagicMock(return_value=payload))


def test_search_request_carries_default_timeout():
    # search() must not issue a timeout-free HTTP request when the caller
    # leaves the timeout parameter at its default.
    with patch("firecrawl.v1.client.requests.post", return_value=_response({"success": True, "data": []})) as post:
        _app().search("hello")
    assert post.call_args.kwargs.get("timeout") == DEFAULT_TIMEOUT_S


def test_search_request_converts_custom_timeout():
    with patch("firecrawl.v1.client.requests.post", return_value=_response({"success": True, "data": []})) as post:
        _app().search("hello", timeout=1000)
    assert post.call_args.kwargs.get("timeout") == 6.0


def test_map_request_carries_default_timeout():
    with patch("firecrawl.v1.client.requests.post", return_value=_response({"success": True, "links": []})) as post:
        _app().map_url("https://example.com")
    assert post.call_args.kwargs.get("timeout") == DEFAULT_TIMEOUT_S


def test_map_request_converts_custom_timeout():
    with patch("firecrawl.v1.client.requests.post", return_value=_response({"success": True, "links": []})) as post:
        _app().map_url("https://example.com", timeout=1000)
    assert post.call_args.kwargs.get("timeout") == 6.0


def test_get_request_carries_default_timeout():
    with patch("firecrawl.v1.client.requests.get", return_value=MagicMock(status_code=200)) as get:
        _app()._get_request(f"{API_URL}/v1/some/status", {})
    assert get.call_args.kwargs.get("timeout") == DEFAULT_TIMEOUT_S


def test_get_request_forwards_custom_timeout():
    with patch("firecrawl.v1.client.requests.get", return_value=MagicMock(status_code=200)) as get:
        _app()._get_request(f"{API_URL}/v1/some/status", {}, timeout=10.0)
    assert get.call_args.kwargs.get("timeout") == 10.0


def test_delete_request_carries_default_timeout():
    with patch("firecrawl.v1.client.requests.delete", return_value=MagicMock(status_code=200)) as delete:
        _app()._delete_request(f"{API_URL}/v1/some/job", {})
    assert delete.call_args.kwargs.get("timeout") == DEFAULT_TIMEOUT_S


def test_delete_request_forwards_custom_timeout():
    with patch("firecrawl.v1.client.requests.delete", return_value=MagicMock(status_code=200)) as delete:
        _app()._delete_request(f"{API_URL}/v1/some/job", {}, timeout=10.0)
    assert delete.call_args.kwargs.get("timeout") == 10.0
