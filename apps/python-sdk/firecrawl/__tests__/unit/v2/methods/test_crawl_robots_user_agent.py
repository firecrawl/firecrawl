"""`robots_user_agent` must be reachable from the sync crawl()/start_crawl() wrappers."""

from unittest.mock import MagicMock

import pytest

from firecrawl.v2.client import FirecrawlClient
from firecrawl.v2.methods import crawl as crawl_module


def _client_with_mock_post():
    client = FirecrawlClient(api_key="fc-test", api_url="http://localhost:9")
    response = MagicMock()
    response.ok = True
    response.json.return_value = {"success": True, "id": "job-1", "url": "http://x"}
    client.http_client.post = MagicMock(return_value=response)
    return client


@pytest.mark.parametrize("method", ["start_crawl", "crawl"])
def test_sync_wrapper_sends_robots_user_agent(method, monkeypatch):
    client = _client_with_mock_post()
    # `crawl` polls after starting; the polling is not under test.
    monkeypatch.setattr(crawl_module, "wait_for_crawl_completion", MagicMock())

    getattr(client, method)("https://example.com", robots_user_agent="MyBot/1.0")

    sent = client.http_client.post.call_args[0][1]
    assert sent["robotsUserAgent"] == "MyBot/1.0"


@pytest.mark.parametrize("method", ["start_crawl", "crawl"])
def test_sync_wrapper_omits_robots_user_agent_when_unset(method, monkeypatch):
    client = _client_with_mock_post()
    monkeypatch.setattr(crawl_module, "wait_for_crawl_completion", MagicMock())

    getattr(client, method)("https://example.com")

    sent = client.http_client.post.call_args[0][1]
    assert "robotsUserAgent" not in sent
