"""Structured HTML-to-JSON extraction with Firecrawl and Inference.net Schematron."""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import jsonschema
import requests
from dotenv import load_dotenv
from openai import OpenAI

DEFAULT_FIRECRAWL_API_URL = "https://api.firecrawl.dev/v1"
DEFAULT_INFERENCE_BASE_URL = "https://api.inference.net/v1"
DEFAULT_MODEL = "inference-net/schematron-v2-turbo"
DEFAULT_MAX_HTML_CHARS = 300_000

_SCRIPT_TAG_RE = re.compile(
    r"<script(?P<attrs>\b[^>]*)>.*?</script\s*>",
    re.IGNORECASE | re.DOTALL,
)
_JSON_LD_TYPE_RE = re.compile(
    r"""\btype\s*=\s*(?:["']application/ld\+json["']|application/ld\+json\b)""",
    re.IGNORECASE,
)
_NOISE_TAG_RE = re.compile(
    r"<(style|noscript)\b[^>]*>.*?</\1\s*>|<!--.*?-->",
    re.IGNORECASE | re.DOTALL,
)
_WHITESPACE_RE = re.compile(r"\n{3,}")

DEFAULT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "summary": {"type": "string"},
        "key_links": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "label": {"type": "string"},
                    "href": {"type": "string"},
                },
                "required": ["label", "href"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["title", "summary", "key_links"],
    "additionalProperties": False,
}


def validate_http_url(
    url: str, label: str, *, allow_query_or_fragment: bool = True
) -> str:
    """Validate that an endpoint or target URL includes an http(s) scheme and host."""
    cleaned = url.strip()
    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError(
            f"{label} must be an absolute http(s) URL with a host, got: {url!r}"
        )
    if not allow_query_or_fragment and (parsed.params or parsed.query or parsed.fragment):
        raise ValueError(
            f"{label} must not include query parameters or fragments, got: {url!r}"
        )
    return cleaned


def _strip_executable_script(match: re.Match[str]) -> str:
    attrs = match.group("attrs") or ""
    if _JSON_LD_TYPE_RE.search(attrs):
        return match.group(0)
    return ""


def prepare_html_for_extraction(
    html: str, max_chars: int = DEFAULT_MAX_HTML_CHARS
) -> str:
    """Strip non-content tags/comments (preserving JSON-LD) and cap HTML length."""
    if max_chars <= 0:
        raise ValueError("max_chars must be a positive integer")
    cleaned = _SCRIPT_TAG_RE.sub(_strip_executable_script, html)
    cleaned = _NOISE_TAG_RE.sub("", cleaned)
    cleaned = _WHITESPACE_RE.sub("\n\n", cleaned).strip()
    if not cleaned:
        raise RuntimeError("HTML content is empty after removing non-content tags")
    if len(cleaned) > max_chars:
        return cleaned[:max_chars]
    return cleaned


def build_response_format(
    schema: dict[str, Any], schema_name: str = "page_extraction"
) -> dict[str, Any]:
    """Build an OpenAI-compatible strict json_schema response_format payload."""
    return {
        "type": "json_schema",
        "json_schema": {
            "name": schema_name,
            "strict": True,
            "schema": schema,
        },
    }


def scrape_html_with_firecrawl(
    url: str,
    api_key: str,
    api_url: str = DEFAULT_FIRECRAWL_API_URL,
    timeout: int = 60,
) -> str:
    """Fetch rendered HTML for a URL via Firecrawl /v1/scrape."""
    target_url = validate_http_url(url, "url")
    base_api_url = validate_http_url(
        api_url, "FIRECRAWL_API_URL", allow_query_or_fragment=False
    )
    endpoint = f"{base_api_url.rstrip('/')}/scrape"
    response = requests.post(
        endpoint,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json={"url": target_url, "formats": ["html"]},
        timeout=timeout,
    )
    response.raise_for_status()
    payload = response.json()
    if not payload.get("success"):
        raise RuntimeError(f"Firecrawl scrape failed: {payload.get('error', 'unknown error')}")
    html = (payload.get("data") or {}).get("html")
    if not isinstance(html, str) or not html.strip():
        raise RuntimeError("Firecrawl response did not include non-empty HTML content")
    return html


def extract_json_with_schematron(
    html: str,
    schema: dict[str, Any],
    api_key: str,
    base_url: str = DEFAULT_INFERENCE_BASE_URL,
    model: str = DEFAULT_MODEL,
    max_html_chars: int = DEFAULT_MAX_HTML_CHARS,
) -> dict[str, Any]:
    """Extract and validate schema-constrained JSON from raw HTML using Inference.net."""
    validated_base_url = validate_http_url(
        base_url, "INFERENCE_BASE_URL", allow_query_or_fragment=False
    )
    prepared_html = prepare_html_for_extraction(html, max_chars=max_html_chars)
    client = OpenAI(api_key=api_key, base_url=validated_base_url)
    completion = client.chat.completions.create(
        model=model,
        temperature=0,
        response_format=build_response_format(schema),
        messages=[
            {
                "role": "system",
                "content": "Extract the requested fields from the provided HTML strictly matching the JSON schema.",
            },
            {"role": "user", "content": prepared_html},
        ],
    )
    if not completion.choices:
        raise RuntimeError("Inference.net returned no completion choices")
    choice = completion.choices[0]
    message = choice.message
    refusal = getattr(message, "refusal", None)
    if refusal:
        raise RuntimeError(f"Inference.net refused extraction: {refusal}")
    finish_reason = getattr(choice, "finish_reason", None)
    if finish_reason == "length":
        raise RuntimeError(
            "Inference.net completion was truncated by the output length limit"
        )
    content = message.content
    if not content:
        raise RuntimeError("Inference.net returned an empty completion")
    try:
        parsed = json.loads(content)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"Inference.net returned invalid JSON: {exc}") from exc
    try:
        jsonschema.validate(instance=parsed, schema=schema)
    except jsonschema.ValidationError as exc:
        raise RuntimeError(
            f"Extracted JSON does not conform to schema: {exc.message}"
        ) from exc
    return parsed


def load_schema(schema_path: str | None) -> dict[str, Any]:
    """Load a custom JSON schema file or fall back to DEFAULT_SCHEMA."""
    if not schema_path:
        return DEFAULT_SCHEMA
    data = json.loads(Path(schema_path).read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Schema file must contain a JSON object")
    return data


def main(argv: list[str] | None = None) -> int:
    load_dotenv()
    parser = argparse.ArgumentParser(
        description="Scrape a URL with Firecrawl and extract strict JSON with Inference.net Schematron."
    )
    parser.add_argument("url", help="Target webpage URL to scrape")
    parser.add_argument(
        "--model",
        default=os.getenv("INFERENCE_MODEL", DEFAULT_MODEL),
        help="Inference.net model ID (default: inference-net/schematron-v2-turbo)",
    )
    parser.add_argument(
        "--schema",
        default=None,
        help="Optional path to a JSON schema file",
    )
    parser.add_argument(
        "--max-html-chars",
        type=int,
        default=DEFAULT_MAX_HTML_CHARS,
        help=f"Maximum cleaned HTML characters sent to the model (default: {DEFAULT_MAX_HTML_CHARS})",
    )
    args = parser.parse_args(argv)

    firecrawl_key = os.getenv("FIRECRAWL_API_KEY", "").strip()
    inference_key = os.getenv("INFERENCE_API_KEY", "").strip()
    if not firecrawl_key:
        print("Error: FIRECRAWL_API_KEY is required", file=sys.stderr)
        return 1
    if not inference_key:
        print("Error: INFERENCE_API_KEY is required", file=sys.stderr)
        return 1

    if args.max_html_chars <= 0:
        print("Error: --max-html-chars must be a positive integer", file=sys.stderr)
        return 1

    try:
        target_url = validate_http_url(args.url, "url")
        firecrawl_api_url = validate_http_url(
            os.getenv("FIRECRAWL_API_URL", DEFAULT_FIRECRAWL_API_URL),
            "FIRECRAWL_API_URL",
            allow_query_or_fragment=False,
        )
        inference_base_url = validate_http_url(
            os.getenv("INFERENCE_BASE_URL", DEFAULT_INFERENCE_BASE_URL),
            "INFERENCE_BASE_URL",
            allow_query_or_fragment=False,
        )
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    schema = load_schema(args.schema)
    html = scrape_html_with_firecrawl(
        url=target_url,
        api_key=firecrawl_key,
        api_url=firecrawl_api_url,
    )
    extracted = extract_json_with_schematron(
        html=html,
        schema=schema,
        api_key=inference_key,
        base_url=inference_base_url,
        model=args.model,
        max_html_chars=args.max_html_chars,
    )
    print(json.dumps(extracted, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
