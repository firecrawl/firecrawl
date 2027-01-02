"""Document must keep the payload of the `attributes` scrape format."""

from unittest.mock import Mock

from firecrawl.v2.methods import scrape as scrape_module
from firecrawl.v2.types import Document, DocumentAttribute, ScrapeOptions


ATTRIBUTES = [{"selector": "a", "attribute": "href", "values": ["/x", "/y"]}]


def test_document_preserves_attributes():
    doc = Document(markdown="# Hi", attributes=ATTRIBUTES)

    assert doc.attributes == [
        DocumentAttribute(selector="a", attribute="href", values=["/x", "/y"])
    ]
    dumped = doc.model_dump(exclude_none=True)
    assert dumped["attributes"] == ATTRIBUTES


def test_scrape_returns_attributes_format_output():
    client = Mock()
    response = Mock(ok=True, status_code=200)
    response.json.return_value = {
        "success": True,
        "data": {"markdown": "# Hi", "attributes": ATTRIBUTES},
    }
    client.post.return_value = response

    doc = scrape_module.scrape(
        client,
        "https://example.com",
        ScrapeOptions(
            formats=[{"type": "attributes", "selectors": [{"selector": "a", "attribute": "href"}]}]
        ),
    )

    assert doc.attributes is not None
    assert doc.attributes[0].selector == "a"
    assert doc.attributes[0].attribute == "href"
    assert doc.attributes[0].values == ["/x", "/y"]


def test_search_attribute_only_results_become_documents_and_keep_attributes():
    import asyncio

    from firecrawl.v2.methods import search as search_module
    from firecrawl.v2.methods.aio import search as aio_search_module
    from firecrawl.v2.types import SearchRequest

    payload = {
        "success": True,
        "data": {
            "web": [
                {
                    "url": "https://example.com",
                    "title": "Example",
                    "attributes": ATTRIBUTES,
                }
            ]
        },
    }
    request = SearchRequest(query="example")

    response = Mock(ok=True, status_code=200)
    response.json.return_value = payload
    client = Mock()
    client.post.return_value = response

    sync_result = search_module.search(client, request)
    assert isinstance(sync_result.web[0], Document)
    assert sync_result.web[0].attributes[0].values == ["/x", "/y"]

    async_response = Mock(status_code=200)
    async_response.json.return_value = payload

    class FakeAsyncClient:
        async def post(self, url, payload=None, **kwargs):
            return async_response

    async_result = asyncio.run(aio_search_module.search(FakeAsyncClient(), request))
    assert isinstance(async_result.web[0], Document)
    assert async_result.web[0].attributes[0].values == ["/x", "/y"]
