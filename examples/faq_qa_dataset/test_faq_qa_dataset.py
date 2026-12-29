"""Offline tests for the help-center FAQ to Q&A JSONL example.

No API key, network or credits are needed: the client is faked or replaced by
the bundled sample pages, and every test writes into a temporary directory.

Run with:  python -m unittest -v test_faq_qa_dataset
"""

from __future__ import annotations

import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

import faq_qa_dataset as faq


class FakeLink:
    def __init__(self, url):
        self.url = url


class FakeMapResult:
    def __init__(self, links):
        self.links = links


class FakeDocument:
    def __init__(self, url, payload):
        self.url = url
        self.json = payload


class FakeJob:
    def __init__(self, data=None, status="completed"):
        self.data = data if data is not None else []
        self.status = status


class FakeClient:
    """Stands in for the Firecrawl SDK client; records every call."""

    def __init__(self, links=None, documents=None, map_error=None):
        self.links = list(links or [])
        self.documents = list(documents or [])
        self.map_error = map_error
        self.map_calls = []
        self.batch_calls = []

    def map(self, url, **kwargs):
        self.map_calls.append((url, kwargs))
        if self.map_error is not None:
            raise self.map_error
        return FakeMapResult(self.links)

    def batch_scrape(self, urls, **kwargs):
        self.batch_calls.append((list(urls), kwargs))
        return FakeJob(self.documents)


def payload(*pairs):
    return {"pairs": list(pairs)}


class NormalizeTests(unittest.TestCase):
    def test_normalizes_case_whitespace_and_trailing_punctuation(self):
        variants = [
            "How do I reset my password?",
            "  how do i   reset my password ",
            "HOW DO I RESET MY PASSWORD",
            "How do I reset my password...",
        ]
        for question in variants:
            with self.subTest(question=question):
                self.assertEqual(faq.normalize_question(question), "how do i reset my password")

    def test_hash_is_stable_for_normalized_variants(self):
        self.assertEqual(
            faq.question_hash("How do I reset my password?"),
            faq.question_hash("  how do i reset my password  "),
        )
        self.assertEqual(len(faq.question_hash("How do I reset my password?")), 64)

    def test_different_questions_hash_differently(self):
        self.assertNotEqual(
            faq.question_hash("How do I update my payment method?"),
            faq.question_hash("How do I download an invoice?"),
        )


class UrlTests(unittest.TestCase):
    def test_accepts_pages_and_rejects_assets_and_other_schemes(self):
        self.assertTrue(faq.is_page_url("https://help.example.com/billing"))
        self.assertTrue(faq.is_page_url("http://help.example.com/faq/what-is-this"))
        for url in (
            "https://help.example.com/logo.png",
            "https://help.example.com/guide.pdf",
            "ftp://help.example.com/billing",
            "mailto:support@example.com",
            "not a url",
        ):
            with self.subTest(url=url):
                self.assertFalse(faq.is_page_url(url))

    def test_discover_filters_dedups_and_respects_the_limit(self):
        client = FakeClient(
            links=[
                FakeLink("https://help.example.com/billing"),
                FakeLink("https://help.example.com/logo.png"),
                FakeLink("https://help.example.com/billing/"),
                FakeLink("https://help.example.com/account"),
                "https://help.example.com/integrations",
            ]
        )
        urls = faq.discover_urls(client, "https://help.example.com", limit=2)
        self.assertEqual(
            urls,
            [
                "https://help.example.com/billing",
                "https://help.example.com/account",
            ],
        )
        self.assertEqual(
            client.map_calls,
            [("https://help.example.com", {"limit": 2, "sitemap": "include"})],
        )

    def test_discover_accepts_string_and_mapping_links(self):
        client = FakeClient(
            links=[
                "https://help.example.com/a",
                {"url": "https://help.example.com/b"},
            ]
        )
        self.assertEqual(
            faq.discover_urls(client, "https://help.example.com", limit=10),
            ["https://help.example.com/a", "https://help.example.com/b"],
        )

    def test_discover_rejects_bad_limit_and_missing_links(self):
        client = FakeClient()
        with self.assertRaises(faq.PipelineError):
            faq.discover_urls(client, "https://help.example.com", limit=0)

        client = FakeClient(links=None)
        client.map = lambda url, **kwargs: FakeMapResult(None)
        with self.assertRaises(faq.PipelineError):
            faq.discover_urls(client, "https://help.example.com", limit=1)


class ExtractTests(unittest.TestCase):
    def test_reads_pairs_from_the_mapping_or_a_bare_list(self):
        self.assertEqual(faq.extract_pairs({"pairs": [{"question": "q", "answer": "a"}]}), [
            {"question": "q", "answer": "a"}
        ])
        self.assertEqual(faq.extract_pairs([{"question": "q", "answer": "a"}]), [
            {"question": "q", "answer": "a"}
        ])

    def test_returns_none_for_missing_or_malformed_pairs(self):
        for value in (None, "no", {}, {"pairs": "no"}, {"pairs": None}, 42):
            with self.subTest(value=value):
                self.assertIsNone(faq.extract_pairs(value))


class ValidatePairTests(unittest.TestCase):
    URL = "https://help.example.com/billing"

    def test_keeps_a_valid_pair_and_attaches_the_source_url(self):
        pair, reason = faq.validate_pair(
            {
                "question": "  How do I update my   payment method? ",
                "answer": "Open Settings > Billing, choose Update payment method.",
            },
            self.URL,
        )
        self.assertIsNone(reason)
        self.assertEqual(pair.question, "How do I update my payment method?")
        self.assertEqual(
            pair.answer,
            "Open Settings > Billing, choose Update payment method.",
        )
        self.assertEqual(pair.source_url, self.URL)

    def test_rejects_empty_or_non_string_fields(self):
        cases = [
            ("not an object", "not_an_object"),
            ({"question": "   ", "answer": "A long enough answer for the pair."}, "empty_question"),
            ({"question": "A long enough question?", "answer": ""}, "empty_answer"),
            ({"question": ["not", "text"], "answer": "A long enough answer for the pair."}, "empty_question"),
            ({"question": "A long enough question?", "answer": None}, "empty_answer"),
        ]
        for raw, expected in cases:
            with self.subTest(raw=raw):
                pair, reason = faq.validate_pair(raw, self.URL)
                self.assertIsNone(pair)
                self.assertEqual(reason, expected)

    def test_rejects_short_text_at_the_configured_boundary(self):
        pair, reason = faq.validate_pair(
            {"question": "Help?", "answer": "A long enough answer for the pair."},
            self.URL,
        )
        self.assertIsNone(pair)
        self.assertEqual(reason, "question_too_short")

        pair, reason = faq.validate_pair(
            {"question": "A long enough question?", "answer": "Too short"},
            self.URL,
        )
        self.assertIsNone(pair)
        self.assertEqual(reason, "answer_too_short")

        pair, reason = faq.validate_pair(
            {"question": "12345678", "answer": "12345678901234567890"},
            self.URL,
            min_question_chars=8,
            min_answer_chars=20,
        )
        self.assertIsNotNone(pair)
        self.assertIsNone(reason)

    def test_rejects_a_missing_or_non_http_source_url(self):
        raw = {"question": "A long enough question?", "answer": "A long enough answer for the pair."}
        for url in ("", "   ", "file:///tmp/page.html", "example.com/help"):
            with self.subTest(url=url):
                pair, reason = faq.validate_pair(raw, url)
                self.assertIsNone(pair)
                self.assertEqual(reason, "missing_source_url")


class BuildDatasetTests(unittest.TestCase):
    def test_validates_deduplicates_and_counts_every_pair(self):
        pages = [
            (
                "https://help.example.com/billing",
                payload(
                    {
                        "question": "How do I update my payment method?",
                        "answer": "Open Settings > Billing and save the new card.",
                    },
                    {
                        "question": "how do i update my payment method",
                        "answer": "Same question with different case and punctuation.",
                    },
                    {"question": "Help?", "answer": "A long enough answer for the pair."},
                    {"question": "A long enough question?", "answer": ""},
                ),
            ),
            (
                "https://help.example.com/account",
                [
                    {
                        "question": "How do I reset my password?",
                        "answer": "Use the Forgot password link on the sign-in page.",
                    },
                    "not an object",
                ],
            ),
            ("https://help.example.com/empty", {"pairs": []}),
            ("https://help.example.com/no-schema", {"unrelated": True}),
        ]
        rows, report = faq.build_dataset(pages)

        self.assertEqual(
            rows,
            [
                {
                    "question": "How do I update my payment method?",
                    "answer": "Open Settings > Billing and save the new card.",
                    "source_url": "https://help.example.com/billing",
                },
                {
                    "question": "How do I reset my password?",
                    "answer": "Use the Forgot password link on the sign-in page.",
                    "source_url": "https://help.example.com/account",
                },
            ],
        )
        self.assertEqual(report["pages_scraped"], 4)
        self.assertEqual(report["pages_without_pairs"], 1)
        self.assertEqual(report["pairs_extracted"], 6)
        self.assertEqual(report["kept"], 2)
        self.assertEqual(report["rejected"], 3)
        self.assertEqual(report["duplicates"], 1)
        self.assertEqual(
            report["rejection_reasons"],
            {
                "empty_answer": 1,
                "not_an_object": 1,
                "question_too_short": 1,
            },
        )

    def test_duplicate_across_pages_keeps_the_first_source_url(self):
        pages = [
            (
                "https://help.example.com/one",
                payload(
                    {
                        "question": "How do I export my data?",
                        "answer": "Open Settings > Export and choose a CSV file.",
                    }
                ),
            ),
            (
                "https://help.example.com/two",
                payload(
                    {
                        "question": "  HOW DO I EXPORT MY DATA? ",
                        "answer": "A different answer for the same question.",
                    }
                ),
            ),
        ]
        rows, report = faq.build_dataset(pages)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["source_url"], "https://help.example.com/one")
        self.assertEqual(report["duplicates"], 1)

    def test_custom_minimum_lengths_apply(self):
        pages = [
            (
                "https://help.example.com/faq",
                payload({"question": "Why?", "answer": "Because."}),
            )
        ]
        rows, report = faq.build_dataset(
            pages,
            min_question_chars=3,
            min_answer_chars=5,
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(report["kept"], 1)

        rows, report = faq.build_dataset(
            pages,
            min_question_chars=10,
            min_answer_chars=1,
        )
        self.assertEqual(rows, [])
        self.assertEqual(report["rejection_reasons"], {"question_too_short": 1})


class OutputAndPipelineTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.root = Path(self.tempdir.name)

    def test_write_outputs_creates_valid_jsonl_and_report(self):
        out = self.root / "nested" / "qa_dataset.jsonl"
        report_path = self.root / "nested" / "validation_report.json"
        rows = [
            {
                "question": "How do I reset my password?",
                "answer": "Use the Forgot password link.",
                "source_url": "https://help.example.com/account",
            }
        ]
        report = {"kept": 1, "rejected": 0, "duplicates": 0}
        faq.write_outputs(rows, report, out, report_path)

        lines = out.read_text(encoding="utf-8").splitlines()
        self.assertEqual(len(lines), 1)
        self.assertEqual(json.loads(lines[0]), rows[0])
        self.assertEqual(json.loads(report_path.read_text(encoding="utf-8")), report)

    def test_write_outputs_creates_an_empty_dataset_when_no_rows_kept(self):
        out = self.root / "qa_dataset.jsonl"
        report_path = self.root / "validation_report.json"
        faq.write_outputs([], {"kept": 0}, out, report_path)
        self.assertTrue(out.exists())
        self.assertEqual(out.read_text(encoding="utf-8"), "")

    def test_run_pipeline_maps_scrapes_validates_and_writes(self):
        client = FakeClient(
            links=[
                FakeLink("https://help.example.com/billing"),
                FakeLink("https://help.example.com/account"),
            ],
            documents=[
                FakeDocument(
                    "https://help.example.com/billing",
                    payload(
                        {
                            "question": "How do I update my payment method?",
                            "answer": "Open Settings > Billing and save the new card.",
                        },
                        {
                            "question": "How do I update my payment method?",
                            "answer": "This duplicate repeats the same question.",
                        },
                    ),
                ),
                FakeDocument(
                    "https://help.example.com/account",
                    [
                        {
                            "question": "How do I reset my password?",
                            "answer": "Use the Forgot password link on the sign-in page.",
                        }
                    ],
                ),
            ],
        )
        out = self.root / "qa_dataset.jsonl"
        report_path = self.root / "validation_report.json"
        stdout = io.StringIO()
        exit_code = faq.run_pipeline(
            client,
            "https://help.example.com",
            limit=5,
            output_path=out,
            report_path=report_path,
            out=lambda message: print(message, file=stdout),
        )

        self.assertEqual(exit_code, 0)
        self.assertEqual(
            client.map_calls,
            [("https://help.example.com", {"limit": 5, "sitemap": "include"})],
        )
        self.assertEqual(len(client.batch_calls), 1)
        urls, kwargs = client.batch_calls[0]
        self.assertEqual(
            urls,
            [
                "https://help.example.com/billing",
                "https://help.example.com/account",
            ],
        )
        self.assertEqual(kwargs["formats"][0]["type"], "json")
        self.assertEqual(kwargs["formats"][0]["schema"], faq.FAQ_SCHEMA)
        self.assertTrue(kwargs["only_main_content"])

        rows = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["question"], "How do I update my payment method?")
        self.assertEqual(rows[1]["question"], "How do I reset my password?")
        report = json.loads(report_path.read_text(encoding="utf-8"))
        self.assertEqual(report["pages_mapped"], 2)
        self.assertEqual(report["pages_scraped"], 2)
        self.assertEqual(report["pairs_extracted"], 3)
        self.assertEqual(report["kept"], 2)
        self.assertEqual(report["duplicates"], 1)
        output = stdout.getvalue()
        self.assertIn("pages: 2 mapped, 2 scraped, 0 without Q&A pairs", output)
        self.assertIn("pairs: 3 extracted, 2 kept, 0 rejected, 1 duplicates", output)
        self.assertIn(f"wrote 2 rows to {out}", output)

    def test_scrape_pages_raises_when_the_batch_fails(self):
        client = FakeClient()
        client.batch_scrape = lambda urls, **kwargs: FakeJob(status="failed")
        with self.assertRaises(faq.PipelineError):
            faq.scrape_faq_pages(client, ["https://help.example.com/billing"])

    def test_scrape_pages_skips_the_api_call_with_no_urls(self):
        client = FakeClient()
        self.assertEqual(faq.scrape_faq_pages(client, []), [])
        self.assertEqual(client.batch_calls, [])


class MockAndCliTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.root = Path(self.tempdir.name)
        self.out = self.root / "qa_dataset.jsonl"
        self.report = self.root / "validation_report.json"

    def run_cli(self, argv):
        stdout = io.StringIO()
        stderr = io.StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            code = faq.main(argv)
        return code, stdout.getvalue(), stderr.getvalue()

    def test_mock_mode_runs_the_pipeline_without_an_api_key(self):
        with mock.patch.dict(os.environ, {"FIRECRAWL_API_KEY": ""}):
            code, stdout, stderr = self.run_cli(
                ["--mock", "--output", str(self.out), "--report", str(self.report)]
            )

        self.assertEqual(code, 0, stderr)
        self.assertEqual(stderr, "")
        rows = [json.loads(line) for line in self.out.read_text(encoding="utf-8").splitlines()]
        self.assertEqual(
            rows,
            [
                {
                    "question": "How do I update my payment method?",
                    "answer": "Open Settings > Billing, choose Update payment method, and save the new card.",
                    "source_url": "https://example.com/help/billing",
                },
                {
                    "question": "How do I download an invoice?",
                    "answer": "Go to Settings > Billing > Invoices, pick the month, and choose Download PDF.",
                    "source_url": "https://example.com/help/billing",
                },
                {
                    "question": "How do I reset my password?",
                    "answer": "Choose Forgot password on the sign-in page and follow the email link.",
                    "source_url": "https://example.com/help/account",
                },
                {
                    "question": "Which integrations are available?",
                    "answer": "Open Settings > Integrations to see Slack, GitHub, and webhook options.",
                    "source_url": "https://example.com/help/integrations",
                },
            ],
        )
        report = json.loads(self.report.read_text(encoding="utf-8"))
        self.assertEqual(report["pages_mapped"], 3)
        self.assertEqual(report["pages_scraped"], 3)
        self.assertEqual(report["pages_without_pairs"], 0)
        self.assertEqual(report["pairs_extracted"], 9)
        self.assertEqual(report["kept"], 4)
        self.assertEqual(report["rejected"], 2)
        self.assertEqual(report["duplicates"], 3)
        self.assertEqual(
            report["rejection_reasons"],
            {"empty_answer": 1, "question_too_short": 1},
        )
        self.assertIn("pages: 3 mapped, 3 scraped, 0 without Q&A pairs", stdout)
        self.assertIn("pairs: 9 extracted, 4 kept, 2 rejected, 3 duplicates", stdout)
        self.assertIn("rejections: empty_answer=1, question_too_short=1", stdout)
        self.assertIn(f"wrote 4 rows to {self.out}", stdout)
        self.assertIn(f"wrote report to {self.report}", stdout)

    def test_mock_mode_limit_caps_mapped_pages(self):
        code, _, stderr = self.run_cli(
            [
                "--mock",
                "--limit",
                "2",
                "--output",
                str(self.out),
                "--report",
                str(self.report),
            ]
        )
        self.assertEqual(code, 0, stderr)
        report = json.loads(self.report.read_text(encoding="utf-8"))
        self.assertEqual(report["pages_mapped"], 2)
        rows = [json.loads(line) for line in self.out.read_text(encoding="utf-8").splitlines()]
        self.assertEqual(
            [row["source_url"] for row in rows],
            [
                "https://example.com/help/billing",
                "https://example.com/help/billing",
                "https://example.com/help/account",
            ],
        )

    def test_cli_requires_url_or_mock(self):
        code, _, stderr = self.run_cli([])
        self.assertEqual(code, 2)
        self.assertIn("--url is required unless --mock is set", stderr)

    def test_cli_requires_an_api_key_in_live_mode(self):
        with mock.patch.dict(os.environ, {"FIRECRAWL_API_KEY": ""}):
            code, _, stderr = self.run_cli(["--url", "https://help.example.com"])
        self.assertEqual(code, 2)
        self.assertIn("set FIRECRAWL_API_KEY", stderr)

    def test_cli_rejects_non_positive_limit(self):
        code, _, stderr = self.run_cli(
            ["--mock", "--limit", "0", "--output", str(self.out), "--report", str(self.report)]
        )
        self.assertEqual(code, 2)
        self.assertIn("--limit must be positive", stderr)

    def test_mock_client_loads_the_bundled_sample_pages(self):
        client = faq.MockClient()
        self.assertEqual(client.base_url, "https://example.com/help")
        mapped = client.map("https://example.com/help", limit=2)
        self.assertEqual(
            [link.url for link in mapped.links],
            ["https://example.com/help/billing", "https://example.com/help/account"],
        )
        job = client.batch_scrape(["https://example.com/help/billing", "https://example.com/missing"])
        self.assertEqual(job.status, "completed")
        self.assertEqual(len(job.data), 1)
        self.assertEqual(job.data[0].url, "https://example.com/help/billing")


if __name__ == "__main__":
    unittest.main()
