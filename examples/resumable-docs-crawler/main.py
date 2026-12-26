"""Resumable documentation-site crawler to Markdown using the Firecrawl Python SDK.

Discovers pages via ``Firecrawl.map()`` and scrapes un-fetched pages via
``Firecrawl.scrape()`` into individual ``.md`` files plus an ``index.json``
manifest. Progress is persisted atomically after every page so interrupted
runs can resume without re-spending credits.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import random
import re
import sys
import time
from typing import Any, Callable, Dict, Iterable, List, Optional
from urllib.parse import urlparse, urlunparse

try:
    from dotenv import load_dotenv
except ImportError:  # pragma: no cover - optional when env var is exported directly
    def load_dotenv() -> bool:
        return False
from firecrawl import (
    Firecrawl,
    FirecrawlError,
    InternalServerError,
    PaymentRequiredError,
    RateLimitError,
    RequestTimeoutError,
    UnauthorizedError,
)

DEFAULT_URL = "https://docs.firecrawl.dev"
DEFAULT_LIMIT = 25
DEFAULT_OUTPUT_DIR = Path("output")
DEFAULT_DELAY_SECONDS = 0.5
DEFAULT_MAX_RETRIES = 3

RETRYABLE_ERRORS = (RateLimitError, RequestTimeoutError, InternalServerError)
FATAL_ERRORS = (UnauthorizedError, PaymentRequiredError)


@dataclass
class CrawlStats:
    """Summary counters for a crawl run."""

    discovered: int = 0
    succeeded: int = 0
    skipped: int = 0
    failed: int = 0
    failures: List[Dict[str, str]] = field(default_factory=list)


def normalize_url(url: str) -> str:
    """Normalize a URL by stripping fragments and trailing slashes (except root)."""
    parsed = urlparse(url.strip())
    path = parsed.path.rstrip("/") or "/"
    return urlunparse((parsed.scheme.lower(), parsed.netloc.lower(), path, "", parsed.query, ""))


def url_to_relative_path(url: str) -> Path:
    """Map a URL to a deterministic, collision-free, safe relative ``.md`` path."""
    norm = normalize_url(url)
    parsed = urlparse(norm)
    raw_path = parsed.path.strip("/")
    if not raw_path:
        slug = "index"
    else:
        segments = []
        for seg in raw_path.split("/"):
            cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "-", seg).strip("-")
            if cleaned in ("", ".", ".."):
                cleaned = "page"
            segments.append(cleaned)
        slug = "/".join(segments)

    # Always include a URL-derived hash suffix so distinct URLs never collide.
    digest = hashlib.sha256(norm.encode("utf-8")).hexdigest()[:8]
    return Path(f"{slug[:110]}-{digest}.md")


def _extract_title_from_markdown(markdown: str, fallback_url: str) -> str:
    """Extract the first Markdown H1 heading if present, otherwise return fallback_url."""
    for line in markdown.splitlines():
        stripped = line.strip()
        if stripped.startswith("# "):
            heading = stripped[2:].strip()
            if heading:
                return heading
    return fallback_url


def _write_text_atomic(target_file: Path, content: str) -> None:
    """Atomically write a UTF-8 file via a temporary file and ``os.replace``."""
    target_file.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target_file.with_suffix(f"{target_file.suffix}.tmp")
    tmp_path.write_text(content, encoding="utf-8")
    os.replace(tmp_path, target_file)


def load_index(index_path: Path) -> Dict[str, Dict[str, str]]:
    """Load ``index.json`` keyed by normalized URL, returning empty dict if absent."""
    if not index_path.exists():
        return {}
    with index_path.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    if isinstance(data, list):
        return {
            normalize_url(entry["url"]): entry
            for entry in data
            if isinstance(entry, dict) and "url" in entry
        }
    if isinstance(data, dict) and isinstance(data.get("pages"), list):
        return {
            normalize_url(entry["url"]): entry
            for entry in data["pages"]
            if isinstance(entry, dict) and "url" in entry
        }
    return {}


def save_index_atomic(index_path: Path, entries_by_url: Dict[str, Dict[str, str]]) -> None:
    """Atomically write ``index.json`` via a temporary file and ``os.replace``."""
    index_path.parent.mkdir(parents=True, exist_ok=True)
    ordered_pages = sorted(entries_by_url.values(), key=lambda item: item.get("url", ""))
    tmp_path = index_path.with_suffix(".json.tmp")
    with tmp_path.open("w", encoding="utf-8") as fh:
        json.dump(ordered_pages, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    os.replace(tmp_path, index_path)


def extract_title(doc: Any, fallback_url: str) -> str:
    """Extract a human-readable title from a Firecrawl ``Document`` or fallback URL."""
    title = getattr(doc, "title", None)
    if not title:
        metadata = getattr(doc, "metadata", None)
        if metadata is not None:
            title = getattr(metadata, "title", None) or (
                metadata.get("title") if isinstance(metadata, dict) else None
            )
    if title and str(title).strip():
        return str(title).strip()
    return fallback_url


def extract_markdown(doc: Any) -> str:
    """Extract Markdown content from a Firecrawl ``Document`` or dict."""
    markdown = getattr(doc, "markdown", None)
    if markdown is None and isinstance(doc, dict):
        markdown = doc.get("markdown")
    return markdown or ""


def extract_mapped_urls(map_result: Any, start_url: str, same_path_prefix: bool) -> List[str]:
    """Extract, deduplicate, and optionally prefix-filter URLs from ``client.map()``."""
    links = getattr(map_result, "links", None)
    if links is None and isinstance(map_result, dict):
        links = map_result.get("links", [])
    links = links or []

    start_parsed = urlparse(normalize_url(start_url))
    start_prefix = start_parsed.path.rstrip("/")

    seen: set[str] = set()
    urls: List[str] = []
    for item in links:
        raw_url = getattr(item, "url", None)
        if raw_url is None:
            raw_url = item.get("url") if isinstance(item, dict) else str(item)
        if not raw_url:
            continue

        norm = normalize_url(raw_url)
        parsed = urlparse(norm)
        if parsed.scheme not in ("http", "https"):
            continue
        if same_path_prefix and start_prefix and not parsed.path.startswith(start_prefix):
            continue
        if norm not in seen:
            seen.add(norm)
            urls.append(norm)

    return urls


def scrape_with_retry(
    client: Any,
    url: str,
    max_retries: int,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> Any:
    """Scrape a single URL to Markdown with exponential backoff on rate limits."""
    if max_retries < 0:
        raise ValueError("max_retries must be >= 0.")
    for attempt in range(max_retries + 1):
        try:
            return client.scrape(url, formats=["markdown"], only_main_content=True)
        except FATAL_ERRORS:
            raise
        except RETRYABLE_ERRORS as exc:
            if attempt >= max_retries:
                raise
            delay = (2 ** attempt) + random.uniform(0.1, 0.9)
            print(
                f"  [retry {attempt + 1}/{max_retries}] {type(exc).__name__} on {url}; "
                f"waiting {delay:.1f}s...",
                file=sys.stderr,
            )
            sleep_fn(delay)


def crawl_docs(
    client: Any,
    start_url: str,
    output_dir: Path,
    *,
    limit: int = DEFAULT_LIMIT,
    delay_seconds: float = DEFAULT_DELAY_SECONDS,
    max_retries: int = DEFAULT_MAX_RETRIES,
    include_subdomains: bool = False,
    same_path_prefix: bool = False,
    force: bool = False,
    dry_run: bool = False,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> CrawlStats:
    """Discover documentation pages and scrape un-fetched ones to Markdown."""
    if max_retries < 0:
        raise ValueError("max_retries must be >= 0.")
    output_dir.mkdir(parents=True, exist_ok=True)
    pages_dir = (output_dir / "pages").resolve()
    index_path = output_dir / "index.json"

    existing_index = load_index(index_path)

    print(f"Mapping up to {limit} URLs from {start_url} ...")
    map_result = client.map(
        start_url,
        limit=limit,
        include_subdomains=include_subdomains,
    )
    urls = extract_mapped_urls(map_result, start_url, same_path_prefix=same_path_prefix)[:limit]

    stats = CrawlStats(discovered=len(urls))
    print(f"Discovered {stats.discovered} URL(s).")

    for idx, url in enumerate(urls, start=1):
        rel_path = Path("pages") / url_to_relative_path(url)
        target_file = (output_dir / rel_path).resolve()
        if not target_file.is_relative_to(pages_dir):
            raise ValueError(f"Refusing to write outside pages directory: {target_file}")

        if not force:
            entry = existing_index.get(url)
            if entry:
                existing_file = (output_dir / entry.get("file", "")).resolve()
                if existing_file.is_relative_to(output_dir.resolve()) and existing_file.is_file():
                    stats.skipped += 1
                    print(f"[{idx}/{stats.discovered}] SKIP (already fetched): {url}")
                    continue

            # Adopt an atomically completed .md file if interrupted before index.json update.
            if target_file.is_file() and target_file.stat().st_size > 0:
                existing_md = target_file.read_text(encoding="utf-8")
                if existing_md.strip():
                    existing_index[url] = {
                        "url": url,
                        "title": _extract_title_from_markdown(existing_md, fallback_url=url),
                        "file": rel_path.as_posix(),
                        "fetched_at": datetime.fromtimestamp(
                            target_file.stat().st_mtime, tz=timezone.utc
                        ).isoformat(),
                    }
                    save_index_atomic(index_path, existing_index)
                    stats.skipped += 1
                    print(f"[{idx}/{stats.discovered}] SKIP (adopted existing file): {url}")
                    continue

        if dry_run:
            print(f"[{idx}/{stats.discovered}] WOULD SCRAPE: {url}")
            continue

        print(f"[{idx}/{stats.discovered}] Scraping: {url}")
        try:
            doc = scrape_with_retry(client, url, max_retries=max_retries, sleep_fn=sleep_fn)
            markdown = extract_markdown(doc)
            if not markdown.strip():
                raise FirecrawlError("Empty markdown returned by Firecrawl.")

            _write_text_atomic(target_file, markdown)

            existing_index[url] = {
                "url": url,
                "title": extract_title(doc, fallback_url=url),
                "file": rel_path.as_posix(),
                "fetched_at": datetime.now(timezone.utc).isoformat(),
            }
            save_index_atomic(index_path, existing_index)
            stats.succeeded += 1
        except FATAL_ERRORS as exc:
            print(f"Fatal API error: {exc}", file=sys.stderr)
            raise
        except Exception as exc:  # noqa: BLE001 - isolate per-page failures
            stats.failed += 1
            stats.failures.append({"url": url, "error": str(exc)})
            print(f"  [error] Failed {url}: {exc}", file=sys.stderr)

        if delay_seconds > 0 and idx < stats.discovered:
            sleep_fn(delay_seconds)

    return stats


def print_summary(stats: CrawlStats, output_dir: Path, elapsed: float, dry_run: bool) -> None:
    """Print a clean final crawl summary."""
    print("\n--- Crawl Summary ---")
    print(f"Mode        : {'dry-run (no credits spent on scrapes)' if dry_run else 'live'}")
    print(f"Discovered  : {stats.discovered}")
    print(f"Succeeded   : {stats.succeeded}")
    print(f"Skipped     : {stats.skipped}")
    print(f"Failed      : {stats.failed}")
    print(f"Elapsed     : {elapsed:.2f}s")
    print(f"Output dir  : {output_dir.resolve()}")
    if stats.failures:
        print("\nFailed URLs:")
        for failure in stats.failures:
            print(f"  - {failure['url']}: {failure['error']}")


def parse_args(argv: Optional[Iterable[str]] = None) -> argparse.Namespace:
    """Parse CLI arguments."""
    parser = argparse.ArgumentParser(
        description="Resumable Firecrawl documentation crawler to Markdown + index.json.",
    )
    parser.add_argument("--url", default=DEFAULT_URL, help=f"Start URL to crawl (default: {DEFAULT_URL})")
    parser.add_argument("--limit", type=int, default=DEFAULT_LIMIT, help=f"Max pages to map/crawl (default: {DEFAULT_LIMIT})")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT_DIR, help=f"Output directory (default: {DEFAULT_OUTPUT_DIR})")
    parser.add_argument("--delay", type=float, default=DEFAULT_DELAY_SECONDS, help="Seconds to wait between page scrapes (default: 0.5)")
    parser.add_argument("--max-retries", type=int, default=DEFAULT_MAX_RETRIES, help="Max retries on rate-limit/transient errors (default: 3)")
    parser.add_argument("--include-subdomains", action="store_true", help="Include subdomains during URL discovery")
    parser.add_argument("--same-path-prefix", action="store_true", help="Keep only URLs sharing the start URL's path prefix")
    parser.add_argument("--force", action="store_true", help="Re-scrape pages even if already present in index.json")
    parser.add_argument("--dry-run", action="store_true", help="Map URLs and show what would be scraped without spending scrape credits")
    return parser.parse_args(list(argv) if argv is not None else None)


def main(argv: Optional[Iterable[str]] = None) -> int:
    """CLI entrypoint."""
    load_dotenv()
    args = parse_args(argv)

    api_key = (os.getenv("FIRECRAWL_API_KEY") or "").strip()
    if not api_key:
        print(
            "Error: FIRECRAWL_API_KEY is not set. Copy .env.example to .env and add your key.",
            file=sys.stderr,
        )
        return 1

    if args.limit < 1:
        print("Error: --limit must be >= 1.", file=sys.stderr)
        return 1

    if args.max_retries < 0:
        print("Error: --max-retries must be >= 0.", file=sys.stderr)
        return 1

    client = Firecrawl(api_key=api_key)
    started = time.monotonic()
    try:
        stats = crawl_docs(
            client,
            args.url,
            args.output,
            limit=args.limit,
            delay_seconds=args.delay,
            max_retries=args.max_retries,
            include_subdomains=args.include_subdomains,
            same_path_prefix=args.same_path_prefix,
            force=args.force,
            dry_run=args.dry_run,
        )
    except FATAL_ERRORS:
        return 1
    except KeyboardInterrupt:
        print("\nInterrupted! Completed pages have been saved to index.json. Re-run to resume.", file=sys.stderr)
        return 130

    elapsed = time.monotonic() - started
    print_summary(stats, args.output, elapsed, dry_run=args.dry_run)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
