"""The API accepts a fractional crawl `delay` (seconds, > 0 and <= 60)."""

from unittest.mock import MagicMock

import pytest

from firecrawl.v2.client import FirecrawlClient
from firecrawl.v2.methods import crawl as crawl_module
from firecrawl.v2.methods.aio import crawl as async_crawl_module
from firecrawl.v2.types import CrawlParamsData, CrawlRequest


def test_crawl_request_accepts_fractional_delay():
    request = CrawlRequest(url="https://example.com", delay=0.5)

    assert request.delay == 0.5
    assert crawl_module._prepare_crawl_request(request)["delay"] == 0.5
    assert async_crawl_module._prepare_crawl_request(request)["delay"] == 0.5


def test_crawl_request_keeps_integer_delay_as_integer():
    request = CrawlRequest(url="https://example.com", delay=2)

    payload = crawl_module._prepare_crawl_request(request)

    assert payload["delay"] == 2
    assert isinstance(payload["delay"], int)


def test_crawl_params_data_accepts_fractional_delay():
    assert CrawlParamsData(delay=1.5).delay == 1.5


@pytest.mark.parametrize("method", ["start_crawl", "crawl"])
def test_sync_client_forwards_fractional_delay(method, monkeypatch):
    client = FirecrawlClient(api_key="fc-test", api_url="http://localhost:9")
    response = MagicMock()
    response.ok = True
    response.json.return_value = {"success": True, "id": "job-1", "url": "http://x"}
    client.http_client.post = MagicMock(return_value=response)
    # `crawl` polls after starting; the polling is not under test.
    monkeypatch.setattr(crawl_module, "wait_for_crawl_completion", MagicMock())

    getattr(client, method)("https://example.com", delay=0.25)

    sent = client.http_client.post.call_args[0][1]
    assert sent["delay"] == 0.25


@pytest.mark.parametrize("bad", [float("nan"), float("inf"), float("-inf")])
def test_crawl_request_rejects_non_finite_delay(bad):
    with pytest.raises(ValueError, match="finite"):
        CrawlRequest(url="https://example.com", delay=bad)
