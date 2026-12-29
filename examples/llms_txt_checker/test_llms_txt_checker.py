"""Offline tests for the /llms.txt consistency checker.

Nothing here touches the network or needs an API key: the Map client and the
/llms.txt fetch are both replaced by small fakes, so the tests cover the parser,
URL normalisation, the diff and the CLI without spending credits.

    python -m unittest -v test_llms_txt_checker
"""

import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest import mock

import llms_txt_checker as checker


class FakeLink:
    def __init__(self, url):
        self.url = url


class FakeMapResult:
    def __init__(self, links):
        self.links = links


class FakeClient:
    """Stands in for the Firecrawl SDK client."""

    def __init__(self, urls=None, error=None):
        self.urls = list(urls or [])
        self.error = error
        self.calls = []

    def map(self, url, **kwargs):
        self.calls.append((url, kwargs))
        if self.error is not None:
            raise self.error
        return FakeMapResult([FakeLink(item) for item in self.urls])


def fetcher_for(text=None, error=None):
    def fetch(url, timeout=checker.DEFAULT_TIMEOUT_SECONDS):
        if error is not None:
            raise error
        return text or ""

    return fetch


LLMS_TEXT = """# Example docs

- [Getting started](https://docs.example.com/start): install and run
- [Guides](https://docs.example.com/guides/)
- [API](https://docs.example.com/api)
"""


class NormalizeUrlTests(unittest.TestCase):
    def test_drops_scheme_www_trailing_slash_and_fragment(self):
        for url in (
            "https://docs.example.com/start",
            "http://docs.example.com/start",
            "https://www.docs.example.com/start",
            "https://docs.example.com/start/",
            "https://docs.example.com/start#install",
            "https://docs.example.com/start?utm_source=readme",
            "HTTPS://DOCS.Example.COM/start",
            "https://docs.example.com:443/start",
        ):
            with self.subTest(url=url):
                self.assertEqual(checker.normalize_url(url), "docs.example.com/start")

    def test_keeps_the_path_case(self):
        self.assertEqual(
            checker.normalize_url("https://example.com/API"),
            "example.com/API",
        )
        self.assertNotEqual(
            checker.normalize_url("https://example.com/API"),
            checker.normalize_url("https://example.com/api"),
        )

    def test_keeps_a_non_default_port(self):
        self.assertEqual(
            checker.normalize_url("http://localhost:3002/docs"),
            "localhost:3002/docs",
        )

    def test_treats_a_bare_host_as_its_root(self):
        self.assertEqual(checker.normalize_url("https://example.com"), "example.com/")
        self.assertEqual(checker.normalize_url("https://example.com/"), "example.com/")

    def test_returns_none_for_things_that_are_not_urls(self):
        for value in ("", "   ", "/start", "start", "mailto:docs@example.com"):
            with self.subTest(value=value):
                self.assertIsNone(checker.normalize_url(value))

    def test_accepts_a_scheme_relative_url(self):
        self.assertEqual(
            checker.normalize_url("//docs.example.com/start"), "docs.example.com/start"
        )


class ParseLlmsTxtTests(unittest.TestCase):
    def test_reads_markdown_links_with_titles_and_descriptions(self):
        links = checker.parse_llms_txt(LLMS_TEXT)
        self.assertEqual(
            [link.key for link in links],
            ["docs.example.com/start", "docs.example.com/guides", "docs.example.com/api"],
        )
        self.assertEqual(links[0].title, "Getting started")
        self.assertEqual(links[0].line, 3)

    def test_reads_bare_urls(self):
        links = checker.parse_llms_txt("Docs live at https://docs.example.com/api.\n")
        self.assertEqual([link.url for link in links], ["https://docs.example.com/api"])

    def test_does_not_count_a_markdown_target_twice(self):
        links = checker.parse_llms_txt("- [API](https://docs.example.com/api)\n")
        self.assertEqual(len(links), 1)

    def test_reads_an_optional_link_title(self):
        links = checker.parse_llms_txt(
            '- [API](https://docs.example.com/api "the API reference")\n'
        )
        self.assertEqual(links[0].url, "https://docs.example.com/api")
        self.assertEqual(links[0].title, "API")

    def test_does_not_count_an_image_as_a_page(self):
        text = "![logo](https://docs.example.com/logo.png)\n"
        self.assertEqual(checker.parse_llms_txt(text), [])

    def test_reads_single_quoted_and_parenthesised_link_titles(self):
        links = checker.parse_llms_txt(
            "- [API](https://docs.example.com/api 'the API')\n"
            "- [Guides](https://docs.example.com/guides (the guides))\n"
        )
        self.assertEqual(
            [link.url for link in links],
            ["https://docs.example.com/api", "https://docs.example.com/guides"],
        )

    def test_strips_sentence_punctuation_after_a_bare_url(self):
        links = checker.parse_llms_txt(
            "See https://docs.example.com/api! Is it in https://docs.example.com/guides?\n"
        )
        self.assertEqual(
            [link.key for link in links],
            ["docs.example.com/api", "docs.example.com/guides"],
        )

    def test_skips_fenced_code_blocks(self):
        text = "```\n- [Example](https://docs.example.com/example)\n```\n- [Real](https://docs.example.com/real)\n"
        links = checker.parse_llms_txt(text)
        self.assertEqual([link.key for link in links], ["docs.example.com/real"])

    def test_keeps_duplicates_with_their_line_numbers(self):
        text = (
            "- [API](https://docs.example.com/api)\n"
            "- [API again](https://www.docs.example.com/api/)\n"
        )
        links = checker.parse_llms_txt(text)
        self.assertEqual(len(links), 2)
        self.assertEqual([link.line for link in links], [1, 2])

    def test_ignores_lines_without_links(self):
        self.assertEqual(checker.parse_llms_txt("# Title\n\nSome prose.\n"), [])


class BuildReportTests(unittest.TestCase):
    def report(self, map_urls, llms_text=LLMS_TEXT):
        return checker.build_report(
            base_url="https://docs.example.com",
            llms_url="https://docs.example.com/llms.txt",
            map_urls=map_urls,
            llms_links=checker.parse_llms_txt(llms_text),
        )

    def test_reports_a_consistent_site(self):
        report = self.report(
            [
                "https://docs.example.com/start",
                "https://docs.example.com/guides",
                "https://docs.example.com/api",
            ]
        )
        self.assertTrue(report.consistent)
        self.assertEqual(report.missing_from_llms, [])
        self.assertEqual(report.not_in_map, [])
        self.assertEqual(report.duplicates, [])

    def test_reports_pages_map_found_that_the_file_omits(self):
        report = self.report(
            [
                "https://docs.example.com/start",
                "https://docs.example.com/guides",
                "https://docs.example.com/api",
                "https://docs.example.com/changelog",
            ]
        )
        self.assertFalse(report.consistent)
        self.assertEqual(
            report.missing_from_llms, ["https://docs.example.com/changelog"]
        )

    def test_reports_entries_map_cannot_find(self):
        report = self.report(["https://docs.example.com/start"])
        # Sorted by normalised URL, and each entry keeps the spelling the file
        # used, so the reader can find it in the file.
        self.assertEqual(
            [entry["url"] for entry in report.not_in_map],
            ["https://docs.example.com/api", "https://docs.example.com/guides/"],
        )
        self.assertEqual([entry["line"] for entry in report.not_in_map], [5, 4])

    def test_reports_duplicate_entries(self):
        text = "- [API](https://docs.example.com/api)\n- [API](https://docs.example.com/api/)\n"
        report = self.report(["https://docs.example.com/api"], llms_text=text)
        self.assertEqual(len(report.duplicates), 1)
        self.assertEqual(report.duplicates[0]["lines"], [1, 2])
        self.assertFalse(report.consistent)

    def test_deduplicates_the_map_result(self):
        report = self.report(
            [
                "https://docs.example.com/start",
                "https://docs.example.com/start/",
                "https://docs.example.com/guides",
                "https://docs.example.com/api",
            ]
        )
        self.assertEqual(report.map_checked, 3)
        self.assertTrue(report.consistent)

    def test_a_missing_file_is_not_consistent(self):
        report = checker.build_report(
            base_url="https://docs.example.com",
            llms_url="https://docs.example.com/llms.txt",
            map_urls=["https://docs.example.com/start"],
            llms_links=[],
            llms_found=False,
        )
        self.assertFalse(report.consistent)
        self.assertEqual(
            report.missing_from_llms, ["https://docs.example.com/start"]
        )
        self.assertIn("No `https://docs.example.com/llms.txt` was found", report.to_markdown())

    def test_json_shape_is_stable(self):
        payload = self.report(["https://docs.example.com/start"]).to_dict()
        self.assertEqual(
            sorted(payload),
            [
                "base_url",
                "consistent",
                "duplicates",
                "llms_entries",
                "llms_found",
                "llms_url",
                "map_urls",
                "missing_from_llms",
                "not_in_map",
            ],
        )
        json.dumps(payload)  # must be serialisable

    def test_markdown_summary_lists_every_category(self):
        summary = self.report(["https://docs.example.com/start"]).to_markdown()
        self.assertIn("## Missing from /llms.txt (0)", summary)
        self.assertIn("## Listed but not found by Map (2)", summary)
        self.assertIn("## Listed more than once (0)", summary)


class DiscoverMapUrlsTests(unittest.TestCase):
    def test_reads_urls_from_sdk_objects(self):
        client = FakeClient(["https://docs.example.com/a", "https://docs.example.com/b"])
        urls = checker.discover_map_urls("https://docs.example.com", client)
        self.assertEqual(
            urls, ["https://docs.example.com/a", "https://docs.example.com/b"]
        )
        self.assertEqual(client.calls[0][1]["limit"], checker.DEFAULT_MAP_LIMIT)

    def test_reads_urls_from_a_mapping_result(self):
        client = mock.Mock()
        client.map.return_value = {"links": [{"url": "https://docs.example.com/a"}]}
        self.assertEqual(
            checker.discover_map_urls("https://docs.example.com", client),
            ["https://docs.example.com/a"],
        )

    def test_filters_by_include_path(self):
        client = FakeClient(
            [
                "https://docs.example.com/guides/one",
                "https://docs.example.com/blog/two",
                "https://docs.example.com/guides",
            ]
        )
        urls = checker.discover_map_urls(
            "https://docs.example.com", client, include_paths=["/guides"]
        )
        self.assertEqual(
            urls,
            ["https://docs.example.com/guides/one", "https://docs.example.com/guides"],
        )

    def test_a_failing_map_call_becomes_a_check_error(self):
        client = FakeClient(error=RuntimeError("402 no credits"))
        with self.assertRaises(checker.CheckError):
            checker.discover_map_urls("https://docs.example.com", client)


class RunCheckTests(unittest.TestCase):
    def test_compares_map_against_the_file(self):
        client = FakeClient(
            ["https://docs.example.com/start", "https://docs.example.com/changelog"]
        )
        report = checker.run_check(
            "https://docs.example.com", client, fetcher=fetcher_for(LLMS_TEXT)
        )
        self.assertEqual(
            report.missing_from_llms, ["https://docs.example.com/changelog"]
        )

    def test_a_missing_file_is_reported_rather_than_raised(self):
        client = FakeClient(["https://docs.example.com/start"])
        report = checker.run_check(
            "https://docs.example.com",
            client,
            fetcher=fetcher_for(error=checker.MissingDocument("404")),
        )
        self.assertFalse(report.llms_found)
        self.assertEqual(report.missing_from_llms, ["https://docs.example.com/start"])

    def test_defaults_the_llms_url_to_the_site_root(self):
        client = FakeClient(["https://docs.example.com/start"])
        seen = []

        def fetch(url, timeout=checker.DEFAULT_TIMEOUT_SECONDS):
            seen.append(url)
            return LLMS_TEXT

        checker.run_check("https://docs.example.com/docs", client, fetcher=fetch)
        self.assertEqual(seen, ["https://docs.example.com/llms.txt"])

    def test_honours_an_explicit_llms_url(self):
        client = FakeClient(["https://docs.example.com/start"])
        seen = []

        def fetch(url, timeout=checker.DEFAULT_TIMEOUT_SECONDS):
            seen.append(url)
            return LLMS_TEXT

        checker.run_check(
            "https://docs.example.com",
            client,
            llms_url="https://docs.example.com/llms-full.txt",
            fetcher=fetch,
        )
        self.assertEqual(seen, ["https://docs.example.com/llms-full.txt"])

    def test_include_path_narrows_both_sides(self):
        # /blog is outside the prefix, so it must not be reported as stale.
        client = FakeClient(["https://docs.example.com/guides/one"])
        text = (
            "- [One](https://docs.example.com/guides/one)\n"
            "- [Blog](https://docs.example.com/blog/two)\n"
        )
        report = checker.run_check(
            "https://docs.example.com",
            client,
            include_paths=["/guides"],
            fetcher=fetcher_for(text),
        )
        self.assertEqual(report.not_in_map, [])
        self.assertEqual(report.missing_from_llms, [])
        self.assertEqual(report.llms_entries, 1)

    def test_a_fetch_failure_is_an_error_not_a_report(self):
        client = FakeClient(["https://docs.example.com/start"])
        with self.assertRaises(checker.CheckError):
            checker.run_check(
                "https://docs.example.com",
                client,
                fetcher=fetcher_for(error=checker.CheckError("HTTP 500")),
            )


class HttpFetchTests(unittest.TestCase):
    class FakeResponse:
        def __init__(self, body, charset="utf-8"):
            self.body = body
            self.headers = mock.Mock()
            self.headers.get_content_charset.return_value = charset

        def read(self, size=-1):
            return self.body[:size] if size >= 0 else self.body

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    def test_reads_a_document(self):
        with mock.patch(
            "urllib.request.urlopen", return_value=self.FakeResponse(b"- [A](https://a.test/x)")
        ):
            self.assertEqual(
                checker.http_fetch("https://a.test/llms.txt"), "- [A](https://a.test/x)"
            )

    def test_a_404_means_the_site_has_no_file(self):
        error = checker.urllib.error.HTTPError("https://a.test/llms.txt", 404, "Not Found", {}, None)
        with mock.patch("urllib.request.urlopen", side_effect=error):
            with self.assertRaises(checker.MissingDocument):
                checker.http_fetch("https://a.test/llms.txt")

    def test_other_statuses_are_errors(self):
        error = checker.urllib.error.HTTPError("https://a.test/llms.txt", 500, "Boom", {}, None)
        with mock.patch("urllib.request.urlopen", side_effect=error):
            with self.assertRaises(checker.CheckError):
                checker.http_fetch("https://a.test/llms.txt")

    def test_a_socket_timeout_is_an_error_not_a_crash(self):
        with mock.patch("urllib.request.urlopen", side_effect=TimeoutError("timed out")):
            with self.assertRaises(checker.CheckError):
                checker.http_fetch("https://a.test/llms.txt")

    def test_refuses_an_oversized_document(self):
        body = b"x" * (checker.MAX_LLMS_TXT_BYTES + 10)
        with mock.patch("urllib.request.urlopen", return_value=self.FakeResponse(body)):
            with self.assertRaises(checker.CheckError):
                checker.http_fetch("https://a.test/llms.txt")


class CliTests(unittest.TestCase):
    def run_cli(self, argv, client=None, fetcher=None):
        stdout = io.StringIO()
        with redirect_stdout(stdout):
            code = checker.main(
                argv,
                client=client or FakeClient(["https://docs.example.com/start"]),
                fetcher=fetcher or fetcher_for(LLMS_TEXT),
            )
        return code, stdout.getvalue()

    def test_prints_a_markdown_summary(self):
        code, output = self.run_cli(["--base-url", "https://docs.example.com"])
        self.assertEqual(code, checker.EXIT_OK)
        self.assertIn("# /llms.txt check for https://docs.example.com", output)
        self.assertIn("Map returned 1 URL(s)", output)

    def test_prints_json_on_request(self):
        client = FakeClient(
            [
                "https://docs.example.com/start",
                "https://docs.example.com/guides",
                "https://docs.example.com/api",
            ]
        )
        code, output = self.run_cli(
            ["--base-url", "https://docs.example.com", "--format", "json"],
            client=client,
        )
        self.assertEqual(code, checker.EXIT_OK)
        payload = json.loads(output)
        self.assertTrue(payload["consistent"])
        self.assertEqual(payload["map_urls"], 3)
        self.assertEqual(payload["llms_entries"], 3)

    def test_fail_on_any_exits_non_zero(self):
        client = FakeClient(
            ["https://docs.example.com/start", "https://docs.example.com/changelog"]
        )
        code, _ = self.run_cli(
            ["--base-url", "https://docs.example.com", "--fail-on", "any"], client=client
        )
        self.assertEqual(code, checker.EXIT_INCONSISTENT)

    def test_fail_on_missing_ignores_a_stale_entry(self):
        client = FakeClient(["https://docs.example.com/start"])
        code, _ = self.run_cli(
            ["--base-url", "https://docs.example.com", "--fail-on", "missing"],
            client=client,
        )
        self.assertEqual(code, checker.EXIT_OK)

    def test_fail_on_stale_ignores_a_missing_page(self):
        # Every listed URL is still reachable, so only a new page is unlisted.
        client = FakeClient(
            [
                "https://docs.example.com/start",
                "https://docs.example.com/guides",
                "https://docs.example.com/api",
                "https://docs.example.com/changelog",
            ]
        )
        code, _ = self.run_cli(
            ["--base-url", "https://docs.example.com", "--fail-on", "stale"],
            client=client,
        )
        self.assertEqual(code, checker.EXIT_OK)

    def test_writes_the_report_to_a_file(self):
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "report.md")
            code, output = self.run_cli(
                ["--base-url", "https://docs.example.com", "--out", path]
            )
            self.assertEqual(code, checker.EXIT_OK)
            self.assertEqual(output, "")
            with open(path, encoding="utf-8") as handle:
                self.assertIn("/llms.txt check", handle.read())

    def test_a_check_error_exits_two_with_a_message(self):
        stderr = io.StringIO()
        with redirect_stdout(io.StringIO()):
            with mock.patch("sys.stderr", stderr):
                code = checker.main(
                    ["--base-url", "https://docs.example.com"],
                    client=FakeClient(error=RuntimeError("402 no credits")),
                    fetcher=fetcher_for(LLMS_TEXT),
                )
        self.assertEqual(code, checker.EXIT_ERROR)
        self.assertIn("error:", stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
