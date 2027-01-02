#!/usr/bin/env python3
"""Crawl a documentation site into a local Markdown knowledge base.

Each page is stored as its own ``.md`` file next to an ``index.json`` manifest.
Re-running the script skips pages that were already fetched successfully, so an
interrupted crawl resumes without re-spending Firecrawl credits.

Usage:
    export FIRECRAWL_API_KEY=fc-...
    python crawl_to_markdown_kb.py --url https://docs.example.com --limit 50
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional
from urllib.parse import urlparse

try:
    from firecrawl import Firecrawl
except ImportError:  # pragma: no cover - shown to the user on a fresh machine
    print("Missing dependency. Install it with: pip install firecrawl-py", file=sys.stderr)
    raise SystemExit(2)

DEFAULT_BATCH_SIZE = 10
DEFAULT_RETRY_DELAY = 2.0
RETRYABLE_HINTS = ("rate limit", "429", "timeout", "timed out", "temporarily", "500", "502", "503", "504")
RETRYABLE_STATUS = {408, 429, 500, 502, 503, 504}


class BatchJobError(Exception):
    """The batch job finished in a failed/cancelled state instead of completed."""


def utc_now() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def load_index(out_dir: Path) -> Dict[str, Any]:
    """Load index.json (or return an empty manifest on first run)."""
    path = out_dir / "index.json"
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("pages"), dict):
                return data
        except (ValueError, OSError):
            print(f"[warn] could not read {path}; starting a fresh index", file=sys.stderr)
    return {"pages": {}}


def save_index(out_dir: Path, index: Dict[str, Any]) -> None:
    """Write index.json atomically so a crash never leaves a half-written file."""
    index["updated_at"] = utc_now()
    path = out_dir / "index.json"
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def slug_for(url: str, taken: Iterable[str]) -> str:
    """Build a stable, filesystem-safe file name from a URL path."""
    parsed = urlparse(url)
    slug = re.sub(r"[^a-z0-9]+", "-", (parsed.path or "/").lower()).strip("-")
    slug = slug[:80] or "index"
    name = f"{slug}.md"
    if name in taken:
        name = f"{slug}-{hashlib.sha1(url.encode('utf-8')).hexdigest()[:6]}.md"
    return name


def _meta_get(meta: Any, key: str) -> Any:
    if meta is None:
        return None
    if isinstance(meta, dict):
        return meta.get(key)
    return getattr(meta, key, None)


def page_url(doc: Any, fallback: str) -> str:
    """Best-effort URL for a returned document."""
    meta = getattr(doc, "metadata", None)
    for value in (
        _meta_get(meta, "source_url"),
        _meta_get(meta, "sourceURL"),
        _meta_get(meta, "url"),
        getattr(doc, "url", None),
    ):
        if isinstance(value, str) and value:
            return value
    return fallback


def page_title(doc: Any, url: str) -> str:
    meta = getattr(doc, "metadata", None)
    for value in (
        getattr(doc, "title", None),
        _meta_get(meta, "title"),
    ):
        if isinstance(value, str) and value.strip():
            return value.strip()
    path = urlparse(url).path.rstrip("/") or "/"
    return path.rsplit("/", 1)[-1] or url


def discover(
    client: Any,
    start_url: str,
    limit: int,
    include: Optional[str],
    exclude: Optional[str],
    retries: int = 2,
    retry_delay: float = DEFAULT_RETRY_DELAY,
) -> List[str]:
    """Ask Firecrawl for the site map and return the URLs worth scraping."""
    mapped = None
    for attempt in range(retries + 1):
        try:
            mapped = client.map(start_url, limit=limit, sitemap="include")
            break
        except Exception as exc:  # noqa: BLE001 - retry transient map failures
            if attempt >= retries or not _is_retryable(exc):
                raise RuntimeError(f"map({start_url!r}) failed: {exc}") from exc
            wait = retry_delay * (2 ** attempt)
            print(f"[warn] map failed ({type(exc).__name__}: {exc}); retrying in {wait:.0f}s", file=sys.stderr)
            time.sleep(wait)
    links = getattr(mapped, "links", None) or []
    urls: List[str] = []
    seen = set()
    inc = re.compile(include) if include else None
    exc = re.compile(exclude) if exclude else None
    for link in links:
        url = getattr(link, "url", None) or (link.get("url") if isinstance(link, dict) else None)
        if not url or url in seen:
            continue
        if inc and not inc.search(url):
            continue
        if exc and exc.search(url):
            continue
        seen.add(url)
        urls.append(url)
    return urls[:limit]


def _is_retryable(exc: Exception) -> bool:
    if isinstance(exc, BatchJobError):
        return True
    status = getattr(exc, "status_code", None)
    if isinstance(status, int) and status in RETRYABLE_STATUS:
        return True
    text = f"{type(exc).__name__} {exc}".lower()
    return any(hint in text for hint in RETRYABLE_HINTS)


def scrape_batch(client: Any, urls: List[str], retries: int, retry_delay: float) -> List[Any]:
    """Scrape one batch, retrying transient failures with exponential backoff."""
    last_error: Optional[Exception] = None
    for attempt in range(retries + 1):
        try:
            job = client.batch_scrape(urls, formats=["markdown"], only_main_content=True)
            status = getattr(job, "status", None)
            if status in ("failed", "cancelled"):
                raise BatchJobError(f"batch job ended with status={status!r}")
            return list(getattr(job, "data", None) or [])
        except Exception as exc:  # noqa: BLE001 - one bad batch must not kill the crawl
            last_error = exc
            if attempt >= retries or not _is_retryable(exc):
                break
            wait = retry_delay * (2 ** attempt)
            print(f"[warn] batch failed ({type(exc).__name__}: {exc}); retrying in {wait:.0f}s", file=sys.stderr)
            time.sleep(wait)
    raise RuntimeError(f"{type(last_error).__name__}: {last_error}") from last_error


def run(
    client: Any,
    start_url: str,
    out_dir: Path,
    limit: int,
    include: Optional[str] = None,
    exclude: Optional[str] = None,
    batch_size: int = DEFAULT_BATCH_SIZE,
    retries: int = 2,
    retry_delay: float = DEFAULT_RETRY_DELAY,
) -> Dict[str, int]:
    """Crawl ``start_url`` into ``out_dir`` and return a summary counter."""
    out_dir.mkdir(parents=True, exist_ok=True)
    index = load_index(out_dir)
    index["start_url"] = start_url
    pages: Dict[str, Any] = index["pages"]

    urls = discover(client, start_url, limit, include, exclude, retries=retries, retry_delay=retry_delay)
    if not urls:
        print("No pages found by map(); nothing to do.")
        return {"succeeded": 0, "failed": 0, "skipped": 0}

    pending = [u for u in urls if pages.get(u, {}).get("status") != "ok"]
    skipped = len(urls) - len(pending)
    succeeded = failed = 0

    for start in range(0, len(pending), batch_size):
        batch = pending[start:start + batch_size]
        try:
            docs = scrape_batch(client, batch, retries, retry_delay)
        except RuntimeError as exc:
            for url in batch:
                pages[url] = {"url": url, "status": "failed", "error": str(exc), "fetched_at": utc_now()}
            failed += len(batch)
            save_index(out_dir, index)
            continue

        by_url: Dict[str, Any] = {}
        for doc in docs:
            by_url.setdefault(page_url(doc, ""), doc)

        for url in batch:
            doc = by_url.get(url)
            if doc is None:
                # The batch job may normalise URLs (trailing slash, redirects).
                doc = next((d for u, d in by_url.items() if u.rstrip("/") == url.rstrip("/")), None)
            markdown = getattr(doc, "markdown", None) if doc is not None else None
            if not markdown:
                pages[url] = {
                    "url": url,
                    "status": "failed",
                    "error": "no markdown returned" if doc is None else "empty markdown",
                    "fetched_at": utc_now(),
                }
                failed += 1
                continue
            taken = {Path(p.get("file", "")).name for p in pages.values() if p.get("file")}
            name = slug_for(url, taken)
            (out_dir / name).write_text(markdown, encoding="utf-8")
            pages[url] = {
                "url": url,
                "title": page_title(doc, url),
                "file": name,
                "status": "ok",
                "chars": len(markdown),
                "fetched_at": utc_now(),
            }
            succeeded += 1
        save_index(out_dir, index)
        print(f"progress: {min(start + batch_size, len(pending))}/{len(pending)} pages processed")

    return {"succeeded": succeeded, "failed": failed, "skipped": skipped}


def parse_args(argv: Optional[List[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Crawl a docs site into a Markdown knowledge base with resume support.")
    parser.add_argument("--url", required=True, help="Start URL of the documentation site")
    parser.add_argument("--limit", type=int, default=50, help="Maximum number of pages to crawl (default: 50)")
    parser.add_argument("--out", default="./markdown-kb", help="Output directory (default: ./markdown-kb)")
    parser.add_argument("--include", default=None, help="Only keep URLs matching this regular expression")
    parser.add_argument("--exclude", default=None, help="Drop URLs matching this regular expression")
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE, help="URLs per batch scrape (default: 10)")
    parser.add_argument("--retries", type=int, default=2, help="Retries per batch on rate limits/errors (default: 2)")
    parser.add_argument("--retry-delay", type=float, default=DEFAULT_RETRY_DELAY, help="Base backoff delay in seconds")
    args = parser.parse_args(argv)
    if args.limit < 1:
        parser.error("--limit must be at least 1")
    if args.batch_size < 1:
        parser.error("--batch-size must be at least 1")
    if args.retries < 0:
        parser.error("--retries must be 0 or more")
    if not (0 <= args.retry_delay < float("inf")):
        parser.error("--retry-delay must be finite and 0 or more")
    for flag in ("include", "exclude"):
        pattern = getattr(args, flag)
        if pattern is not None:
            try:
                re.compile(pattern)
            except re.error as exc:
                parser.error(f"invalid --{flag} regex: {exc}")
    return args


def main(argv: Optional[List[str]] = None) -> int:
    args = parse_args(argv)
    api_key = os.environ.get("FIRECRAWL_API_KEY")
    if not api_key:
        print("Set FIRECRAWL_API_KEY before running this script.", file=sys.stderr)
        return 2
    client = Firecrawl(api_key=api_key)
    try:
        summary = run(
            client,
            start_url=args.url,
            out_dir=Path(args.out),
            limit=args.limit,
            include=args.include,
            exclude=args.exclude,
            batch_size=args.batch_size,
            retries=args.retries,
            retry_delay=args.retry_delay,
        )
    except RuntimeError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    print(
        "done: succeeded={succeeded} failed={failed} skipped={skipped} -> {out}/index.json".format(
            out=args.out, **summary
        )
    )
    return 0 if summary["succeeded"] or summary["skipped"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
