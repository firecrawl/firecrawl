from unittest.mock import AsyncMock, Mock

import pytest

from firecrawl.v2.methods import batch
from firecrawl.v2.methods.aio import batch as async_batch


@pytest.mark.asyncio
@pytest.mark.parametrize("use_async", [False, True], ids=["sync", "async"])
async def test_start_batch_leaves_invalid_urls_for_the_api_to_report(use_async):
    urls = ["https://example.com ", "not a url", ""]
    response = Mock(ok=True, status_code=200)
    response.json.return_value = {
        "success": True,
        "id": "job-1",
        "url": "https://api.firecrawl.dev/v2/batch/scrape/job-1",
        "invalidURLs": ["not a url", ""],
    }
    client = Mock()
    if use_async:
        client.post = AsyncMock(return_value=response)
        result = await async_batch.start_batch_scrape(client, urls, ignore_invalid_urls=True)
    else:
        client.post.return_value = response
        result = batch.start_batch_scrape(client, urls, ignore_invalid_urls=True)

    client.post.assert_called_once()
    path, payload = client.post.call_args.args
    assert path == "/v2/batch/scrape"
    assert payload["urls"] == ["https://example.com", "not a url", ""]
    assert payload["ignoreInvalidURLs"] is True
    assert result.invalid_urls == ["not a url", ""]


@pytest.mark.parametrize("prepare", [batch.prepare_batch_scrape_request, async_batch._prepare])
@pytest.mark.parametrize("options", [{}, {"ignore_invalid_urls": False}])
def test_batch_rejects_invalid_urls_unless_explicitly_ignored(prepare, options):
    with pytest.raises(ValueError, match="URL must start"):
        prepare(["https://example.com", "not a url"], **options)


@pytest.mark.parametrize("prepare", [batch.prepare_batch_scrape_request, async_batch._prepare])
@pytest.mark.parametrize("urls", [[], ["https://example.com", None], "https://example.com"])
def test_ignore_invalid_urls_still_requires_a_nonempty_batch_of_strings(prepare, urls):
    with pytest.raises(ValueError):
        prepare(urls, ignore_invalid_urls=True)
