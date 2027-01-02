"""Offline tests for the docs-site knowledge-base example.

No API key and no network needed: the Firecrawl client is stubbed.

Run from the example directory:

    python -m unittest discover -s tests -t .
"""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import crawler  # noqa: E402
import db  # noqa: E402


# --------------------------------------------------------------------------
# Stubs that mimic the firecrawl SDK surface used by crawler.py
# --------------------------------------------------------------------------


class FakeMapResult:
    def __init__(self, links):
        self.links = links


class FakeDoc:
    def __init__(self, title, markdown):
        self.title = title
        self.markdown = markdown


class FakeFirecrawl:
    """Minimal stub of the Firecrawl client (map + scrape)."""

    def __init__(self, pages, fail_urls=()):
        # pages: list of dicts {"url", "title", "markdown"}
        self.pages = {p["url"]: p for p in pages}
        self.fail_urls = set(fail_urls)
        self.scrape_calls = []

    def map(self, url, limit=None):
        links = [
            {"url": p["url"], "title": p["title"], "description": ""}
            for p in self.pages.values()
        ]
        return FakeMapResult(links[:limit] if limit else links)

    def scrape(self, url, formats=None, only_main_content=None):
        self.scrape_calls.append(url)
        if url in self.fail_urls:
            raise RuntimeError(f"simulated failure for {url}")
        page = self.pages[url]
        return FakeDoc(page["title"], page["markdown"])


SAMPLE_PAGES = [
    {"url": "https://docs.example.com/", "title": "Home", "markdown": "# Home\nWelcome to the docs."},
    {
        "url": "https://docs.example.com/auth",
        "title": "Authentication",
        "markdown": "# Authentication\nUse API keys to authenticate requests.",
    },
    {
        "url": "https://docs.example.com/webhooks",
        "title": "Webhooks",
        "markdown": "# Webhooks\nReceive webhook events for crawls.",
    },
]


class DbTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.tmp.name, "kb.sqlite")
        self.conn = db.connect(self.db_path)

    def tearDown(self):
        self.conn.close()
        self.tmp.cleanup()

    def test_upsert_insert_then_unchanged_then_updated(self):
        outcome = db.upsert_page(self.conn, "https://x/", "T", "hello world")
        self.assertEqual(outcome, db.INSERTED)

        # Same content again: nothing is rewritten.
        outcome = db.upsert_page(self.conn, "https://x/", "T", "hello world")
        self.assertEqual(outcome, db.UNCHANGED)

        # Changed content: row is updated.
        outcome = db.upsert_page(self.conn, "https://x/", "T", "hello world again")
        self.assertEqual(outcome, db.UPDATED)

        page = db.get_page(self.conn, "https://x/")
        self.assertEqual(page["markdown"], "hello world again")
        self.assertEqual(
            page["content_hash"], db.content_hash("hello world again")
        )

    def test_title_only_updates_refresh_search_and_snippet(self):
        db.upsert_page(self.conn, "https://x/a", "Before", "same")
        self.assertEqual(db.upsert_page(self.conn, "https://x/a", "After", "same"), db.UPDATED)
        self.assertEqual(db.search(self.conn, "Before"), [])
        self.assertIn("[After]", db.search(self.conn, "After")[0]["snippet"])
        with self.assertRaises(ValueError):
            db.search(self.conn, "After", -1)

    def test_search_returns_ranked_citations_with_snippets(self):
        db.upsert_page(self.conn, "https://x/a", "A", "authentication authentication authentication")
        db.upsert_page(self.conn, "https://x/b", "B", "authentication and authorization")
        db.upsert_page(self.conn, "https://x/c", "C", "nothing relevant here")

        results = db.search(self.conn, "authentication", limit=5)
        urls = [r["url"] for r in results]
        self.assertEqual(urls, ["https://x/a", "https://x/b"])
        self.assertNotIn("https://x/c", urls)
        for row in results:
            self.assertIn("[", row["snippet"])  # highlight marker present
            self.assertTrue(row["title"])

    def test_search_finds_updated_content_and_drops_stale(self):
        db.upsert_page(self.conn, "https://x/", "T", "obsolete zinc plating notes")
        db.upsert_page(self.conn, "https://x/", "T", "current titanium alloy notes")

        hits = db.search(self.conn, "titanium", limit=5)
        self.assertEqual([r["url"] for r in hits], ["https://x/"])
        stale = db.search(self.conn, "zinc", limit=5)
        self.assertEqual(stale, [])  # old FTS entry was replaced

    def test_match_query_is_safe(self):
        # Operators and punctuation are treated as plain words, never syntax.
        self.assertEqual(
            db.build_match_query("a OR b NOT c"), '"a" AND "OR" AND "b" AND "NOT" AND "c"'
        )
        self.assertEqual(db.build_match_query("  !!!  "), "")
        self.assertEqual(db.search(self.conn, "   ", limit=5), [])
        # A quoted user query must not raise despite FTS5 special characters.
        db.upsert_page(self.conn, "https://x/", "T", "plain text")
        db.search(self.conn, 'NEAR("unclosed * paren', limit=5)  # no exception


class CrawlerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.tmp.name, "kb.sqlite")

    def tearDown(self):
        self.tmp.cleanup()

    def test_crawl_indexes_all_same_origin_pages(self):
        fc = FakeFirecrawl(SAMPLE_PAGES)
        result = crawler.crawl_site(fc, "https://docs.example.com", self.db_path)
        self.assertEqual(result.mapped, 3)
        self.assertEqual(result.inserted, 3)
        self.assertEqual(result.updated, 0)
        self.assertEqual(result.unchanged, 0)
        self.assertEqual(result.failed, 0)

        conn = db.connect(self.db_path)
        try:
            self.assertEqual(len(list(db.iter_urls(conn))), 3)
            hits = db.search(conn, "webhook", limit=5)
            self.assertEqual(hits[0]["url"], "https://docs.example.com/webhooks")
        finally:
            conn.close()

    def test_recrawl_is_incremental(self):
        fc = FakeFirecrawl(SAMPLE_PAGES)
        crawler.crawl_site(fc, "https://docs.example.com", self.db_path)

        # Second run with identical content: everything unchanged.
        fc2 = FakeFirecrawl(SAMPLE_PAGES)
        result = crawler.crawl_site(fc2, "https://docs.example.com", self.db_path)
        self.assertEqual((result.inserted, result.updated, result.unchanged), (0, 0, 3))

        # One page changes: only that page is re-indexed.
        changed = [dict(p) for p in SAMPLE_PAGES]
        changed[1]["markdown"] = "# Authentication\nUse OAuth tokens now."
        fc3 = FakeFirecrawl(changed)
        result = crawler.crawl_site(fc3, "https://docs.example.com", self.db_path)
        self.assertEqual((result.inserted, result.updated, result.unchanged), (0, 1, 2))

    def test_scrape_failure_is_reported_and_crawl_continues(self):
        fc = FakeFirecrawl(SAMPLE_PAGES, fail_urls={"https://docs.example.com/auth"})
        result = crawler.crawl_site(fc, "https://docs.example.com", self.db_path)
        self.assertEqual(result.inserted, 2)
        self.assertEqual(result.failed, 1)
        self.assertEqual(len(result.errors), 1)
        self.assertIn("simulated failure", result.errors[0])

    def test_limits_checked_before_client_use(self):
        import contextlib
        import io
        import crawl

        for limit in (0, -1, 100_001):
            with self.assertRaises(ValueError):
                crawler.map_site(None, "https://docs.example.com", limit)
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as error:
                crawl.main(["--url", "https://docs.example.com", "--limit", str(limit)])
            self.assertEqual(error.exception.code, 2)
        self.assertEqual(crawler.map_site(FakeFirecrawl([]), "https://docs.example.com", 100_000), [])

    def test_missing_titles_do_not_block_indexing(self):
        page = dict(SAMPLE_PAGES[0], title=None)
        result = crawler.crawl_site(FakeFirecrawl([page]), "https://docs.example.com", self.db_path)
        self.assertEqual(result.inserted, 1)

    def test_port_and_local_limit(self):
        class UnboundedMap:
            def map(self, url, limit):
                return FakeMapResult([{"url": url + path} for path in (":9443/private", ":443/public", "/extra")])

        pages = crawler.map_site(UnboundedMap(), "https://docs.example.com", limit=1)
        self.assertEqual([page["url"] for page in pages], ["https://docs.example.com:443/public"])

    def test_offsite_links_are_ignored(self):
        pages = SAMPLE_PAGES + [
            {
                "url": "https://blog.example.org/post",
                "title": "Offsite",
                "markdown": "# Offsite\nDifferent origin.",
            }
        ]
        fc = FakeFirecrawl(pages)
        result = crawler.crawl_site(fc, "https://docs.example.com", self.db_path)
        self.assertEqual(result.mapped, 3)  # blog.example.org filtered out

    def test_map_links_as_objects_are_supported(self):
        class LinkObj:
            def __init__(self, url, title):
                self.url = url
                self.title = title
                self.description = ""

        class ObjMapResult:
            def __init__(self, links):
                self.links = links

        class ObjFc:
            def map(self, url, limit=None):
                return ObjMapResult(
                    [LinkObj(p["url"], p["title"]) for p in SAMPLE_PAGES]
                )

            def scrape(self, url, formats=None, only_main_content=None):
                page = next(p for p in SAMPLE_PAGES if p["url"] == url)
                return FakeDoc(page["title"], page["markdown"])

        result = crawler.crawl_site(ObjFc(), "https://docs.example.com", self.db_path)
        self.assertEqual(result.inserted, 3)


if __name__ == "__main__":
    unittest.main()
