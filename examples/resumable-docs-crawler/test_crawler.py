"""Unit tests for the resumable docs crawler example."""

from __future__ import annotations

import json
from pathlib import Path
import sys
import tempfile
import types
import unittest

try:
    from firecrawl import FirecrawlError, RateLimitError, UnauthorizedError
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
    from firecrawl import FirecrawlError, RateLimitError, UnauthorizedError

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
    def test_normalize_url_and_relative_path(self) -> None:
        self.assertEqual(
            crawler.normalize_url("HTTPS://Docs.Example.com/guide/intro/#section"),
            "https://docs.example.com/guide/intro",
        )
        self.assertEqual(
            crawler.url_to_relative_path("https://docs.example.com/guide/intro/"),
            Path("guide/intro.md"),
        )
        self.assertEqual(
            crawler.url_to_relative_path("https://docs.example.com/"),
            Path("index.md"),
        )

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
                    urls[1]: FirecrawlError("500 page failed"),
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
            self.assertTrue((out / "pages/rate-limited.md").is_file())
            self.assertTrue((out / "pages/ok.md").is_file())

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


if __name__ == "__main__":
    unittest.main()
