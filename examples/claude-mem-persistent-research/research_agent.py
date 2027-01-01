"""Persistent web research helper pairing Firecrawl with Claude-Mem.

Recalls prior notes from a local Claude-Mem worker before scraping a URL with
Firecrawl, then stores the distilled Markdown excerpt with source attribution
for future sessions.
"""

from __future__ import annotations

import argparse
import hashlib
import ipaddress
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Mapping
from pathlib import Path
from typing import Any

DEFAULT_PROJECT = "firecrawl-research"


def load_dotenv_file(dotenv_path: Path | None = None) -> None:
    """Populate unset environment variables from a local `.env` file."""
    path = dotenv_path or Path(__file__).with_name(".env")
    if not path.is_file():
        return
    try:
        content = path.read_text(encoding="utf-8")
    except OSError:
        return

    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export ") :].lstrip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if not key:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        os.environ.setdefault(key, value)


def _claude_mem_data_dir(environ: Mapping[str, str]) -> str:
    raw = (environ.get("CLAUDE_MEM_DATA_DIR") or "").strip()
    if raw:
        return os.path.expanduser(raw)
    return os.path.join(os.path.expanduser("~"), ".claude-mem")


def _load_claude_mem_settings(data_dir: str) -> dict[str, Any]:
    path = os.path.join(data_dir, "settings.json")
    try:
        with open(path, encoding="utf-8-sig") as handle:
            doc = json.load(handle)
    except (OSError, ValueError):
        return {}
    if not isinstance(doc, dict):
        return {}
    nested = doc.get("env")
    if isinstance(nested, dict) and any(
        isinstance(k, str) and k.startswith("CLAUDE_MEM_") for k in nested
    ):
        return nested
    return doc


def _default_worker_port(data_dir: str) -> str:
    getuid = getattr(os, "getuid", None)
    if callable(getuid):
        return str(37700 + getuid() % 100)
    abs_dir = os.path.abspath(os.path.expanduser(data_dir))
    offset = int.from_bytes(hashlib.sha256(abs_dir.encode("utf-8")).digest()[:4], "big") % 100
    return str(37700 + offset)


def resolve_default_claude_mem_url(environ: Mapping[str, str] | None = None) -> str:
    """Resolve the active Claude-Mem worker URL from env or `~/.claude-mem/settings.json`."""
    env = os.environ if environ is None else environ
    explicit = (
        (env.get("CLAUDE_MEM_WORKER_URL") or "").strip()
        or (env.get("CLAUDE_MEM_URL") or "").strip()
    )
    if explicit:
        return explicit.rstrip("/")

    data_dir = _claude_mem_data_dir(env)
    settings = _load_claude_mem_settings(data_dir)

    raw_worker_url = settings.get("CLAUDE_MEM_WORKER_URL")
    if isinstance(raw_worker_url, str) and raw_worker_url.strip():
        return raw_worker_url.strip().rstrip("/")

    port = (env.get("CLAUDE_MEM_WORKER_PORT") or "").strip()
    if not port:
        raw_port = settings.get("CLAUDE_MEM_WORKER_PORT")
        if isinstance(raw_port, str) and raw_port.strip():
            port = raw_port.strip()
        elif isinstance(raw_port, int) and not isinstance(raw_port, bool):
            port = str(raw_port)
    if not port:
        port = _default_worker_port(data_dir)

    host = (env.get("CLAUDE_MEM_WORKER_HOST") or "").strip()
    if not host:
        raw_host = settings.get("CLAUDE_MEM_WORKER_HOST")
        if isinstance(raw_host, str) and raw_host.strip():
            host = raw_host.strip()
    if not host:
        host = "127.0.0.1"
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    return f"http://{host}:{port}"


def validate_claude_mem_url(base_url: str) -> str:
    """Ensure the Claude-Mem URL uses HTTPS or loopback HTTP."""
    normalized = base_url.strip().rstrip("/")
    parsed = urllib.parse.urlparse(normalized)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError(f"Invalid CLAUDE_MEM_WORKER_URL: {base_url!r}")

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
                "Refusing plaintext HTTP for non-loopback CLAUDE_MEM_WORKER_URL; "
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
    base_url: str | None = None,
    limit: int = 5,
    timeout: float = 5.0,
) -> str:
    """Query Claude-Mem for prior observations matching `query`."""
    safe_url = validate_claude_mem_url(
        base_url if base_url is not None else resolve_default_claude_mem_url()
    )
    params = urllib.parse.urlencode(
        {"query": query, "project": project, "limit": limit}
    )
    url = f"{safe_url}/api/search?{params}"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            return resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        print(f"Warning: Claude-Mem recall returned HTTP {exc.code}", file=sys.stderr)
        exc.close()
        return ""
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        print(f"Warning: Claude-Mem recall unavailable ({exc})", file=sys.stderr)
        return ""


def save_memory(
    title: str,
    text: str,
    source_url: str,
    project: str = DEFAULT_PROJECT,
    base_url: str | None = None,
    timeout: float = 5.0,
) -> bool:
    """Persist a distilled research note with its source URL into Claude-Mem."""
    safe_url = validate_claude_mem_url(
        base_url if base_url is not None else resolve_default_claude_mem_url()
    )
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
            status = getattr(resp, "status", 200)
            if not (200 <= status < 300):
                print(
                    f"Warning: Claude-Mem save returned HTTP {status}",
                    file=sys.stderr,
                )
                return False
            raw = resp.read().decode("utf-8", errors="replace")
            try:
                data = json.loads(raw)
            except ValueError:
                print(
                    "Warning: Claude-Mem save returned invalid JSON",
                    file=sys.stderr,
                )
                return False
            if isinstance(data, dict) and data.get("success") is True:
                return True
            reason = data.get("reason") if isinstance(data, dict) else None
            detail = f" ({reason})" if reason else ""
            print(
                f"Warning: Claude-Mem save was not confirmed{detail}",
                file=sys.stderr,
            )
            return False
    except urllib.error.HTTPError as exc:
        print(f"Warning: Claude-Mem save returned HTTP {exc.code}", file=sys.stderr)
        exc.close()
        return False
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        print(f"Warning: Claude-Mem save unavailable ({exc})", file=sys.stderr)
        return False


def research_url(
    url: str,
    topic: str,
    firecrawl_client: Any,
    project: str = DEFAULT_PROJECT,
    base_url: str | None = None,
    max_chars: int = 2000,
    limit: int = 5,
) -> dict[str, Any]:
    """Recall prior notes, scrape `url` with Firecrawl, and save findings."""
    target_url = base_url if base_url is not None else resolve_default_claude_mem_url()
    prior_memory = recall_memory(
        query=topic, project=project, base_url=target_url, limit=limit
    )
    doc = firecrawl_client.scrape(url, formats=["markdown"])
    excerpt = extract_markdown(doc).strip()[: max(0, max_chars)]

    saved = False
    if excerpt:
        saved = save_memory(
            title=f"Firecrawl research: {topic}",
            text=excerpt,
            source_url=url,
            project=project,
            base_url=target_url,
        )

    updated_memory = recall_memory(
        query=topic, project=project, base_url=target_url, limit=limit
    )
    return {
        "prior_memory": prior_memory,
        "excerpt": excerpt,
        "saved": saved,
        "updated_memory": updated_memory,
    }


def _non_negative_int(value: str) -> int:
    parsed = int(value)
    if parsed < 0:
        raise argparse.ArgumentTypeError("--max-chars must be >= 0")
    return parsed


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
        default=resolve_default_claude_mem_url(),
        help="Claude-Mem worker base URL (https:// or loopback http://)",
    )
    parser.add_argument(
        "--limit", type=int, default=5, help="Maximum memory search results"
    )
    parser.add_argument(
        "--max-chars",
        type=_non_negative_int,
        default=2000,
        help="Maximum scraped Markdown characters to persist (>= 0)",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    load_dotenv_file()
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

    api_key = (os.environ.get("FIRECRAWL_API_KEY") or "").strip()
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
