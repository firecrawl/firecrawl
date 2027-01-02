"""
Unit tests for crawl params functionality in Firecrawl v2 SDK.
"""

import pytest
from firecrawl.v2.types import CrawlParamsRequest, CrawlParamsData


class TestCrawlParamsRequest:
    """Unit tests for CrawlParamsRequest."""

    def test_crawl_params_request_creation(self):
        """Test creating CrawlParamsRequest with valid data."""
        request = CrawlParamsRequest(
            url="https://example.com",
            prompt="Extract all blog posts"
        )
        
        assert request.url == "https://example.com"
        assert request.prompt == "Extract all blog posts"

    def test_crawl_params_request_serialization(self):
        """Test that CrawlParamsRequest serializes correctly."""
        request = CrawlParamsRequest(
            url="https://example.com",
            prompt="Extract all blog posts and documentation"
        )
        
        data = request.model_dump()
        
        assert data["url"] == "https://example.com"
        assert data["prompt"] == "Extract all blog posts and documentation"


class TestCrawlParamsData:
    """Unit tests for CrawlParamsData."""

    def test_crawl_params_data_creation(self):
        """Test creating CrawlParamsData with minimal data."""
        data = CrawlParamsData()
        
        assert data.include_paths is None
        assert data.exclude_paths is None
        assert data.max_discovery_depth is None
        assert data.sitemap is None
        assert data.limit is None
        assert data.crawl_entire_domain is False
        assert data.allow_external_links is False
        assert data.scrape_options is None
        assert data.warning is None

    def test_crawl_params_data_with_values(self):
        """Test creating CrawlParamsData with values."""
        data = CrawlParamsData(
            include_paths=["/blog/*"],
            exclude_paths=["/admin/*"],
            max_discovery_depth=3,
            limit=50,
            crawl_entire_domain=True,
            allow_external_links=False,
            warning="Test warning"
        )
        
        assert data.include_paths == ["/blog/*"]
        assert data.exclude_paths == ["/admin/*"]
        assert data.max_discovery_depth == 3
        assert data.limit == 50
        assert data.crawl_entire_domain is True
        assert data.allow_external_links is False
        assert data.warning == "Test warning" 


def test_sync_crawl_params_preview_converts_nested_scrape_options(monkeypatch):
    from unittest.mock import Mock

    from firecrawl.v2.client import FirecrawlClient

    client = FirecrawlClient(api_key="test-api-key")
    response = Mock(status_code=200)
    response.json.return_value = {
        "success": True,
        "data": {
            "limit": 25,
            "delay": 2,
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
    monkeypatch.setattr(client.http_client, "post", Mock(return_value=response))

    preview = client.crawl_params_preview("https://example.com", "Find articles")

    assert preview.limit == 25
    assert preview.delay == 2
    opts = preview.scrape_options
    assert opts is not None
    assert opts.include_tags == ["main"]
    assert opts.exclude_tags == ["nav"]
    assert opts.only_main_content is True
    assert opts.wait_for == 250
    assert opts.skip_tls_verification is False
    assert opts.remove_base64_images is True
    assert opts.formats is not None
    assert opts.formats.formats[0].type == "markdown"
    assert opts.headers == {"x-test": "1"}
