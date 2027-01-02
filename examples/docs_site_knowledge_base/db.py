"""SQLite + FTS5 storage layer for the docs-site knowledge base.

Stores crawled documentation pages together with a full-text index so the
site can be searched offline. All queries and mutations go through this
module; the crawler and search CLIs stay thin.

Schema
------
pages        one row per page URL: title, markdown, content hash, timestamp.
pages_fts    FTS5 virtual table over (title, markdown) with the URL kept as an
             unindexed column for citation.

Deduplication and incremental re-crawl work via ``content_hash``: when a page
is re-crawled and its hash is unchanged nothing is written; when it changed,
the pages row and its FTS entry are replaced atomically.

Requires a SQLite build with FTS5 (standard in CPython 3.12+).
"""

from __future__ import annotations

import hashlib
import re
import sqlite3
from datetime import datetime, timezone
from typing import Iterable, List, Optional

SCHEMA = """
CREATE TABLE IF NOT EXISTS pages (
    url           TEXT PRIMARY KEY,
    title         TEXT NOT NULL DEFAULT '',
    markdown      TEXT NOT NULL DEFAULT '',
    content_hash  TEXT NOT NULL,
    crawled_at    TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
    url UNINDEXED,
    title,
    markdown
);
"""

# Possible outcomes of an upsert, useful for crawler summaries and tests.
INSERTED = "inserted"
UPDATED = "updated"
UNCHANGED = "unchanged"


def content_hash(markdown: str) -> str:
    """Stable SHA-256 hash of a page's markdown content."""
    return hashlib.sha256(markdown.encode("utf-8")).hexdigest()


def connect(db_path: str) -> sqlite3.Connection:
    """Open (and initialise) the knowledge-base database."""
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA)
    return conn


def upsert_page(
    conn: sqlite3.Connection,
    url: str,
    title: str,
    markdown: str,
) -> str:
    """Insert or update a page, skipping writes when content is unchanged.

    Returns one of :data:`INSERTED`, :data:`UPDATED` or :data:`UNCHANGED`.
    """
    digest = content_hash(markdown)
    row = conn.execute("SELECT title, content_hash FROM pages WHERE url = ?", (url,)).fetchone()
    if row is not None and row["title"] == title and row["content_hash"] == digest:
        return UNCHANGED

    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    if row is None:
        conn.execute(
            "INSERT INTO pages (url, title, markdown, content_hash, crawled_at) "
            "VALUES (?, ?, ?, ?, ?)",
            (url, title, markdown, digest, now),
        )
        outcome = INSERTED
    else:
        conn.execute(
            "UPDATE pages SET title = ?, markdown = ?, content_hash = ?, crawled_at = ? "
            "WHERE url = ?",
            (title, markdown, digest, now, url),
        )
        outcome = UPDATED

    # Replace the FTS entry so stale text never lingers in the index.
    conn.execute("DELETE FROM pages_fts WHERE url = ?", (url,))
    conn.execute(
        "INSERT INTO pages_fts (url, title, markdown) VALUES (?, ?, ?)",
        (url, title, markdown),
    )
    conn.commit()
    return outcome


def build_match_query(query: str) -> str:
    """Turn a user query into a safe FTS5 MATCH expression.

    Each whitespace-separated token is quoted and combined with AND so that
    user input can never break the FTS5 query syntax (operators like ``OR``,
    ``NOT`` or a stray ``*`` are treated as plain words).
    """
    tokens = re.findall(r"[^\W_]+", query, flags=re.UNICODE)
    return " AND ".join(f'"{token}"' for token in tokens)


def search(
    conn: sqlite3.Connection,
    query: str,
    limit: int = 10,
) -> List[dict]:
    """Full-text search over the indexed pages, best match first.

    Returns a list of dicts with ``url``, ``title`` and ``snippet`` (the
    matching text with ``[``/``]`` markers around the hits), ordered by
    SQLite's bm25 ranking.
    """
    if limit < 1:
        raise ValueError("limit must be positive")
    match = build_match_query(query)
    if not match:
        return []
    rows = conn.execute(
        """
        SELECT
            f.url                                  AS url,
            p.title                                AS title,
            snippet(pages_fts, -1, '[', ']', ' ... ', 24) AS snippet,
            bm25(pages_fts)                        AS rank
        FROM pages_fts AS f
        JOIN pages AS p ON p.url = f.url
        WHERE pages_fts MATCH ?
        ORDER BY rank
        LIMIT ?
        """,
        (match, limit),
    ).fetchall()
    return [dict(row) for row in rows]


def get_page(conn: sqlite3.Connection, url: str) -> Optional[dict]:
    """Fetch one stored page (full markdown), or None."""
    row = conn.execute("SELECT * FROM pages WHERE url = ?", (url,)).fetchone()
    return dict(row) if row else None


def stats(conn: sqlite3.Connection) -> dict:
    """Page count and last-crawl timestamp for the CLI summaries."""
    row = conn.execute(
        "SELECT COUNT(*) AS n, MAX(crawled_at) AS last FROM pages"
    ).fetchone()
    return {"pages": row["n"], "last_crawled_at": row["last"]}


def iter_urls(conn: sqlite3.Connection) -> Iterable[str]:
    """All indexed page URLs, in crawl order."""
    return (row["url"] for row in conn.execute("SELECT url FROM pages ORDER BY crawled_at, url"))
