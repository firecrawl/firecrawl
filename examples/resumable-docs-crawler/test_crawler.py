"""Unit tests for the resumable docs crawler example."""

from __future__ import annotations

import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

try:
    from firecrawl import InternalServerError, RateLimitError, UnauthorizedError
except ImportError:
    # Allow running unit tests in minimal environments without firecrawl-py deps installed.
    _stub = types.ModuleType("firecrawl")
    for _name in (
        "Firecrawl",
        "FirecrawlError",
        "InternalServerError",
        "PaymentRequiredError",
        "RateLimitError",
        "RequestTimeoutError",
        "UnauthorizedError",
    ):
        setattr(_stub, _name, type(_name, (Exception,), {}))
    sys.modules["firecrawl"] = _stub
    from firecrawl import InternalServerError, RateLimitError, UnauthorizedError

import main as crawler


class _FakeLink:
    def __init__(self, url: str) -> None:
        self.url = url


class _FakeMapData:
    def __init__(self, urls: list[str]) -> None:
        self.links = [_FakeLink(u) for u in urls]


class _FakeDoc:
    def __init__(self, title: str, markdown: str) -> None:
        self.title = title
        self.markdown = markdown


class _FakeClient:
    def __init__(self, urls: list[str], responses: dict[str, object]) -> None:
        self._urls = urls
        self._responses = responses
        self.scrape_calls: list[str] = []

    def map(self, url: str, **kwargs) -> _FakeMapData:
        return _FakeMapData(self._urls)

    def scrape(self, url: str, **kwargs) -> _FakeDoc:
        self.scrape_calls.append(url)
        outcome = self._responses[url]
        if isinstance(outcome, list):
            item = outcome.pop(0)
            if isinstance(item, Exception):
                raise item
            return item
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


class ResumableCrawlerTests(unittest.TestCase):
    def test_normalize_url_and_collision_free_safe_paths(self) -> None:
        self.assertEqual(
            crawler.normalize_url("HTTPS://Docs.Example.com/guide/intro/#section"),
            "https://docs.example.com/guide/intro",
        )
        p1 = crawler.url_to_relative_path("https://docs.example.com/a/b-c")
        p2 = crawler.url_to_relative_path("https://docs.example.com/a/b/c")
        self.assertNotEqual(p1, p2)
        self.assertTrue(p1.as_posix().startswith("a/b-c-"))
        self.assertTrue(p1.as_posix().endswith(".md"))

        # Dot segments must not escape the pages directory.
        traversal = crawler.url_to_relative_path("https://docs.example.com/../../etc/passwd")
        self.assertNotIn("..", traversal.parts)

    def test_resume_skips_already_fetched_pages(self) -> None:
        urls = [
            "https://docs.example.com/a",
            "https://docs.example.com/b",
        ]
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            client1 = _FakeClient(
                urls,
                {
                    urls[0]: _FakeDoc("Page A", "# Page A"),
                    urls[1]: _FakeDoc("Page B", "# Page B"),
                },
            )
            stats1 = crawler.crawl_docs(client1, urls[0], out, limit=5, delay_seconds=0, sleep_fn=lambda _: None)
            self.assertEqual((stats1.succeeded, stats1.skipped, stats1.failed), (2, 0, 0))
            self.assertEqual(len(client1.scrape_calls), 2)

            index_data = json.loads((out / "index.json").read_text(encoding="utf-8"))
            self.assertEqual(len(index_data), 2)
            self.assertEqual(set(index_data[0].keys()), {"url", "title", "file", "fetched_at"})

            # Re-run: both pages should be skipped without calling scrape().
            client2 = _FakeClient(urls, {})
            stats2 = crawler.crawl_docs(client2, urls[0], out, limit=5, delay_seconds=0, sleep_fn=lambda _: None)
            self.assertEqual((stats2.succeeded, stats2.skipped, stats2.failed), (0, 2, 0))
            self.assertEqual(client2.scrape_calls, [])

    def test_resume_adopts_unindexed_completed_markdown_file(self) -> None:
        url = "https://docs.example.com/interrupted"
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            rel_path = Path("pages") / crawler.url_to_relative_path(url)
            target = out / rel_path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("# Interrupted Page\n\nSaved before index update.", encoding="utf-8")

            client = _FakeClient([url], {})
            stats = crawler.crawl_docs(client, url, out, limit=5, delay_seconds=0, sleep_fn=lambda _: None)
            self.assertEqual((stats.succeeded, stats.skipped, stats.failed), (0, 1, 0))
            self.assertEqual(client.scrape_calls, [])

            index_data = json.loads((out / "index.json").read_text(encoding="utf-8"))
            self.assertEqual(len(index_data), 1)
            self.assertEqual(index_data[0]["url"], url)
            self.assertEqual(index_data[0]["title"], "Interrupted Page")

    def test_force_preserves_unmapped_entries_in_index(self) -> None:
        old_url = "https://docs.example.com/old"
        new_url = "https://docs.example.com/new"
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            index_path = out / "index.json"
            crawler.save_index_atomic(
                index_path,
                {
                    old_url: {
                        "url": old_url,
                        "title": "Old",
                        "file": "pages/old-00000000.md",
                        "fetched_at": "2026-12-26T00:00:00+00:00",
                    }
                },
            )
            client = _FakeClient([new_url], {new_url: _FakeDoc("New", "# New")})
            stats = crawler.crawl_docs(
                client, new_url, out, limit=5, delay_seconds=0, force=True, sleep_fn=lambda _: None
            )
            self.assertEqual(stats.succeeded, 1)
            loaded = crawler.load_index(index_path)
            self.assertIn(old_url, loaded)
            self.assertIn(new_url, loaded)

    def test_rate_limit_retry_and_per_page_error_isolation(self) -> None:
        urls = [
            "https://docs.example.com/rate-limited",
            "https://docs.example.com/broken",
            "https://docs.example.com/ok",
        ]
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            client = _FakeClient(
                urls,
                {
                    urls[0]: [RateLimitError("429 too many requests"), _FakeDoc("Recovered", "# Recovered")],
                    urls[1]: InternalServerError("500 page failed"),
                    urls[2]: _FakeDoc("OK", "# OK"),
                },
            )
            stats = crawler.crawl_docs(
                client,
                "https://docs.example.com",
                out,
                limit=5,
                delay_seconds=0,
                max_retries=2,
                sleep_fn=lambda _: None,
            )
            self.assertEqual((stats.succeeded, stats.skipped, stats.failed), (2, 0, 1))
            self.assertEqual(stats.failures[0]["url"], urls[1])
            # urls[0]: 2 attempts, urls[1]: 3 attempts (max_retries=2), urls[2]: 1 attempt
            self.assertEqual(client.scrape_calls.count(urls[1]), 3)
            self.assertTrue((out / "pages" / crawler.url_to_relative_path(urls[0])).is_file())
            self.assertTrue((out / "pages" / crawler.url_to_relative_path(urls[2])).is_file())

    def test_dry_run_does_not_scrape(self) -> None:
        urls = ["https://docs.example.com/intro"]
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            client = _FakeClient(urls, {})
            stats = crawler.crawl_docs(
                client,
                "https://docs.example.com",
                out,
                limit=5,
                delay_seconds=0,
                dry_run=True,
                sleep_fn=lambda _: None,
            )
            self.assertEqual(stats.discovered, 1)
            self.assertEqual(stats.succeeded, 0)
            self.assertEqual(client.scrape_calls, [])

    def test_fatal_auth_error_propagates(self) -> None:
        urls = ["https://docs.example.com/intro"]
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            client = _FakeClient(urls, {urls[0]: UnauthorizedError("Invalid API key")})
            with self.assertRaises(UnauthorizedError):
                crawler.crawl_docs(client, "https://docs.example.com", out, delay_seconds=0, sleep_fn=lambda _: None)

    def test_cli_validation_rejects_whitespace_key_and_negative_retries(self) -> None:
        with patch.dict(os.environ, {"FIRECRAWL_API_KEY": "   "}, clear=False):
            self.assertEqual(crawler.main(["--url", "https://docs.example.com"]), 1)
        with patch.dict(os.environ, {"FIRECRAWL_API_KEY": "fc-test"}, clear=False):
            self.assertEqual(crawler.main(["--max-retries", "-1"]), 1)


if __name__ == "__main__":
    unittest.main()
