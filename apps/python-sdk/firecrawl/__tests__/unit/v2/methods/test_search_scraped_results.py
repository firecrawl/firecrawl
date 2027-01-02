"""Search results with scrape_options must keep the scraped content.

The API merges the scraped Document into the original search result, so the
item carries both search fields (position, snippet, image metadata, ...) and
document fields (answer, images, markdown, metadata, ...).
"""

import asyncio

import pytest

from firecrawl.v2.methods import search as sync_search
from firecrawl.v2.methods.aio import search as async_search
from firecrawl.v2.types import (
    Document,
    SearchData,
    SearchDocument,
    SearchRequest,
    SearchResultImages,
    SearchResultNews,
    SearchResultWeb,
)


def _payload(group: str, items):
    return {
        "success": True,
        "data": {group: items},
    }


class _SyncResponse:
    status_code = 200

    def __init__(self, body):
        self._body = body

    def json(self):
        return self._body


def _run_sync(body) -> SearchData:
    class Client:
        def post(self, endpoint, payload):
            assert endpoint == "/v2/search"
            return _SyncResponse(body)

    return sync_search.search(Client(), SearchRequest(query="example"))


class _AsyncResponse(_SyncResponse):
    pass


def _run_async(body) -> SearchData:
    class Client:
        async def post(self, endpoint, payload):
            assert endpoint == "/v2/search"
            return _AsyncResponse(body)

    return asyncio.run(async_search.search(Client(), SearchRequest(query="example")))


def _both(body):
    return [_run_sync(body), _run_async(body)]


def test_question_format_answer_is_preserved():
    body = _payload(
        "web",
        [
            {
                "url": "https://example.com/product",
                "title": "Example product",
                "description": "A product page",
                "position": 3,
                "answer": "$19",
                "metadata": {"sourceURL": "https://example.com/product", "statusCode": 200},
            }
        ],
    )

    for result in _both(body):
        item = result.web[0]
        assert isinstance(item, SearchDocument)
        assert isinstance(item, Document)
        assert item.answer == "$19"
        assert item.url == "https://example.com/product"
        assert item.title == "Example product"
        assert item.position == 3
        assert item.metadata is not None
        assert item.metadata.source_url == "https://example.com/product"
        assert item.metadata.status_code == 200


def test_images_format_page_images_are_preserved():
    body = _payload(
        "web",
        [
            {
                "url": "https://example.com/gallery",
                "title": "Gallery",
                "position": 1,
                "images": ["https://example.com/a.png", "https://example.com/b.png"],
                "metadata": {"sourceURL": "https://example.com/gallery", "statusCode": 200},
            }
        ],
    )

    for result in _both(body):
        item = result.web[0]
        assert isinstance(item, SearchDocument)
        assert item.images == ["https://example.com/a.png", "https://example.com/b.png"]
        assert item.url == "https://example.com/gallery"
        assert item.position == 1


def test_scrape_failure_metadata_is_preserved():
    body = _payload(
        "web",
        [
            {
                "url": "https://example.com/broken",
                "title": "Broken",
                "description": "Could not scrape",
                "position": 2,
                "metadata": {
                    "statusCode": 500,
                    "error": "The connection was reset by the peer.",
                    "proxyUsed": "basic",
                },
            }
        ],
    )

    for result in _both(body):
        item = result.web[0]
        assert isinstance(item, SearchDocument)
        assert item.metadata is not None
        assert item.metadata.status_code == 500
        assert item.metadata.error == "The connection was reset by the peer."
        assert item.position == 2


def test_scraped_news_keeps_source_fields():
    body = _payload(
        "news",
        [
            {
                "title": "News title",
                "url": "https://news.example/story",
                "snippet": "Short snippet",
                "date": "2026-01-01",
                "imageUrl": "https://news.example/cover.jpg",
                "position": 4,
                "markdown": "# News title",
                "metadata": {"sourceURL": "https://news.example/story", "statusCode": 200},
            }
        ],
    )

    for result in _both(body):
        item = result.news[0]
        assert isinstance(item, SearchDocument)
        assert item.markdown == "# News title"
        assert item.snippet == "Short snippet"
        assert item.date == "2026-01-01"
        assert item.image_url == "https://news.example/cover.jpg"
        assert item.position == 4


def test_scraped_image_result_keeps_image_metadata():
    body = _payload(
        "images",
        [
            {
                "title": "Chart",
                "url": "https://images.example/chart",
                "imageUrl": "https://images.example/chart.png",
                "imageWidth": 1200,
                "imageHeight": 630,
                "position": 5,
                "answer": "A bar chart",
                "metadata": {"sourceURL": "https://images.example/chart", "statusCode": 200},
            }
        ],
    )

    for result in _both(body):
        item = result.images[0]
        assert isinstance(item, SearchDocument)
        assert item.answer == "A bar chart"
        assert item.image_url == "https://images.example/chart.png"
        assert item.image_width == 1200
        assert item.image_height == 630
        assert item.position == 5


def test_markdown_scraped_results_remain_documents():
    body = _payload(
        "web",
        [
            {
                "url": "https://example.com/doc",
                "title": "Doc",
                "description": "A doc",
                "position": 1,
                "markdown": "# Doc",
                "metadata": {"sourceURL": "https://example.com/doc", "statusCode": 200},
            }
        ],
    )

    for result in _both(body):
        item = result.web[0]
        assert isinstance(item, SearchDocument)
        assert item.markdown == "# Doc"


def test_plain_search_results_keep_source_specific_models():
    body = {
        "success": True,
        "data": {
            "web": [{"url": "https://a.example", "title": "A", "description": "d", "position": 1}],
            "news": [{"url": "https://b.example", "title": "B", "snippet": "s", "position": 2}],
            "images": [{"url": "https://c.example", "title": "C", "imageUrl": "https://c.example/x.png"}],
        },
    }

    for result in _both(body):
        assert type(result.web[0]) is SearchResultWeb
        assert type(result.news[0]) is SearchResultNews
        assert type(result.images[0]) is SearchResultImages
        assert not isinstance(result.web[0], Document)
        assert result.web[0].url == "https://a.example"
        assert result.news[0].snippet == "s"


def test_attributes_only_scraped_result_is_search_document_and_exported():
    from firecrawl.types import SearchDocument as PublicSearchDocument

    assert PublicSearchDocument is SearchDocument
    body = _payload(
        "web",
        [
            {
                "url": "https://example.com/attrs",
                "title": "Attrs",
                "position": 1,
                "attributes": [{"selector": "h1", "attribute": "text", "values": ["Hello"]}],
            }
        ],
    )

    for result in _both(body):
        item = result.web[0]
        assert isinstance(item, SearchDocument)
        assert item.attributes == [
            {"selector": "h1", "attribute": "text", "values": ["Hello"]}
        ]
