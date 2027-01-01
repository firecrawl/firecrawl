"""Offline fixtures for the parser, comparison and command-line interface."""

import io
import json
import re
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from types import SimpleNamespace
from unittest.mock import Mock, patch

import httpx

import main


SITE = "https://docs.example.org"
LLMS_TXT = """\
# Example docs

- [Start](/docs/start/)
- [Getting started](http://www.docs.example.org/docs/start?lang=en#install)
- [Old guide][old]

[old]: /docs/old
"""
MAP_URLS = [f"{SITE}/docs/start", f"{SITE}/docs/api"]
EXPECTED = {
    "map_count": 2,
    "llms_txt_count": 2,
    "missing_from_llms_txt": [f"{SITE}/docs/api"],
    "not_found_by_map": [f"{SITE}/docs/old"],
    "duplicates": {f"{SITE}/docs/start": 2},
}


class LinkTests(unittest.TestCase):
    def test_markdown_destinations_relative_to_root_file(self):
        text = """
> [Intro](docs/intro_(v2) "Read this")
[API][ref] <https://docs.example.org/docs/cli>

[ref]: /docs/api

![Logo](/logo.png) [Mail](mailto:a@example.org) [Here](#top)
`[Inline code](/fake)` https://docs.example.org/plain

~~~md
- [Code](/example)
~~~
"""
        self.assertEqual(
            main.parse_llms_txt(text, f"{SITE}/docs/"),
            [f"{SITE}/docs/intro_(v2)", f"{SITE}/docs/api", f"{SITE}/docs/cli"],
        )

    def test_normalization_preserves_path_case_and_nondefault_ports(self):
        for url in (
            "HTTP://WWW.DOCS.Example.ORG:80/docs/API///?lang=en#top",
            f"{SITE}:443/docs/API/",
            f"{SITE}/docs/API#other",
        ):
            with self.subTest(url=url):
                self.assertEqual(main.normalize_url(url), f"{SITE}/docs/API")
        self.assertEqual(main.normalize_url(f"{SITE}:8080/"), f"{SITE}:8080/")
        self.assertEqual(main.normalize_url(SITE), main.normalize_url(f"{SITE}/"))

    def test_invalid_or_unsupported_urls(self):
        for url in (
            "",
            "file:///page",
            "relative",
            "https://[",
            "https://a:bad/",
            "https://bad host/docs",
            "https://user@example.org/",
        ):
            with self.subTest(url=url):
                self.assertIsNone(main.normalize_url(url))


class ComparisonTests(unittest.TestCase):
    def test_unicode_paths_match_markdown_without_decoding_escaped_slashes(self):
        listed = main.parse_llms_txt("[Café](/docs/café) [API](/docs/a%2Fb)", SITE)
        result = main.compare_urls(
            [f"{SITE}/docs/café", f"{SITE}/docs/a/b"], listed, SITE
        )
        self.assertEqual(result.missing_from_llms_txt, [f"{SITE}/docs/a/b"])
        self.assertEqual(result.not_found_by_map, [f"{SITE}/docs/a%2Fb"])

    def test_both_sides_use_the_same_site_path_and_pattern(self):
        ignored = [
            f"{SITE}/docs-old/api",
            f"{SITE}/docs/blog",
            f"{SITE}:8080/docs/api",
            "https://other.example.org/docs/api",
        ]
        result = main.compare_urls(
            [*MAP_URLS, *ignored, f"{SITE}/docs/api#intro"],
            [f"{SITE}/docs/old", *ignored, *ignored],
            f"{SITE}/docs/",
            re.compile(r"/(api|old)$"),
        )
        self.assertEqual(result.missing_from_llms_txt, [f"{SITE}/docs/api"])
        self.assertEqual(result.not_found_by_map, [f"{SITE}/docs/old"])
        self.assertEqual(result.duplicates, {})
        self.assertEqual((result.map_count, result.llms_txt_count), (1, 1))

    def test_sorted_unique_differences_exclude_llms_txt_itself(self):
        result = main.compare_urls(
            [f"{SITE}/z", f"{SITE}/llms.txt", f"{SITE}/a", f"{SITE}/z/"],
            [f"{SITE}/y", f"{SITE}/b", f"{SITE}/y?id=3"],
            SITE,
        )
        self.assertEqual(result.missing_from_llms_txt, [f"{SITE}/a", f"{SITE}/z"])
        self.assertEqual(result.not_found_by_map, [f"{SITE}/b", f"{SITE}/y"])
        self.assertEqual(result.duplicates, {f"{SITE}/y": 2})

    def test_empty_inputs(self):
        result = main.compare_urls([], [], SITE)
        self.assertFalse(result.has_diff)
        self.assertEqual((result.map_count, result.llms_txt_count), (0, 0))


class CliTests(unittest.TestCase):
    def setUp(self):
        self.sdk = Mock()
        self.client = self.sdk.Firecrawl.return_value
        self.client.map.return_value.links = [
            SimpleNamespace(url=url) for url in MAP_URLS
        ]
        self.enterContext(patch.dict(sys.modules, {"firecrawl": self.sdk}))
        self.enterContext(patch.dict("os.environ", {"FIRECRAWL_API_KEY": "offline"}))
        self.get = self.enterContext(patch.object(httpx, "get"))
        self.request = httpx.Request("GET", f"{SITE}/llms.txt")
        self.get.return_value = httpx.Response(200, text=LLMS_TXT, request=self.request)

    def run_cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            try:
                status = main.main(list(args))
            except SystemExit as exc:
                status = exc.code
        return status, out.getvalue(), err.getvalue()

    def test_map_request_and_json_in_ci(self):
        status, out, err = self.run_cli(
            f"{SITE}/docs/", "--limit", "25", "--format", "json", "--fail-on-diff"
        )
        self.assertEqual((status, err), (1, ""))
        self.assertEqual(json.loads(out), EXPECTED)
        self.get.assert_called_once_with(
            f"{SITE}/llms.txt", timeout=15, follow_redirects=True
        )
        self.client.map.assert_called_once_with(
            f"{SITE}/docs/",
            limit=25,
            include_subdomains=False,
            ignore_query_parameters=True,
        )

    def test_include_pattern_and_each_one_sided_diff_trigger_ci(self):
        fields = {"api": "missing_from_llms_txt", "old": "not_found_by_map"}
        for path, field in fields.items():
            with self.subTest(path=path):
                status, out, err = self.run_cli(
                    SITE,
                    "--include-pattern",
                    f"^/docs/{path}$",
                    "--format",
                    "json",
                    "--fail-on-diff",
                )
                self.assertEqual((status, err), (1, ""))
                report = json.loads(out)
                self.assertEqual(report[field], [f"{SITE}/docs/{path}"])
                self.assertEqual(report["map_count"] + report["llms_txt_count"], 1)
                self.assertEqual(report["duplicates"], {})

    def test_markdown_and_json_from_one_map_call(self):
        with patch("main.Path.write_text") as write:
            status, out, err = self.run_cli(SITE, "--json-out", "report.json")
        self.assertEqual((status, err), (0, ""))
        self.assertIn("Missing from llms.txt (1)", out)
        self.assertIn("Not found by Map (1)", out)
        self.assertIn("Duplicates in llms.txt (1)", out)
        self.assertIn("2 occurrences", out)
        self.assertEqual(json.loads(write.call_args.args[0]), EXPECTED)
        self.client.map.assert_called_once()

    def test_clean_and_duplicate_only_ci(self):
        self.get.return_value = httpx.Response(
            200, text="[Start](/docs/start) [API](/docs/api)", request=self.request
        )
        status, out, err = self.run_cli(SITE, "--fail-on-diff")
        self.assertEqual((status, err), (0, ""))
        self.assertIn("Missing from llms.txt (0)", out)
        self.client.map.return_value.links = [SimpleNamespace(url=f"{SITE}/docs/start")]
        self.get.return_value = httpx.Response(
            200, text="[A](/docs/start) [B](/docs/start/)", request=self.request
        )
        self.assertEqual(self.run_cli(SITE, "--fail-on-diff")[0], 1)

    def test_bad_arguments_and_missing_key_make_no_requests(self):
        for args in (
            ("example.org",),
            (SITE, "--limit", "0"),
            (SITE, "--limit", "100001"),
            (SITE, "--include-pattern", "["),
        ):
            with self.subTest(args=args):
                self.assertEqual(self.run_cli(*args)[0], 2)
        for key in ("", "   "):
            with self.subTest(key=key), patch.dict("os.environ", {"FIRECRAWL_API_KEY": key}):
                status, out, err = self.run_cli(SITE)
            self.assertEqual((status, out), (2, ""))
            self.assertIn("FIRECRAWL_API_KEY", err)
        self.get.assert_not_called()
        self.client.map.assert_not_called()

    def test_timeout_and_unwritable_output_are_errors(self):
        self.get.side_effect = httpx.ReadTimeout("timeout")
        status, out, err = self.run_cli(SITE)
        self.assertEqual((status, out), (2, ""))
        self.assertIn("llms.txt", err)
        self.client.map.assert_not_called()

        self.get.side_effect = None
        with patch("main.Path.write_text", side_effect=OSError("read only")):
            status, out, err = self.run_cli(SITE, "--json-out", "report.json")
        self.assertEqual((status, out), (2, ""))
        self.assertIn("JSON", err)

    def test_missing_or_html_file_does_not_trigger_map(self):
        for response in (
            httpx.Response(404, request=self.request),
            httpx.Response(200, html="<html>Not found</html>", request=self.request),
        ):
            self.get.return_value = response
            status, out, err = self.run_cli(SITE)
            self.assertEqual((status, out), (2, ""))
            self.assertIn("llms.txt", err)
        self.client.map.assert_not_called()

    def test_sdk_error_does_not_print_raw_details(self):
        self.client.map.side_effect = RuntimeError("private request details")
        status, out, err = self.run_cli(SITE)
        self.assertEqual((status, out), (2, ""))
        self.assertIn("Map", err)
        self.assertNotIn("private request details", err)


if __name__ == "__main__":
    unittest.main()
