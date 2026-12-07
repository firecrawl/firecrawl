"""Structured HTML-to-JSON extraction with Firecrawl and Inference.net Schematron."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

import requests
from dotenv import load_dotenv
from openai import OpenAI

DEFAULT_FIRECRAWL_API_URL = "https://api.firecrawl.dev/v1"
DEFAULT_INFERENCE_BASE_URL = "https://api.inference.net/v1"
DEFAULT_MODEL = "inference-net/schematron-v2-turbo"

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
    endpoint = f"{api_url.rstrip('/')}/scrape"
    response = requests.post(
        endpoint,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json={"url": url, "formats": ["html"]},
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
) -> dict[str, Any]:
    """Extract schema-constrained JSON from raw HTML using Inference.net."""
    client = OpenAI(api_key=api_key, base_url=base_url)
    completion = client.chat.completions.create(
        model=model,
        temperature=0,
        response_format=build_response_format(schema),
        messages=[
            {
                "role": "system",
                "content": "Extract the requested fields from the provided HTML strictly matching the JSON schema.",
            },
            {"role": "user", "content": html},
        ],
    )
    content = completion.choices[0].message.content
    if not content:
        raise RuntimeError("Inference.net returned an empty completion")
    return json.loads(content)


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
    args = parser.parse_args(argv)

    firecrawl_key = os.getenv("FIRECRAWL_API_KEY", "").strip()
    inference_key = os.getenv("INFERENCE_API_KEY", "").strip()
    if not firecrawl_key:
        print("Error: FIRECRAWL_API_KEY is required", file=sys.stderr)
        return 1
    if not inference_key:
        print("Error: INFERENCE_API_KEY is required", file=sys.stderr)
        return 1

    schema = load_schema(args.schema)
    html = scrape_html_with_firecrawl(
        url=args.url,
        api_key=firecrawl_key,
        api_url=os.getenv("FIRECRAWL_API_URL", DEFAULT_FIRECRAWL_API_URL),
    )
    extracted = extract_json_with_schematron(
        html=html,
        schema=schema,
        api_key=inference_key,
        base_url=os.getenv("INFERENCE_BASE_URL", DEFAULT_INFERENCE_BASE_URL),
        model=args.model,
    )
    print(json.dumps(extracted, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
