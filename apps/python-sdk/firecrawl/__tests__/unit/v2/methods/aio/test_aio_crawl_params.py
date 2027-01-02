import pytest
from firecrawl.v2.types import CrawlParamsRequest
from firecrawl.v2.methods.aio import crawl as aio_crawl


@pytest.mark.asyncio
async def test_crawl_params_request_validation():
    with pytest.raises(ValueError):
        await aio_crawl.crawl_params_preview(None, CrawlParamsRequest(url="", prompt="x"))
    with pytest.raises(ValueError):
        await aio_crawl.crawl_params_preview(None, CrawlParamsRequest(url="https://x", prompt=""))



@pytest.mark.asyncio
async def test_async_crawl_params_preview_converts_nested_scrape_options():
    from unittest.mock import AsyncMock, Mock

    from firecrawl.v2.client_async import AsyncFirecrawlClient

    client = AsyncFirecrawlClient(api_key="test-api-key")
    response = Mock(status_code=200)
    response.json.return_value = {
        "success": True,
        "data": {
            "limit": 25,
            "delay": 2,
            "integration": "test-app",
            "scrapeOptions": {
                "includeTags": ["main"],
                "excludeTags": ["nav"],
                "onlyMainContent": True,
                "waitFor": 250,
                "skipTlsVerification": False,
                "removeBase64Images": True,
                "formats": ["markdown"],
                "headers": {"x-test": "1"},
            },
        },
    }
    client.async_http_client.post = AsyncMock(return_value=response)

    preview = await client.crawl_params_preview("https://example.com", "Find articles")

    assert preview.limit == 25
    assert preview.delay == 2
    assert preview.integration == "test-app"
    opts = preview.scrape_options
    assert opts is not None
    assert opts.include_tags == ["main"]
    assert opts.exclude_tags == ["nav"]
    assert opts.only_main_content is True
    assert opts.wait_for == 250
    assert opts.skip_tls_verification is False
    assert opts.remove_base64_images is True
    assert opts.formats is not None
    assert opts.headers == {"x-test": "1"}
