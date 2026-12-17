"""2xx scrape bodies that are BOM-prefixed, invalid, or not a JSON object."""

import asyncio
import json
from unittest.mock import MagicMock

import httpx
import pytest
import requests

from firecrawl.v2.methods import scrape as scrape_module
from firecrawl.v2.methods.aio import scrape as aio_scrape
from firecrawl.v2.utils.error_handler import FirecrawlError

URL = "https://example.com"
DOC = {"success": True, "data": {"markdown": "hello"}}
DOC_BYTES = json.dumps(DOC).encode("utf-8")


class _Response:
    """Body shaped like requests/httpx with charset=utf-8.

    ``json()`` does not strip a UTF-8 BOM, matching those clients.
    """

    def __init__(self, content: bytes, status_code: int = 200):
        self.content = content
        self.status_code = status_code
        self.ok = 200 <= status_code < 300
        self.headers = {"Content-Type": "application/json; charset=utf-8"}

    @property
    def text(self) -> str:
        return self.content.decode("utf-8")

    def json(self):
        return json.loads(self.text)


def _scrape(response, *, async_client: bool):
    client = MagicMock()
    if async_client:
        async def post(path, payload):
            return response

        client.post = post
        return asyncio.run(aio_scrape.scrape(client, URL))

    client.post.return_value = response
    return scrape_module.scrape(client, URL)


@pytest.mark.parametrize("async_client", [False, True])
@pytest.mark.parametrize("content_type", [bytes, bytearray])
def test_scrape_accepts_utf8_bom_json(async_client, content_type):
    raw = content_type(b"\xef\xbb\xbf" + DOC_BYTES)
    response = _Response(raw)
    with pytest.raises(json.JSONDecodeError, match="Unexpected UTF-8 BOM"):
        response.json()

    doc = _scrape(response, async_client=async_client)
    assert doc.markdown == "hello"


@pytest.mark.parametrize("async_client", [False, True])
def test_scrape_accepts_bom_when_only_text_carries_it(async_client):
    """``json()`` fails and ``content`` is not raw bytes, but ``text`` has a BOM."""
    text = "\ufeff" + DOC_BYTES.decode("utf-8")
    response = MagicMock()
    response.status_code = 200
    response.ok = True
    response.headers = {}
    response.text = text
    response.json.side_effect = json.JSONDecodeError("Unexpected UTF-8 BOM", text, 0)

    doc = _scrape(response, async_client=async_client)
    assert doc.markdown == "hello"


@pytest.mark.parametrize("async_client", [False, True])
@pytest.mark.parametrize(
    "raw",
    [
        b"<html><body>Access denied</body></html>",
        b'{"success": true, "data":',
    ],
)
def test_scrape_invalid_json_raises_firecrawl_error(async_client, raw):
    with pytest.raises(FirecrawlError) as exc_info:
        _scrape(_Response(raw), async_client=async_client)

    assert exc_info.value.status_code == 200
    assert str(exc_info.value).startswith("Failed to scrape: invalid JSON response")


@pytest.mark.parametrize("async_client", [False, True])
@pytest.mark.parametrize("raw", [b"[1, 2]", b"null"])
def test_scrape_non_object_json_raises_firecrawl_error(async_client, raw):
    with pytest.raises(FirecrawlError) as exc_info:
        _scrape(_Response(raw), async_client=async_client)

    assert exc_info.value.status_code == 200
    message = str(exc_info.value)
    assert message.startswith("Failed to scrape: expected JSON object")
    if raw == b"null":
        assert "null" in message
    else:
        assert "list" in message


def _library_bom_response(kind: str):
    """Real client responses whose ``json()`` keeps a UTF-8 BOM in the text."""
    raw = b"\xef\xbb\xbf" + DOC_BYTES
    if kind == "requests":
        response = requests.Response()
        response.status_code = 200
        response._content = raw
        response.url = "https://api.firecrawl.dev/v2/scrape"
        # The transport sets this from ``Content-Type: charset=utf-8``.
        response.encoding = "utf-8"
        return response
    return httpx.Response(
        200,
        content=raw,
        headers={"content-type": "application/json; charset=utf-8"},
    )


@pytest.mark.parametrize(
    "async_client, kind",
    [
        (False, "requests"),
        (True, "requests"),
        # Sync scrape reads ``response.ok``, which httpx responses do not have.
        (True, "httpx"),
    ],
)
def test_scrape_accepts_library_utf8_bom_json(async_client, kind):
    response = _library_bom_response(kind)
    if kind == "requests":
        with pytest.raises(requests.exceptions.JSONDecodeError, match="Unexpected UTF-8 BOM"):
            response.json()
    doc = _scrape(response, async_client=async_client)
    assert doc.markdown == "hello"


def test_scrape_magicmock_json_without_content_bytes():
    """Existing unit tests stub only ``json()``; ``content`` stays a mock."""
    response = MagicMock()
    response.status_code = 200
    response.ok = True
    response.headers = {}
    response.json.return_value = DOC

    doc = _scrape(response, async_client=False)
    assert doc.markdown == "hello"
    response.json.assert_called_once()
