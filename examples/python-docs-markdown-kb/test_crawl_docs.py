"""Offline tests for crawl_docs.py -- no API key or network required.

Run from this directory:

    python -m unittest test_crawl_docs -v
"""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

import crawl_docs
from crawl_docs import KnowledgeBase, canonicalize_url, parse_args, run_crawl, url_to_relpath


def doc(url, markdown="# Title\n\nBody.", title="Title", status=200):
    return SimpleNamespace(
        markdown=markdown,
        metadata=SimpleNamespace(source_url=url, title=title, status_code=status),
    )


class FakeClient:
    """Scripted stand-in for firecrawl.Firecrawl."""

    def __init__(self, jobs, job_id="job-123", on_status=None):
        self.jobs = list(jobs)
        self.job_id = job_id
        self.on_status = on_status
        self.start_calls = []
        self.status_calls = []

    def start_crawl(self, url, **kwargs):
        self.start_calls.append((url, kwargs))
        return SimpleNamespace(id=self.job_id)

    def get_crawl_status(self, job_id):
        self.status_calls.append(job_id)
        if self.on_status is not None:
            self.on_status(job_id)
        return self.jobs.pop(0) if len(self.jobs) > 1 else self.jobs[0]

    def get_crawl_errors(self, job_id):
        return SimpleNamespace(errors=[SimpleNamespace(url="https://docs.example.com/broken", error="timeout")])


def job(status, docs, completed=None, total=None, next_url=None):
    return SimpleNamespace(
        status=status,
        data=docs,
        completed=len(docs) if completed is None else completed,
        total=len(docs) if total is None else total,
        next=next_url,
    )


class UrlTests(unittest.TestCase):
    def test_canonicalize(self):
        self.assertEqual(
            canonicalize_url("HTTPS://Docs.Example.com:443/guide/?b=2&a=1#top"),
            "https://docs.example.com/guide?a=1&b=2",
        )

    def test_canonicalize_ipv6_and_invalid_port(self):
        self.assertEqual(canonicalize_url("http://[::1]:8080/guide"), "http://[::1]:8080/guide")
        with self.assertRaises(crawl_docs.CrawlDocsError):
            canonicalize_url("https://docs.example.com:99999/guide")

    def test_relpath_preserves_hierarchy(self):
        self.assertEqual(url_to_relpath("https://x.dev/guide/install"), Path("guide/install.md"))
        self.assertEqual(url_to_relpath("https://x.dev/"), Path("index.md"))
        self.assertEqual(url_to_relpath("https://x.dev/guide/index.html"), Path("guide/index.md"))

    def test_relpath_query_and_traversal_are_safe(self):
        self.assertNotEqual(url_to_relpath("https://x.dev/a?v=1"), url_to_relpath("https://x.dev/a?v=2"))
        rel = url_to_relpath("https://x.dev/../../etc/passwd")
        self.assertNotIn("..", rel.parts)

    def test_invalid_url_rejected(self):
        with self.assertRaises(crawl_docs.CrawlDocsError):
            canonicalize_url("ftp://x.dev/file")


class KnowledgeBaseTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.kb = KnowledgeBase(Path(self.tmp.name))

    def tearDown(self):
        self.tmp.cleanup()

    def test_writes_frontmatter_and_dedupes_across_timestamps(self):
        page = doc("https://docs.example.com/guide", title='A "quoted" title')
        self.assertTrue(self.kb.add_document(page, "2026-01-01T00:00:00+00:00"))
        # Same content on a later poll (new crawled_at) must not rewrite.
        self.assertFalse(self.kb.add_document(page, "2026-01-02T00:00:00+00:00"))
        text = (Path(self.tmp.name) / "guide.md").read_text(encoding="utf-8")
        self.assertIn('title: "A \\"quoted\\" title"', text)
        self.assertIn('source_url: "https://docs.example.com/guide"', text)
        self.assertIn("2026-01-01", text)

    def test_site_root_does_not_collide_with_generated_index(self):
        self.kb.add_document(doc("https://docs.example.com/"), "t")
        self.kb.write_index_and_manifest("https://docs.example.com", "job-1")
        root_page = (Path(self.tmp.name) / "index-page.md").read_text(encoding="utf-8")
        index = (Path(self.tmp.name) / "index.md").read_text(encoding="utf-8")
        self.assertIn("# Title", root_page)
        self.assertIn("Knowledge base", index)

    def test_empty_and_error_pages_are_failures_not_files(self):
        self.assertFalse(self.kb.add_document(doc("https://x.dev/empty", markdown="  "), "t"))
        self.assertFalse(self.kb.add_document(doc("https://x.dev/gone", status=404), "t"))
        self.assertEqual(len(self.kb.failures), 2)
        self.assertEqual(list(Path(self.tmp.name).glob("*.md")), [])

    def test_path_collision_chain_gets_unique_paths(self):
        colliding = "https://x.dev/a-b"
        digest = hashlib.sha1(colliding.encode("utf-8")).hexdigest()[:8]
        self.kb.add_document(doc("https://x.dev/a b"), "t")
        self.kb.add_document(doc(colliding), "t")
        # A page whose natural path equals the hash-suffixed fallback.
        self.kb.add_document(doc(f"https://x.dev/a-b-{digest}"), "t")
        paths = {record.path for record in self.kb.pages.values()}
        self.assertEqual(len(paths), 3)


class RunCrawlTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.out = Path(self.tmp.name) / "kb"

    def tearDown(self):
        self.tmp.cleanup()

    def args(self, *extra):
        return parse_args(["https://docs.example.com", "--output-dir", str(self.out), "--poll-interval", "0", *extra])

    def test_full_run_writes_index_manifest_and_state(self):
        client = FakeClient(
            [
                job("scraping", [doc("https://docs.example.com/")], completed=1, total=2),
                job("completed", [doc("https://docs.example.com/"), doc("https://docs.example.com/guide")]),
            ]
        )
        self.assertEqual(run_crawl(self.args(), client, sleep=lambda _: None), 0)
        self.assertEqual(len(client.start_calls), 1)
        self.assertTrue((self.out / "index.md").is_file())
        self.assertTrue((self.out / "index-page.md").is_file())
        self.assertTrue((self.out / "guide.md").is_file())
        manifest = json.loads((self.out / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["page_count"], 2)
        self.assertEqual(manifest["crawl_job_id"], "job-123")
        self.assertEqual(manifest["failures"][0]["url"], "https://docs.example.com/broken")
        state = json.loads((self.out / crawl_docs.STATE_FILE).read_text(encoding="utf-8"))
        self.assertEqual(state["job_id"], "job-123")

    def test_state_is_persisted_before_first_poll(self):
        seen = []

        def check_state(job_id):
            state_path = self.out / crawl_docs.STATE_FILE
            seen.append(json.loads(state_path.read_text(encoding="utf-8"))["job_id"])

        client = FakeClient([job("completed", [])], on_status=check_state)
        self.assertEqual(run_crawl(self.args(), client, sleep=lambda _: None), 0)
        self.assertEqual(seen, ["job-123"])

    def test_resume_reuses_job_without_starting_a_new_crawl(self):
        docs = [doc("https://docs.example.com/")]
        run_crawl(self.args(), FakeClient([job("completed", docs)]), sleep=lambda _: None)
        second = FakeClient([job("completed", docs)])
        self.assertEqual(run_crawl(self.args(), second, sleep=lambda _: None), 0)
        self.assertEqual(second.start_calls, [])  # resume spends no credits
        self.assertEqual(second.status_calls, ["job-123"])

    def test_state_for_other_options_is_refused(self):
        run_crawl(self.args(), FakeClient([job("completed", [])]), sleep=lambda _: None)
        variants = [
            ["--limit", "5"],
            ["--max-depth", "2"],
            ["--include-path", "^/guide/"],
            ["--exclude-path", "/changelog/"],
            ["--no-only-main-content"],
        ]
        for variant in variants:
            with self.subTest(variant=variant):
                with self.assertRaises(crawl_docs.CrawlDocsError):
                    run_crawl(self.args(*variant), FakeClient([job("completed", [])]), sleep=lambda _: None)
        other_url = parse_args(
            ["https://other.example.com", "--output-dir", str(self.out), "--poll-interval", "0"]
        )
        with self.assertRaises(crawl_docs.CrawlDocsError):
            run_crawl(other_url, FakeClient([job("completed", [])]), sleep=lambda _: None)

    def test_force_new_starts_fresh_and_does_not_inherit_pages(self):
        run_crawl(
            self.args(),
            FakeClient([job("completed", [doc("https://docs.example.com/old")])]),
            sleep=lambda _: None,
        )
        fresh = FakeClient([job("completed", [doc("https://docs.example.com/new")])], job_id="job-456")
        run_crawl(self.args("--force-new"), fresh, sleep=lambda _: None)
        self.assertEqual(len(fresh.start_calls), 1)
        manifest = json.loads((self.out / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual([p["url"] for p in manifest["pages"]], ["https://docs.example.com/new"])

    def test_incomplete_pagination_is_not_reported_as_success(self):
        client = FakeClient([job("completed", [doc("https://docs.example.com/")], next_url="https://api.example/next")])
        with self.assertRaises(crawl_docs.CrawlDocsError):
            run_crawl(self.args(), client, sleep=lambda _: None)


class RetryTests(unittest.TestCase):
    def test_policy(self):
        def err(code):
            exc = RuntimeError("boom")
            exc.status_code = code
            return exc

        self.assertTrue(crawl_docs.is_retryable(err(429), idempotent=False))
        self.assertFalse(crawl_docs.is_retryable(err(500), idempotent=False))  # avoid duplicate jobs
        self.assertTrue(crawl_docs.is_retryable(err(500), idempotent=True))
        self.assertFalse(crawl_docs.is_retryable(err(401), idempotent=True))

    def test_retries_then_succeeds(self):
        attempts = []

        def flaky():
            attempts.append(1)
            if len(attempts) < 3:
                exc = RuntimeError("rate limited")
                exc.status_code = 429
                raise exc
            return "ok"

        result = crawl_docs.call_with_retries(
            flaky, idempotent=True, max_retries=5, sleep=lambda _: None, description="test"
        )
        self.assertEqual(result, "ok")
        self.assertEqual(len(attempts), 3)


if __name__ == "__main__":
    unittest.main()
