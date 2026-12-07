"""Offline unit tests for the Firecrawl + Inference.net Schematron extractor."""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

import extractor


def test_build_response_format_wraps_schema():
    payload = extractor.build_response_format(extractor.DEFAULT_SCHEMA, schema_name="docs_page")
    assert payload["type"] == "json_schema"
    assert payload["json_schema"]["name"] == "docs_page"
    assert payload["json_schema"]["strict"] is True
    assert payload["json_schema"]["schema"] == extractor.DEFAULT_SCHEMA


def test_scrape_html_with_firecrawl_returns_html():
    mock_resp = MagicMock()
    mock_resp.json.return_value = {"success": True, "data": {"html": "<html><body><h1>Hi</h1></body></html>"}}
    with patch.object(extractor.requests, "post", return_value=mock_resp) as mock_post:
        html = extractor.scrape_html_with_firecrawl(
            url="https://example.com",
            api_key="fc-test",
            api_url="https://api.firecrawl.dev/v1/",
        )
    assert html == "<html><body><h1>Hi</h1></body></html>"
    mock_post.assert_called_once()
    call_args, call_kwargs = mock_post.call_args
    assert call_args[0] == "https://api.firecrawl.dev/v1/scrape"
    assert call_kwargs["json"] == {"url": "https://example.com", "formats": ["html"]}


def test_scrape_html_with_firecrawl_raises_on_missing_html():
    mock_resp = MagicMock()
    mock_resp.json.return_value = {"success": True, "data": {}}
    with patch.object(extractor.requests, "post", return_value=mock_resp):
        with pytest.raises(RuntimeError, match="non-empty HTML"):
            extractor.scrape_html_with_firecrawl(url="https://example.com", api_key="fc-test")


def test_extract_json_with_schematron_uses_inference_net_base_url():
    expected = {"title": "Docs", "summary": "Intro", "key_links": []}
    fake_completion = SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(expected)))]
    )
    fake_client = MagicMock()
    fake_client.chat.completions.create.return_value = fake_completion

    with patch.object(extractor, "OpenAI", return_value=fake_client) as mock_openai:
        result = extractor.extract_json_with_schematron(
            html="<h1>Docs</h1>",
            schema=extractor.DEFAULT_SCHEMA,
            api_key="inf-test",
        )

    assert result == expected
    mock_openai.assert_called_once_with(
        api_key="inf-test",
        base_url="https://api.inference.net/v1",
    )
    create_kwargs = fake_client.chat.completions.create.call_args.kwargs
    assert create_kwargs["model"] == "inference-net/schematron-v2-turbo"
    assert create_kwargs["response_format"]["json_schema"]["strict"] is True
