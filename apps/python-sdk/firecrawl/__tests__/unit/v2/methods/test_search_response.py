import pytest
from unittest.mock import AsyncMock, Mock

from firecrawl.v2.types import SearchRequest, SearchResultWeb
from firecrawl.v2.methods.search import search
from firecrawl.v2.methods.aio.search import search as search_async


def _response(data):
    response = Mock()
    response.status_code = 200
    response.json.return_value = {"success": True, "data": data}
    return response


# Developer results arrive in the exact web schema; nothing extra on the wire.
DEVELOPER_RESULT = {
    "title": "Retry requests",
    "url": "https://github.com/firecrawl/firecrawl/issues/1",
    "description": "passage",
    "position": 1,
    "category": "developer",
}


class TestSearchDeveloperResults:
    """Unit tests for developer category results in the web group."""

    def test_developer_results_are_parsed_inside_web(self):
        client = Mock()
        client.post.return_value = _response({"web": [DEVELOPER_RESULT]})

        result = search(client, SearchRequest(query="test", categories=["developer"]))

        assert len(result.web) == 1
        assert isinstance(result.web[0], SearchResultWeb)
        assert result.web[0].url.endswith("/issues/1")
        assert result.web[0].category == "developer"
        assert not hasattr(result.web[0], "passages")
        assert not hasattr(result, "developer")

    def test_data_property_lists_developer_results_as_web(self):
        client = Mock()
        client.post.return_value = _response({"web": [DEVELOPER_RESULT]})

        result = search(client, SearchRequest(query="test", categories=["developer"]))

        with pytest.raises(AttributeError, match=r"\.web \(1 results\)"):
            result.data

    @pytest.mark.asyncio
    async def test_developer_results_are_parsed_inside_web_async(self):
        client = Mock()
        client.post = AsyncMock(return_value=_response({"web": [DEVELOPER_RESULT]}))

        result = await search_async(
            client, SearchRequest(query="test", categories=["developer"])
        )

        assert len(result.web) == 1
        assert isinstance(result.web[0], SearchResultWeb)
        assert result.web[0].category == "developer"
        assert not hasattr(result, "developer")

class TestSearchTransportErrors:
    """A transport error without a response is raised as itself, not as an AttributeError."""

    def test_sync_timeout_is_reraised(self):
        import requests

        client = Mock()
        client.post.side_effect = requests.exceptions.ReadTimeout("read timed out")

        with pytest.raises(requests.exceptions.ReadTimeout):
            search(client, SearchRequest(query="test"))

    @pytest.mark.asyncio
    async def test_async_timeout_is_reraised(self):
        import httpx

        client = Mock()
        client.post = AsyncMock(side_effect=httpx.ReadTimeout("read timed out"))

        with pytest.raises(httpx.ReadTimeout):
            await search_async(client, SearchRequest(query="test"))


class TestSearchParseContactsAndLinksFormats:
    """Search supports parse, emails, phoneNumbers, and linksWithText formats and Document responses."""

    def test_prepare_search_request_supports_new_formats_and_rejects_duplicate_parse(self):
        from firecrawl.v2.types import LinksFormat, ParseRulesFormat, ScrapeOptions
        from firecrawl.v2.methods.search import _prepare_search_request
        from firecrawl.v2.methods.aio.search import (
            _prepare_search_request as _prepare_async_search_request,
        )

        req = SearchRequest(
            query="firecrawl",
            scrape_options=ScrapeOptions(
                formats=[
                    ParseRulesFormat(rules={"title": "h1"}),
                    "emails",
                    "phoneNumbers",
                    LinksFormat(include_text=True),
                ]
            ),
        )
        expected_formats = [
            {"type": "parse", "rules": {"title": "h1"}},
            "emails",
            "phoneNumbers",
            {"type": "links", "includeText": True},
        ]
        assert _prepare_search_request(req)["scrapeOptions"]["formats"] == expected_formats
        assert _prepare_async_search_request(req)["scrapeOptions"]["formats"] == expected_formats

        dup_req = SearchRequest(
            query="firecrawl",
            scrape_options=ScrapeOptions(
                formats=[
                    ParseRulesFormat(rules={"a": "h1"}),
                    ParseRulesFormat(rules={"b": "h2"}),
                ]
            ),
        )
        with pytest.raises(ValueError, match="only specify one parse format"):
            _prepare_search_request(dup_req)
        with pytest.raises(ValueError, match="only specify one parse format"):
            _prepare_async_search_request(dup_req)

    def test_search_transforms_contacts_parsed_and_links_with_text_as_documents(self):
        from firecrawl.v2.types import Document, LinkWithText

        client = Mock()
        client.post.return_value = _response(
            {
                "web": [
                    {
                        "url": "https://a.example",
                        "title": "A",
                        "description": "Desc A",
                        "emails": ["team@a.example"],
                    },
                    {
                        "url": "https://b.example",
                        "title": "B",
                        "description": "Desc B",
                        "phoneNumbers": ["+15551234567"],
                    },
                    {
                        "url": "https://c.example",
                        "title": "C",
                        "description": "Desc C",
                        "parsed": {"title": "C"},
                    },
                    {
                        "url": "https://d.example",
                        "title": "D",
                        "description": "Desc D",
                        "linksWithText": [{"url": "https://d.example/x", "text": "X"}],
                    },
                ]
            }
        )

        result = search(client, SearchRequest(query="test"))

        assert len(result.web) == 4
        assert all(isinstance(item, Document) for item in result.web)
        assert result.web[0].url == "https://a.example"
        assert result.web[0].title == "A"
        assert result.web[0].description == "Desc A"
        assert result.web[0].emails == ["team@a.example"]
        assert result.web[1].url == "https://b.example"
        assert result.web[1].phone_numbers == ["+15551234567"]
        assert result.web[2].url == "https://c.example"
        assert result.web[2].parsed == {"title": "C"}
        assert result.web[3].url == "https://d.example"
        assert result.web[3].links_with_text == [
            LinkWithText(url="https://d.example/x", text="X")
        ]

    @pytest.mark.asyncio
    async def test_search_async_transforms_contacts_parsed_and_links_with_text_as_documents(self):
        from firecrawl.v2.types import Document, LinkWithText

        client = Mock()
        client.post = AsyncMock(
            return_value=_response(
                {
                    "web": [
                        {
                            "url": "https://a.example",
                            "title": "A",
                            "description": "Desc A",
                            "emails": ["team@a.example"],
                        },
                        {
                            "url": "https://b.example",
                            "title": "B",
                            "description": "Desc B",
                            "phoneNumbers": ["+15551234567"],
                        },
                        {
                            "url": "https://c.example",
                            "title": "C",
                            "description": "Desc C",
                            "parsed": {"title": "C"},
                        },
                        {
                            "url": "https://d.example",
                            "title": "D",
                            "description": "Desc D",
                            "linksWithText": [{"url": "https://d.example/x", "text": "X"}],
                        },
                    ]
                }
            )
        )

        result = await search_async(client, SearchRequest(query="test"))

        assert len(result.web) == 4
        assert all(isinstance(item, Document) for item in result.web)
        assert result.web[0].url == "https://a.example"
        assert result.web[0].title == "A"
        assert result.web[0].description == "Desc A"
        assert result.web[0].emails == ["team@a.example"]
        assert result.web[1].url == "https://b.example"
        assert result.web[1].phone_numbers == ["+15551234567"]
        assert result.web[2].url == "https://c.example"
        assert result.web[2].parsed == {"title": "C"}
        assert result.web[3].url == "https://d.example"
        assert result.web[3].links_with_text == [
            LinkWithText(url="https://d.example/x", text="X")
        ]


class TestSearchWebDates:
    """Unit tests for the optional date on web results."""

    def test_web_date_is_kept_and_optional(self):
        client = Mock()
        client.post.return_value = _response(
            {
                "web": [
                    {"url": "https://a.example", "date": "2026-10-30T00:00:00Z"},
                    {"url": "https://b.example", "date": "2 days ago"},
                    {"url": "https://c.example"},
                ]
            }
        )

        result = search(client, SearchRequest(query="test"))

        assert [item.date for item in result.web] == [
            "2026-10-30T00:00:00Z",
            "2 days ago",
            None,
        ]
