"""CLI: crawl a documentation site into the offline knowledge base.

Usage:
    python crawl.py --url https://docs.example.com [--db docs_kb.sqlite]
                    [--limit 500]

Requires FIRECRAWL_API_KEY in the environment (or in a .env file next to
this script). Re-run the same command any time to incrementally refresh the
knowledge base: only changed pages are re-indexed.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from crawler import MAX_MAP_LIMIT, crawl_site
from db import connect, stats


def load_env_file(path: Path) -> None:
    """Minimal stdlib-only .env loader (KEY=VALUE lines, # comments).

    Existing environment variables win over file values.
    """
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip("'\"")
        if key and key not in os.environ:
            os.environ[key] = value


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Crawl a docs site into SQLite FTS5.")
    parser.add_argument("--url", required=True, help="documentation site to crawl")
    parser.add_argument(
        "--db",
        default="docs_kb.sqlite",
        help="path to the SQLite knowledge base (default: docs_kb.sqlite)",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=500,
        help=f"maximum pages to map (1 to {MAX_MAP_LIMIT}, default: 500)",
    )
    args = parser.parse_args(argv)
    if not 1 <= args.limit <= MAX_MAP_LIMIT:
        parser.error(f"--limit must be between 1 and {MAX_MAP_LIMIT}")

    load_env_file(Path(__file__).resolve().parent / ".env")
    api_key = os.environ.get("FIRECRAWL_API_KEY", "").strip()
    if not api_key or api_key == "fc-your-key-here":
        print(
            "error: FIRECRAWL_API_KEY is not set.\n"
            "Copy .env.example to .env and fill in your key, or export it.",
            file=sys.stderr,
        )
        return 1

    # Imported lazily so --help works without the SDK installed.
    from firecrawl import Firecrawl

    fc = Firecrawl(api_key=api_key)
    print(f"Crawling {args.url} (limit {args.limit}) into {args.db} ...")
    result = crawl_site(fc, args.url, args.db, limit=args.limit)
    print(result.summary())
    for error in result.errors:
        print(f"  failed: {error}", file=sys.stderr)
    conn = connect(args.db)
    try:
        s = stats(conn)
    finally:
        conn.close()
    print(f"Knowledge base now holds {s['pages']} pages (last crawl: {s['last_crawled_at']}).")
    print(f'Search it with:  python search.py --db {args.db} "your query"')
    return 1 if result.failed or not result.mapped else 0


if __name__ == "__main__":
    raise SystemExit(main())
