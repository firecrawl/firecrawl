"""Offline unit tests for the Firecrawl + Inference.net Schematron extractor."""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

import extractor


def _make_completion(
    content: str | None,
    *,
    finish_reason: str = "stop",
    refusal: str | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        choices=[
            SimpleNamespace(
                finish_reason=finish_reason,
                message=SimpleNamespace(content=content, refusal=refusal),
            )
        ]
    )


def test_build_response_format_wraps_schema():
    payload = extractor.build_response_format(extractor.DEFAULT_SCHEMA, schema_name="docs_page")
    assert payload["type"] == "json_schema"
    assert payload["json_schema"]["name"] == "docs_page"
    assert payload["json_schema"]["strict"] is True
    assert payload["json_schema"]["schema"] == extractor.DEFAULT_SCHEMA


@pytest.mark.parametrize(
    "bad_url",
    ["api.firecrawl.dev/v1", "ftp://api.firecrawl.dev/v1", "https://", ""],
)
def test_validate_http_url_rejects_invalid_urls(bad_url: str):
    with pytest.raises(ValueError, match="absolute http\\(s\\) URL"):
        extractor.validate_http_url(bad_url, "FIRECRAWL_API_URL")


def test_prepare_html_strips_noise_preserves_json_ld_and_caps_length():
    raw = (
        '<!-- comment --><script>alert(1)</script>'
        '<script type="application/ld+json">{"@type":"Article"}</script>'
        '<style>body{}</style><h1>Title</h1><p>' + ("a" * 50) + "</p>"
    )
    cleaned = extractor.prepare_html_for_extraction(raw, max_chars=90)
    assert "alert(1)" not in cleaned
    assert "<style>" not in cleaned
    assert "comment" not in cleaned
    assert 'type="application/ld+json"' in cleaned
    assert len(cleaned) == 90


def test_prepare_html_strips_closing_tags_with_trailing_whitespace():
    raw = (
        '<script>evil()</script >'
        '<style>body{color:red}</style \n>'
        '<noscript>enable js</noscript\t>'
        '<script type="application/ld+json">{"@type":"Product"}</script >'
        "<main>Keep</main>"
    )
    cleaned = extractor.prepare_html_for_extraction(raw)
    assert "evil()" not in cleaned
    assert "color:red" not in cleaned
    assert "enable js" not in cleaned
    assert 'type="application/ld+json"' in cleaned
    assert "<main>Keep</main>" in cleaned


def test_validate_http_url_rejects_query_and_fragment_for_api_bases():
    with pytest.raises(ValueError, match="query parameters or fragments"):
        extractor.validate_http_url(
            "https://api.firecrawl.dev/v1?tenant=x",
            "FIRECRAWL_API_URL",
            allow_query_or_fragment=False,
        )
    with pytest.raises(ValueError, match="query parameters or fragments"):
        extractor.validate_http_url(
            "https://api.inference.net/v1#frag",
            "INFERENCE_BASE_URL",
            allow_query_or_fragment=False,
        )


def test_main_rejects_non_positive_max_html_chars(monkeypatch, capsys):
    monkeypatch.setattr(extractor, "load_dotenv", lambda: None)
    monkeypatch.setenv("FIRECRAWL_API_KEY", "fc-test")
    monkeypatch.setenv("INFERENCE_API_KEY", "inf-test")

    assert extractor.main(["https://example.com", "--max-html-chars", "0"]) == 1
    assert "--max-html-chars must be a positive integer" in capsys.readouterr().err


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
    fake_client = MagicMock()
    fake_client.chat.completions.create.return_value = _make_completion(json.dumps(expected))

    with patch.object(extractor, "OpenAI", return_value=fake_client) as mock_openai:
        result = extractor.extract_json_with_schematron(
            html="<script>x</script><h1>Docs</h1>",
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
    assert create_kwargs["messages"][1]["content"] == "<h1>Docs</h1>"


def test_extract_json_with_schematron_raises_on_refusal():
    fake_client = MagicMock()
    fake_client.chat.completions.create.return_value = _make_completion(
        None, refusal="blocked by policy"
    )
    with patch.object(extractor, "OpenAI", return_value=fake_client):
        with pytest.raises(RuntimeError, match="refused extraction: blocked by policy"):
            extractor.extract_json_with_schematron(
                html="<h1>Docs</h1>",
                schema=extractor.DEFAULT_SCHEMA,
                api_key="inf-test",
            )


def test_extract_json_with_schematron_raises_on_length_truncation():
    fake_client = MagicMock()
    fake_client.chat.completions.create.return_value = _make_completion(
        '{"title": "Trunc', finish_reason="length"
    )
    with patch.object(extractor, "OpenAI", return_value=fake_client):
        with pytest.raises(RuntimeError, match="truncated by the output length limit"):
            extractor.extract_json_with_schematron(
                html="<h1>Docs</h1>",
                schema=extractor.DEFAULT_SCHEMA,
                api_key="inf-test",
            )


def test_extract_json_with_schematron_validates_schema_conformance():
    fake_client = MagicMock()
    fake_client.chat.completions.create.return_value = _make_completion(
        json.dumps({"title": "Docs"})
    )
    with patch.object(extractor, "OpenAI", return_value=fake_client):
        with pytest.raises(RuntimeError, match="does not conform to schema"):
            extractor.extract_json_with_schematron(
                html="<h1>Docs</h1>",
                schema=extractor.DEFAULT_SCHEMA,
                api_key="inf-test",
            )


def test_main_requires_api_keys(monkeypatch, capsys):
    monkeypatch.setattr(extractor, "load_dotenv", lambda: None)
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)
    monkeypatch.delenv("INFERENCE_API_KEY", raising=False)

    assert extractor.main(["https://example.com"]) == 1
    assert "FIRECRAWL_API_KEY is required" in capsys.readouterr().err

    monkeypatch.setenv("FIRECRAWL_API_KEY", "fc-test")
    assert extractor.main(["https://example.com"]) == 1
    assert "INFERENCE_API_KEY is required" in capsys.readouterr().err


def test_main_rejects_invalid_api_url_override(monkeypatch, capsys):
    monkeypatch.setattr(extractor, "load_dotenv", lambda: None)
    monkeypatch.setenv("FIRECRAWL_API_KEY", "fc-test")
    monkeypatch.setenv("INFERENCE_API_KEY", "inf-test")
    monkeypatch.setenv("FIRECRAWL_API_URL", "api.firecrawl.dev/v1")

    assert extractor.main(["https://example.com"]) == 1
    assert "FIRECRAWL_API_URL must be an absolute http(s) URL" in capsys.readouterr().err
