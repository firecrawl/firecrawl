from unittest.mock import Mock, patch

import pytest

from firecrawl.v2.methods.batch import prepare_batch_scrape_request, start_batch_scrape
from firecrawl.v2.methods.aio import batch as async_batch


def test_sync_batch_accepts_urls_with_leading_whitespace():
    payload = prepare_batch_scrape_request(["  https://example.com", "\thttps://example.org\n"])
    assert payload["urls"] == ["https://example.com", "https://example.org"]


def test_sync_and_async_batch_agree_on_leading_whitespace():
    urls = [" https://example.com"]
    assert prepare_batch_scrape_request(urls)["urls"] == async_batch._prepare(urls)["urls"]


def test_sync_batch_still_rejects_non_http_urls():
    with pytest.raises(ValueError, match="must start with http"):
        prepare_batch_scrape_request(["  ftp://example.com"])
    with pytest.raises(ValueError):
        prepare_batch_scrape_request(["   "])


def test_start_batch_scrape_sends_stripped_urls():
    client = Mock()
    resp = Mock()
    resp.ok = True
    resp.json.return_value = {"success": True, "id": "job-1", "url": "https://api.firecrawl.dev/v2/batch/scrape/job-1"}
    client.post.return_value = resp
    client._prepare_headers.return_value = {}
    start_batch_scrape(client, [" https://example.com"])
    sent = client.post.call_args[0][1]
    assert sent["urls"] == ["https://example.com"]
