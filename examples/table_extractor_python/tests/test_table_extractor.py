"""Offline unit tests for table_extractor.py.

No API key and no network required: Firecrawl is stubbed with plain
Markdown fixtures. Run with::

    python -m unittest discover -s tests -v
"""

import csv
import json
import os
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import table_extractor as tx  # noqa: E402

FIXTURE_PRICING = """\
# Pricing

Some intro text.

| Product | Price | Released |
|---------|-------|----------|
| Widget | $1,299.99 | 2024-03-01 |
| Gadget | $49 | 2023-11-15 |

| price | price |  | In stock |
|:------|:------|:--|:---------|
| 10 | 20 | 30 | yes |
| 30 | 40 | 50 | no |

| Broken |
|---|
| a | b | c |
| d |
"""

FIXTURE_NO_TABLES = "# Hello\n\nJust prose, no tables here.\n"


class TestParseMarkdownTables(unittest.TestCase):
    def test_skip_fenced_samples_and_mismatched_delimiters(self):
        text = "```md\nA | B\n--- | ---\nx | y\n```\nA | B\n|---|\n"
        self.assertEqual(tx.parse_markdown_tables(text), [])
        self.assertEqual(tx.split_row(r"| end\\| start |"), ["end\\", "start"])

    def test_finds_all_tables(self):
        tables = tx.parse_markdown_tables(FIXTURE_PRICING)
        self.assertEqual(len(tables), 3)
        self.assertEqual(tables[0][0], ["Product", "Price", "Released"])
        self.assertEqual(tables[0][1], ["Widget", "$1,299.99", "2024-03-01"])

    def test_no_tables(self):
        self.assertEqual(tx.parse_markdown_tables(FIXTURE_NO_TABLES), [])

    def test_rows_without_outer_pipes(self):
        md = "A | B\n--- | ---\n1 | 2\n"
        tables = tx.parse_markdown_tables(md)
        self.assertEqual(tables, [[["A", "B"], ["1", "2"]]])

    def test_escaped_pipe_inside_cell(self):
        md = "| Col |\n|-----|\n| a \\| b |\n"
        tables = tx.parse_markdown_tables(md)
        self.assertEqual(tables[0][1], ["a | b"])

    def test_table_ends_at_blank_line(self):
        md = "| A |\n|---|\n| 1 |\n\nNot a row | with pipes\n"
        tables = tx.parse_markdown_tables(md)
        self.assertEqual(tables, [[["A"], ["1"]]])

    def test_header_only_table(self):
        md = "| A | B |\n|---|---|\n"
        tables = tx.parse_markdown_tables(md)
        self.assertEqual(tables, [[["A", "B"]]])


class TestNormalization(unittest.TestCase):
    def test_duplicate_and_empty_headers_renamed(self):
        raw = [[["price", "price", ""], ["1", "2", "3"]]]
        (table,) = tx.normalize_tables(raw)
        self.assertEqual(table.headers, ["price", "price_2", "column_3"])

    def test_all_headers_empty(self):
        raw = [[["", "", ""], ["1", "2", "3"]]]
        (table,) = tx.normalize_tables(raw)
        self.assertEqual(table.headers, ["column_1", "column_2", "column_3"])

    def test_fully_empty_row_dropped(self):
        raw = [[["A", "B"], ["1", "2"], ["", "  "], ["3", "4"]]]
        (table,) = tx.normalize_tables(raw)
        self.assertEqual(table.rows, [["1", "2"], ["3", "4"]])

    def test_fully_empty_column_dropped(self):
        raw = [[["A", "", "C"], ["1", "", "3"]]]
        (table,) = tx.normalize_tables(raw)
        self.assertEqual(table.headers, ["A", "C"])
        self.assertEqual(table.rows, [["1", "3"]])

    def test_empty_column_with_header_kept(self):
        raw = [[["A", "Notes"], ["1", ""]]]
        (table,) = tx.normalize_tables(raw)
        self.assertEqual(table.headers, ["A", "Notes"])

    def test_ragged_rows_padded(self):
        raw = [[["A", "B", "C"], ["1"], ["2", "3", "4", "5"]]]
        (table,) = tx.normalize_tables(raw)
        self.assertEqual(len(table.headers), 4)
        self.assertEqual(table.rows[0], ["1", "", "", ""])
        self.assertEqual(table.rows[1], ["2", "3", "4", "5"])

    def test_ragged_header_padded_and_renamed(self):
        raw = [[["A"], ["1", "2"]]]
        (table,) = tx.normalize_tables(raw)
        self.assertEqual(table.headers, ["A", "column_2"])
        self.assertEqual(table.rows, [["1", "2"]])

    def test_whitespace_trimmed(self):
        raw = [[["  A  ", " B"], ["  1  ", "2"]]]
        (table,) = tx.normalize_tables(raw)
        self.assertEqual(table.headers, ["A", "B"])
        self.assertEqual(table.rows, [["1", "2"]])


class TestTypeInference(unittest.TestCase):
    def test_integer_with_thousands_and_currency(self):
        self.assertEqual(
            tx.infer_column_type(["$1,299", "$49", "$1,000,000"]), "integer"
        )

    def test_float(self):
        self.assertEqual(tx.infer_column_type(["12.5", "$1,299.99", "0.5"]), "float")

    def test_percentage_is_float(self):
        self.assertEqual(tx.infer_column_type(["12.5%", "3%"]), "float")

    def test_negative_parentheses(self):
        self.assertEqual(tx.infer_column_type(["(500)", "200"]), "integer")

    def test_boolean(self):
        self.assertEqual(tx.infer_column_type(["yes", "No", "true"]), "boolean")

    def test_iso_date(self):
        self.assertEqual(
            tx.infer_column_type(["2024-03-01", "2023-11-15"]), "iso_date"
        )

    def test_invalid_date_is_string(self):
        self.assertEqual(tx.infer_column_type(["2024-13-45", "2024-01-01"]), "string")

    def test_mixed_column_falls_back_to_string(self):
        self.assertEqual(tx.infer_column_type(["1", "abc", "2"]), "string")

    def test_empty_column_is_string(self):
        self.assertEqual(tx.infer_column_type(["", "  "]), "string")

    def test_infer_schema_reports_per_column(self):
        headers = ["Name", "Price", "In stock"]
        rows = [["Widget", "$1,299.99", "yes"], ["Gadget", "$49", "no"]]
        self.assertEqual(
            tx.infer_schema(headers, rows),
            {"Name": "string", "Price": "float", "In stock": "boolean"},
        )


class TestProcessUrls(unittest.TestCase):
    """End-to-end pipeline tests with a stubbed scrape function."""

    def _run(self, scrape_fn, urls):
        out_dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, out_dir, ignore_errors=True)
        manifest = tx.process_urls(urls, scrape_fn, out_dir)
        return manifest, out_dir

    def test_distinct_queries_and_spreadsheet_text(self):
        urls = ["https://example.com/list?page=1", "https://example.com/list?page=2"]
        result, folder = self._run(lambda url: "|Name|Page|\n|---|---|\n|=A1|" + url[-1] + "|", urls)
        self.assertEqual(len(result["tables"]), 2)
        for entry in result["tables"]:
            with open(os.path.join(folder, entry["csv_file"]), encoding="utf-8") as fh:
                self.assertEqual(fh.read().splitlines()[1], "'=A1," + entry["url"][-1])

    def test_exported_schema_matches_formula_safe_headers(self):
        result, folder = self._run(lambda url: "|=A1|'=A1|\n|---|---|\n|3|text|", ["https://example.com"])
        entry = result["tables"][0]
        with open(os.path.join(folder, entry["csv_file"]), encoding="utf-8") as fh:
            headers = next(csv.reader(fh))
        self.assertEqual(headers, ["'=A1", "'=A1_2"])
        self.assertEqual(entry["headers"], headers)
        self.assertEqual(entry["column_types"], {"'=A1": "integer", "'=A1_2": "string"})

    def test_cli_with_sdk_document(self):
        from types import SimpleNamespace
        from unittest.mock import patch

        calls = []

        class Client:
            def __init__(self, api_key):
                self.key = api_key

            def scrape(self, url, formats):
                calls.append((url, formats))
                return SimpleNamespace(markdown="| A |\n|---|\n| example |")

        with tempfile.TemporaryDirectory() as folder:
            with patch.dict(sys.modules, {"firecrawl": SimpleNamespace(Firecrawl=Client)}):
                result = tx.main(["https://example.com/", "--api-key", "test", "--out-dir", folder])
            self.assertEqual(result, 0)
            self.assertEqual(calls, [("https://example.com/", ["markdown"])])
            with open(os.path.join(folder, "manifest.json"), encoding="utf-8") as fh:
                self.assertEqual(json.load(fh)["tables"][0]["row_count"], 1)

    def test_csv_and_manifest_written(self):
        def scrape(url):
            return FIXTURE_PRICING

        manifest, out_dir = self._run(scrape, ["https://example.com/pricing"])

        # Three tables -> three CSVs + manifest.
        self.assertEqual(len(manifest["tables"]), 3)
        manifest_path = os.path.join(out_dir, "manifest.json")
        self.assertTrue(os.path.isfile(manifest_path))
        with open(manifest_path, encoding="utf-8") as fh:
            on_disk = json.load(fh)
        self.assertEqual(on_disk, manifest)

        first = manifest["tables"][0]
        self.assertEqual(first["url"], "https://example.com/pricing")
        self.assertEqual(first["table_index"], 1)
        self.assertEqual(first["row_count"], 2)
        self.assertEqual(first["column_count"], 3)
        self.assertEqual(
            first["column_types"],
            {"Product": "string", "Price": "float", "Released": "iso_date"},
        )
        self.assertIn("scraped_at", first)

        csv_path = os.path.join(out_dir, first["csv_file"])
        self.assertTrue(os.path.isfile(csv_path))
        import csv as csv_mod

        with open(csv_path, newline="", encoding="utf-8") as fh:
            rows = list(csv_mod.reader(fh))
        self.assertEqual(rows[0], ["Product", "Price", "Released"])
        self.assertEqual(rows[1], ["Widget", "$1,299.99", "2024-03-01"])

    def test_header_normalization_visible_in_output(self):
        def scrape(url):
            return FIXTURE_PRICING

        manifest, out_dir = self._run(scrape, ["https://example.com/x"])
        second = manifest["tables"][1]
        self.assertEqual(second["headers"], ["price", "price_2", "column_3", "In stock"])

        import csv as csv_mod

        with open(os.path.join(out_dir, second["csv_file"]), newline="", encoding="utf-8") as fh:
            rows = list(csv_mod.reader(fh))
        self.assertEqual(rows[0], ["price", "price_2", "column_3", "In stock"])
        self.assertEqual(second["column_count"], 4)
        self.assertEqual(rows[1], ["10", "20", "30", "yes"])
        self.assertEqual(second["column_types"]["column_3"], "integer")

    def test_one_bad_url_does_not_kill_the_run(self):
        def scrape(url):
            if "bad" in url:
                raise RuntimeError("404 boom")
            return FIXTURE_NO_TABLES if "empty" in url else FIXTURE_PRICING

        manifest, _ = self._run(
            scrape, ["https://example.com/good", "https://example.com/bad", "https://example.com/empty"]
        )
        self.assertEqual(len(manifest["tables"]), 3)
        error_urls = [e["url"] for e in manifest["errors"]]
        self.assertIn("https://example.com/bad", error_urls)
        self.assertIn("https://example.com/empty", error_urls)

    def test_summary_printing_does_not_crash(self):
        def scrape(url):
            return FIXTURE_PRICING

        manifest, _ = self._run(scrape, ["https://example.com/pricing"])
        # print_summary must run without error (output captured by the runner).
        tx.print_summary(manifest)


class TestExtractMarkdown(unittest.TestCase):
    def test_dict_result(self):
        self.assertEqual(tx.extract_markdown({"markdown": "# T"}), "# T")

    def test_nested_dict_result(self):
        self.assertEqual(
            tx.extract_markdown({"data": {"markdown": "# T"}}), "# T"
        )

    def test_object_result(self):
        class Doc:
            markdown = "# T"

        self.assertEqual(tx.extract_markdown(Doc()), "# T")

    def test_empty_result(self):
        self.assertEqual(tx.extract_markdown({}), "")


class TestUrlsFile(unittest.TestCase):
    def test_preserve_fragments_and_reject_empty_input(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "urls.txt")
            with open(path, "w", encoding="utf-8") as fh:
                fh.write("# placeholder\n")
            with self.assertRaises(SystemExit):
                tx.collect_urls([], path)
            with open(path, "a", encoding="utf-8") as fh:
                fh.write("https://example.com/#section # comment\n")
            self.assertEqual(tx.collect_urls([], path), ["https://example.com/#section"])

    def test_reads_urls_and_skips_comments(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "urls.txt")
            with open(path, "w", encoding="utf-8") as fh:
                fh.write("# my pages\nhttps://a.example/\n\nhttps://b.example/  # trailing\n")
            self.assertEqual(
                tx.read_urls_file(path), ["https://a.example/", "https://b.example/"]
            )


if __name__ == "__main__":
    unittest.main()
