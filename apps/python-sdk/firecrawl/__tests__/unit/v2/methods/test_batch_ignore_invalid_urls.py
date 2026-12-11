"""Regression tests for batch URL validation in both Python clients."""

import asyncio
from unittest.mock import AsyncMock, Mock

import pytest

from firecrawl.v2 import AsyncFirecrawlClient, FirecrawlClient

VALID_URL = "https://example.com/article"


@pytest.fixture(params=[False, True], ids=["sync", "async"])
def batch_client(request):
    if request.param:
        client = object.__new__(AsyncFirecrawlClient)
        post = AsyncMock()
        client.async_http_client = Mock(post=post)

        def start(urls, **kwargs):
            return asyncio.run(client.start_batch_scrape(urls, **kwargs))

        return start, post

    client = object.__new__(FirecrawlClient)
    post = Mock()
    client.http_client = Mock(post=post, _prepare_headers=Mock(return_value={}))
    return client.start_batch_scrape, post


@pytest.mark.parametrize("bad_url", ["not a URL", ""])
def test_batch_start_reports_invalid_urls_when_skip_requested(batch_client, bad_url):
    start, post = batch_client
    post.return_value = Mock(
        ok=True,
        status_code=200,
        json=Mock(
            return_value={
                "success": True,
                "id": "batch-test",
                "url": "https://api.example.com/v2/batch/scrape/batch-test",
                "invalidURLs": [bad_url],
            },
        ),
    )

    response = start([VALID_URL, bad_url], ignore_invalid_urls=True)

    assert response.id == "batch-test"
    assert response.invalid_urls == [bad_url]
    assert post.call_count == 1
    assert post.call_args.args == (
        "/v2/batch/scrape",
        {"urls": [VALID_URL, bad_url], "ignoreInvalidURLs": True},
    )


@pytest.mark.parametrize("kwargs", [{}, {"ignore_invalid_urls": False}])
def test_batch_start_still_rejects_invalid_urls_in_strict_mode(batch_client, kwargs):
    start, post = batch_client
    with pytest.raises(ValueError, match="URL must start"):
        start([VALID_URL, "not a URL"], **kwargs)
    post.assert_not_called()


@pytest.mark.parametrize("urls", [[], [VALID_URL, None]])
def test_batch_start_still_rejects_invalid_input_shape(batch_client, urls):
    start, post = batch_client
    with pytest.raises(ValueError):
        start(urls, ignore_invalid_urls=True)
    post.assert_not_called()
