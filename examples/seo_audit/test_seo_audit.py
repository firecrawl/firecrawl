#!/usr/bin/env python3
"""
Offline tests for the SEO audit checks in seo_audit.py.

These tests use fixture page data and a stubbed link checker, so they need
no API key and spend no Firecrawl credits.

Run from this directory (or anywhere, via the full path):
    python -m unittest test_seo_audit -v
"""

import csv
import os
import tempfile
import unittest

from seo_audit import (
    AuditConfig,
    audit_page,
    build_reports,
    collect_internal_links,
    count_words,
    extract_headings,
    extract_internal_links,
    find_broken_links,
    flag_duplicate_titles,
    write_reports,
)

# --- fixture page data -----------------------------------------------------

GOOD_PAGE = {
    "url": "https://example.com/",
    "title": "Example Domain - Home",
    "description": "The home page of the example domain, with a short summary.",
    "markdown": "# Welcome\n\n" + ("This is the home page of the example site. " * 20) + "\n",
}

MISSING_TITLE_PAGE = {
    "url": "https://example.com/notitle",
    "title": "",
    "description": "A page that is missing its title tag.",
    "markdown": "## Section\n\n" + ("Body text here. " * 20),
}

DUPLICATE_TITLES_A = {
    "url": "https://example.com/a",
    "title": "Same Title",
    "description": "First page sharing one title.",
    "markdown": "# Page A\n\n" + ("Unique body content for page A. " * 10),
}

DUPLICATE_TITLES_B = {
    "url": "https://example.com/b",
    "title": "Same Title",
    "description": "Second page sharing the same title.",
    "markdown": "# Page B\n\n" + ("Unique body content for page B. " * 10),
}

LONG_DESCRIPTION_PAGE = {
    "url": "https://example.com/longdesc",
    "title": "Long Description Page",
    "description": "x" * 300,
    "markdown": "# Long\n\n" + ("Description that goes on and on. " * 20),
}

NO_H1_PAGE = {
    "url": "https://example.com/noh1",
    "title": "No H1 Page",
    "description": "A page without any H1 heading.",
    "markdown": "## Only an H2 here\n\n" + ("Some body content. " * 20),
}

MULTI_H1_PAGE = {
    "url": "https://example.com/multi-h1",
    "title": "Multiple H1 Page",
    "description": "A page with two H1 headings.",
    "markdown": "# First H1\n\nbody\n\n# Second H1\n\n" + ("More body content. " * 20),
}

THIN_PAGE = {
    "url": "https://example.com/thin",
    "title": "Thin Page",
    "description": "A page with very little content.",
    "markdown": "# Thin\n\nJust a few words.",
}

ALL_PAGES = [
    GOOD_PAGE,
    MISSING_TITLE_PAGE,
    DUPLICATE_TITLES_A,
    DUPLICATE_TITLES_B,
    LONG_DESCRIPTION_PAGE,
    NO_H1_PAGE,
    MULTI_H1_PAGE,
    THIN_PAGE,
]


class TestHeadingExtraction(unittest.TestCase):
    def test_extracts_headings_by_level(self):
        headings = extract_headings("# Title\n\n## Sub\n\n### Deep\n")
        self.assertEqual(headings["h1"], ["Title"])
        self.assertEqual(headings["h2"], ["Sub"])
        self.assertEqual(headings["h3"], ["Deep"])

    def test_ignores_headings_inside_code_fences(self):
        headings = extract_headings("# Real\n\n```md\n# Not a heading\n```\n")
        self.assertEqual(headings["h1"], ["Real"])

    def test_empty_markdown(self):
        self.assertEqual(extract_headings(""), {})
        self.assertEqual(extract_headings(None), {})


class TestWordCount(unittest.TestCase):
    def test_counts_words_and_strips_markdown_syntax(self):
        self.assertEqual(count_words("one two three"), 3)
        self.assertEqual(count_words("[link text](https://example.com) more"), 3)
        self.assertEqual(count_words(""), 0)
        self.assertEqual(count_words(None), 0)


class TestAuditPage(unittest.TestCase):
    def setUp(self):
        self.config = AuditConfig()

    def test_good_page_has_no_issues(self):
        result = audit_page(GOOD_PAGE, self.config)
        self.assertEqual(result.issues, [])
        self.assertEqual(result.h1_count, 1)

    def test_missing_title(self):
        result = audit_page(MISSING_TITLE_PAGE, self.config)
        self.assertIn("missing title", result.issues)

    def test_missing_meta_description(self):
        page = dict(GOOD_PAGE, description="")
        result = audit_page(page, self.config)
        self.assertIn("missing meta description", result.issues)

    def test_over_long_meta_description(self):
        result = audit_page(LONG_DESCRIPTION_PAGE, self.config)
        self.assertTrue(
            any(issue.startswith("meta description too long") for issue in result.issues),
            result.issues,
        )

    def test_description_at_limit_is_ok(self):
        page = dict(GOOD_PAGE, description="y" * 160)
        result = audit_page(page, self.config)
        self.assertFalse(
            any("description too long" in issue for issue in result.issues),
            result.issues,
        )

    def test_no_h1(self):
        result = audit_page(NO_H1_PAGE, self.config)
        self.assertIn("no H1 heading", result.issues)

    def test_multiple_h1(self):
        result = audit_page(MULTI_H1_PAGE, self.config)
        self.assertTrue(
            any(issue.startswith("multiple H1 headings") for issue in result.issues),
            result.issues,
        )

    def test_thin_content(self):
        result = audit_page(THIN_PAGE, self.config)
        self.assertTrue(
            any(issue.startswith("thin content") for issue in result.issues),
            result.issues,
        )

    def test_custom_thresholds(self):
        config = AuditConfig(max_description_length=10, min_word_count=5)
        result = audit_page(GOOD_PAGE, config)
        types = " ".join(result.issues)
        self.assertIn("meta description too long", types)
        self.assertNotIn("thin content", types)


class TestDuplicateTitles(unittest.TestCase):
    def test_flags_shared_titles(self):
        results = [audit_page(p, AuditConfig()) for p in ALL_PAGES]
        flag_duplicate_titles(results)
        by_url = {r.url: r for r in results}
        self.assertTrue(
            any("duplicate title" in i for i in by_url["https://example.com/a"].issues)
        )
        self.assertTrue(
            any("duplicate title" in i for i in by_url["https://example.com/b"].issues)
        )

    def test_unique_titles_not_flagged(self):
        results = [audit_page(GOOD_PAGE, AuditConfig()), audit_page(THIN_PAGE, AuditConfig())]
        flag_duplicate_titles(results)
        for result in results:
            self.assertFalse(
                any("duplicate title" in i for i in result.issues), result.issues
            )


class TestInternalLinks(unittest.TestCase):
    BASE = "https://example.com/"

    def test_internal_relative_and_absolute_links_collected(self):
        markdown = (
            "[Home](/) [About](https://example.com/about) "
            "[Pricing](/pricing?ref=home) [Section](#top) "
            "[Mail](mailto:hi@example.com) [Off-site](https://other.com/x)"
        )
        links = extract_internal_links(markdown, self.BASE)
        self.assertEqual(
            links,
            {
                "https://example.com",
                "https://example.com/about",
                "https://example.com/pricing?ref=home",
            },
        )

    def test_trailing_slash_variants_match_crawled_pages(self):
        markdown = "[Dup](https://example.com/about/) and [Dup2](https://example.com/about)"
        links = extract_internal_links(markdown, self.BASE)
        self.assertEqual(links, {"https://example.com/about"})

    def test_nested_links_ignore_images_and_fragments(self):
        page = dict(GOOD_PAGE, url=self.BASE + "docs/start",
                    markdown="[next](other#part) [here](start#top) ![photo](photo.png)")
        links = collect_internal_links([audit_page(page, AuditConfig())], {page["url"]: page}, self.BASE)
        self.assertEqual(links[page["url"]], [self.BASE + "docs/other"])

    def test_empty_query_is_distinct_from_no_query(self):
        links = extract_internal_links(
            "[plain](/page) [empty](?#part) [query](/page?x=/)", self.BASE + "page?old=1"
        )
        self.assertEqual(links, {self.BASE + "page", self.BASE + "page?", self.BASE + "page?x=/"})

    def test_crawled_error_costs_no_additional_checks(self):
        gone = dict(GOOD_PAGE, url=self.BASE + "gone", status_code=404)
        pages = [dict(GOOD_PAGE, markdown="[bad](https://EXAMPLE.COM/gone)"), gone]
        links = collect_internal_links([audit_page(p, AuditConfig()) for p in pages],
                                       {p["url"]: p for p in pages}, self.BASE)
        broken = find_broken_links(links, self.fail, 0, {gone["url"]: 404})
        self.assertEqual(broken, [{"url": gone["url"], "status": 404, "found_on": [self.BASE]}])
        with self.assertRaises(ValueError):
            find_broken_links(links, self.fail, -1)

    def test_collect_skips_crawled_pages_and_records_origin(self):
        pages = [
            {
                "url": "https://example.com/",
                "markdown": "[Gone](/missing) [Home](/)",
            },
            {
                "url": "https://example.com/about",
                "markdown": "[Gone](https://example.com/missing) [Ext](https://x.com)",
            },
        ]
        from seo_audit import PageResult

        results = [
            PageResult(url=p["url"], title=None, meta_description=None,
                       h1_count=0, word_count=0)
            for p in pages
        ]
        pages_by_url = {p["url"]: p for p in pages}
        found_on = collect_internal_links(results, pages_by_url, self.BASE)
        self.assertEqual(found_on["https://example.com/"], ["https://example.com/missing"])
        self.assertEqual(
            found_on["https://example.com/about"], ["https://example.com/missing"]
        )


class TestBrokenLinks(unittest.TestCase):
    FOUND_ON = {
        "https://example.com/a": [
            "https://example.com/gone",
            "https://example.com/fine",
        ],
        "https://example.com/b": ["https://example.com/gone"],
    }

    def test_non_200_flagged_with_origin_pages(self):
        def check_status(url):
            return {"https://example.com/gone": 404, "https://example.com/fine": 200}[url]

        broken = find_broken_links(self.FOUND_ON, check_status)
        self.assertEqual(len(broken), 1)
        self.assertEqual(broken[0]["url"], "https://example.com/gone")
        self.assertEqual(broken[0]["status"], 404)
        self.assertEqual(
            broken[0]["found_on"],
            ["https://example.com/a", "https://example.com/b"],
        )

    def test_check_errors_marked_as_error(self):
        def check_status(url):
            raise RuntimeError("scrape failed")

        broken = find_broken_links(self.FOUND_ON, check_status)
        self.assertEqual(len(broken), 2)
        self.assertTrue(all(entry["status"] == "error" for entry in broken))

    def test_max_checks_bounds_the_work(self):
        calls = []

        def check_status(url):
            calls.append(url)
            return 200

        find_broken_links(self.FOUND_ON, check_status, max_checks=1)
        self.assertEqual(len(calls), 1)


class TestReports(unittest.TestCase):
    def setUp(self):
        self.config = AuditConfig()
        self.results = [audit_page(p, self.config) for p in ALL_PAGES]
        flag_duplicate_titles(self.results)
        self.broken = [
            {
                "url": "https://example.com/gone",
                "status": 404,
                "found_on": ["https://example.com/"],
            }
        ]

    def test_markdown_report_groups_by_issue_type(self):
        report, _ = build_reports(self.results, self.broken, "https://example.com", self.config)
        self.assertIn("## Issues by type", report)
        self.assertIn("| missing title | 1 |", report)
        self.assertIn("## Broken internal links", report)
        self.assertIn("https://example.com/gone", report)
        self.assertIn("404", report)

    def test_csv_report_has_one_row_per_page(self):
        _, csv_rows = build_reports(self.results, self.broken, "https://example.com", self.config)
        self.assertEqual(len(csv_rows), len(ALL_PAGES))
        thin = next(row for row in csv_rows if row["url"] == "https://example.com/thin")
        self.assertTrue(any("thin content" in i for i in [thin["issues"]]))

    def test_write_reports_creates_files(self):
        report, csv_rows = build_reports(
            self.results, self.broken, "https://example.com", self.config
        )
        with tempfile.TemporaryDirectory() as tmp:
            md_path, csv_path = write_reports(tmp, report, csv_rows)
            self.assertTrue(os.path.exists(md_path))
            self.assertTrue(os.path.exists(csv_path))
            with open(csv_path, newline="", encoding="utf-8") as handle:
                rows = list(csv.DictReader(handle))
            self.assertEqual(len(rows), len(ALL_PAGES))
            self.assertIn("issues", rows[0])


if __name__ == "__main__":
    unittest.main()
