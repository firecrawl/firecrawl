"""Persistent web research helper pairing Firecrawl with Claude-Mem.

Recalls prior notes from a local Claude-Mem worker before scraping a URL with
Firecrawl, then stores the distilled Markdown excerpt with source attribution
for future sessions.
"""

from __future__ import annotations

import argparse
import ipaddress
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

DEFAULT_CLAUDE_MEM_URL = "http://127.0.0.1:37777"
DEFAULT_PROJECT = "firecrawl-research"


def validate_claude_mem_url(base_url: str) -> str:
    """Ensure the Claude-Mem URL uses HTTPS or loopback HTTP."""
    normalized = base_url.strip().rstrip("/")
    parsed = urllib.parse.urlparse(normalized)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError(f"Invalid CLAUDE_MEM_URL: {base_url!r}")

    if parsed.scheme == "http":
        host = parsed.hostname.lower()
        is_loopback = host == "localhost"
        if not is_loopback:
            try:
                is_loopback = ipaddress.ip_address(host).is_loopback
            except ValueError:
                is_loopback = False
        if not is_loopback:
            raise ValueError(
                "Refusing plaintext HTTP for non-loopback CLAUDE_MEM_URL; "
                "use https:// or a loopback address (127.0.0.1 / localhost / ::1)."
            )
    return normalized


def extract_markdown(doc: Any) -> str:
    """Extract Markdown text from Firecrawl SDK objects or dict responses."""
    if doc is None:
        return ""
    markdown = getattr(doc, "markdown", None)
    if isinstance(markdown, str):
        return markdown
    if isinstance(doc, dict):
        if isinstance(doc.get("markdown"), str):
            return doc["markdown"]
        data = doc.get("data")
        if isinstance(data, dict) and isinstance(data.get("markdown"), str):
            return data["markdown"]
    return ""


def recall_memory(
    query: str,
    project: str = DEFAULT_PROJECT,
    base_url: str = DEFAULT_CLAUDE_MEM_URL,
    limit: int = 5,
    timeout: float = 5.0,
) -> str:
    """Query Claude-Mem for prior observations matching `query`."""
    safe_url = validate_claude_mem_url(base_url)
    params = urllib.parse.urlencode(
        {"query": query, "project": project, "limit": limit}
    )
    url = f"{safe_url}/api/search?{params}"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            return resp.read().decode("utf-8", errors="replace")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        print(f"Warning: Claude-Mem recall unavailable ({exc})", file=sys.stderr)
        return ""


def save_memory(
    title: str,
    text: str,
    source_url: str,
    project: str = DEFAULT_PROJECT,
    base_url: str = DEFAULT_CLAUDE_MEM_URL,
    timeout: float = 5.0,
) -> bool:
    """Persist a distilled research note with its source URL into Claude-Mem."""
    safe_url = validate_claude_mem_url(base_url)
    payload = json.dumps(
        {
            "project": project,
            "title": title,
            "text": f"{text}\n\nSource: {source_url}",
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        f"{safe_url}/api/memory/save",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return 200 <= getattr(resp, "status", 200) < 300
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        print(f"Warning: Claude-Mem save unavailable ({exc})", file=sys.stderr)
        return False


def research_url(
    url: str,
    topic: str,
    firecrawl_client: Any,
    project: str = DEFAULT_PROJECT,
    base_url: str = DEFAULT_CLAUDE_MEM_URL,
    max_chars: int = 2000,
    limit: int = 5,
) -> dict[str, Any]:
    """Recall prior notes, scrape `url` with Firecrawl, and save findings."""
    prior_memory = recall_memory(
        query=topic, project=project, base_url=base_url, limit=limit
    )
    doc = firecrawl_client.scrape(url, formats=["markdown"])
    excerpt = extract_markdown(doc).strip()[:max_chars]

    saved = False
    if excerpt:
        saved = save_memory(
            title=f"Firecrawl research: {topic}",
            text=excerpt,
            source_url=url,
            project=project,
            base_url=base_url,
        )

    updated_memory = recall_memory(
        query=topic, project=project, base_url=base_url, limit=limit
    )
    return {
        "prior_memory": prior_memory,
        "excerpt": excerpt,
        "saved": saved,
        "updated_memory": updated_memory,
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Pair Firecrawl web scraping with Claude-Mem persistent memory."
    )
    parser.add_argument("--url", help="URL to scrape with Firecrawl")
    parser.add_argument("--topic", help="Research topic label for recall and saving")
    parser.add_argument(
        "--recall",
        help="Recall existing notes for this query without scraping the web",
    )
    parser.add_argument(
        "--project",
        default=os.environ.get("CLAUDE_MEM_PROJECT", DEFAULT_PROJECT),
        help="Claude-Mem project namespace",
    )
    parser.add_argument(
        "--claude-mem-url",
        default=os.environ.get("CLAUDE_MEM_URL", DEFAULT_CLAUDE_MEM_URL),
        help="Claude-Mem worker base URL (https:// or loopback http://)",
    )
    parser.add_argument(
        "--limit", type=int, default=5, help="Maximum memory search results"
    )
    parser.add_argument(
        "--max-chars",
        type=int,
        default=2000,
        help="Maximum scraped Markdown characters to persist",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.recall:
        result = recall_memory(
            query=args.recall,
            project=args.project,
            base_url=args.claude_mem_url,
            limit=args.limit,
        )
        print(result)
        return 0

    if not args.url or not args.topic:
        parser.error("Provide either --recall <query> or both --url and --topic.")

    api_key = os.environ.get("FIRECRAWL_API_KEY")
    if not api_key:
        print("Error: FIRECRAWL_API_KEY is not set.", file=sys.stderr)
        return 1

    from firecrawl import Firecrawl

    client = Firecrawl(api_key=api_key)
    outcome = research_url(
        url=args.url,
        topic=args.topic,
        firecrawl_client=client,
        project=args.project,
        base_url=args.claude_mem_url,
        max_chars=args.max_chars,
        limit=args.limit,
    )
    print(json.dumps(outcome, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
