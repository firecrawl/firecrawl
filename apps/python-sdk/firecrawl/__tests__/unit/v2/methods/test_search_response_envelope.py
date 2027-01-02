"""Top-level search envelope metadata (request ID and credit usage)."""

from unittest.mock import AsyncMock, Mock

import pytest

from firecrawl.v2.methods.aio.search import search as search_async
from firecrawl.v2.methods.search import search
from firecrawl.v2.types import SearchRequest


def _response(payload):
    response = Mock()
    response.status_code = 200
    response.json.return_value = payload
    return response


class TestSearchResponseEnvelope:
    def test_sync_preserves_id_and_credits_used(self):
        client = Mock()
        client.post.return_value = _response(
            {
                "success": True,
                "id": "search-123",
                "creditsUsed": 7,
                "warning": "partial coverage",
                "data": {"web": []},
            }
        )

        result = search(client, SearchRequest(query="test"))

        assert result.id == "search-123"
        assert result.credits_used == 7
        assert result.warning == "partial coverage"

    def test_sync_preserves_zero_credits_used(self):
        client = Mock()
        client.post.return_value = _response(
            {"success": True, "id": "search-zero", "creditsUsed": 0, "data": {"web": []}}
        )

        result = search(client, SearchRequest(query="test"))

        assert result.id == "search-zero"
        assert result.credits_used == 0

    def test_sync_omitted_envelope_fields_default_to_none(self):
        client = Mock()
        client.post.return_value = _response({"success": True, "data": {"web": []}})

        result = search(client, SearchRequest(query="test"))

        assert result.id is None
        assert result.credits_used is None

    @pytest.mark.asyncio
    async def test_async_preserves_id_and_credits_used(self):
        client = Mock()
        client.post = AsyncMock(
            return_value=_response(
                {
                    "success": True,
                    "id": "search-async",
                    "creditsUsed": 2.5,
                    "data": {"web": []},
                }
            )
        )

        result = await search_async(client, SearchRequest(query="test"))

        assert result.id == "search-async"
        assert result.credits_used == 2.5
