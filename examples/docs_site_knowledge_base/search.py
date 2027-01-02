"""CLI: search the offline documentation knowledge base.

Usage:
    python search.py "how to authenticate" [--db docs_kb.sqlite] [--limit 10]

Runs fully offline against the SQLite FTS5 index built by crawl.py.
Results are ranked by relevance (bm25) and cite the source URL with a
highlighted snippet.
"""

from __future__ import annotations

import argparse
import sys

from db import connect, search


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Search the offline docs knowledge base.")
    parser.add_argument("query", help="search terms")
    parser.add_argument(
        "--db",
        default="docs_kb.sqlite",
        help="path to the SQLite knowledge base (default: docs_kb.sqlite)",
    )
    parser.add_argument("--limit", type=int, default=10, help="max results (default: 10)")
    args = parser.parse_args(argv)
    if args.limit < 1:
        parser.error("--limit must be positive")

    conn = connect(args.db)
    try:
        results = search(conn, args.query, limit=args.limit)
    finally:
        conn.close()

    if not results:
        print(f"No indexed pages match {args.query!r}. Crawl the site first: python crawl.py --url ...")
        return 1

    print(f"{len(results)} result(s) for {args.query!r}:\n")
    for i, row in enumerate(results, start=1):
        title = row["title"] or "(untitled)"
        print(f"{i}. {title}")
        print(f"   {row['url']}")
        print(f"   {row['snippet']}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
