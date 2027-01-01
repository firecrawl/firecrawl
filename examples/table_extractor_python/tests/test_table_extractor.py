"""Offline unit tests for table_extractor.

No API key and no firecrawl-py installation required: Firecrawl
responses are mocked with Markdown fixtures and fake scraper callables.

Run from the example directory:
    python -m unittest discover -s tests -v
    # or, if pytest is available:
    python -m pytest tests -q
"""

import csv
import io
import json
import os
import sys
import types as _types
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from contextlib import redirect_stdout
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import table_extractor as te  # noqa: E402

PRICING_MD = """\
# Pricing

Some intro text with a | pipe that is not a table.

| Plan | Price | Seats | Active | Since |
| --- | ---: | ---: | :---: | --- |
| Free | $0 | 1 | true | 2024-01-15 |
| Pro | $1,299.50 | 10 | true | 2024-06-01 |
| Team | $2,499 | 25 | false | 2025-02-20 |

Trailing paragraph.
"""

MULTI_MD = """\
| A | B |
|---|---|
| 1 | 2 |

Between tables.

| X |
|---|
| hello |
| world |
"""


class TestParsing(unittest.TestCase):
    def test_parses_single_table(self):
        tables = te.parse_markdown_tables(PRICING_MD)
        self.assertEqual(len(tables), 1)
        table = tables[0]
        self.assertEqual(
            table.headers, ["Plan", "Price", "Seats", "Active", "Since"]
        )
        self.assertEqual(table.row_count, 3)
        self.assertEqual(table.rows[1][0], "Pro")

    def test_parses_multiple_tables(self):
        tables = te.parse_markdown_tables(MULTI_MD)
        self.assertEqual(len(tables), 2)
        self.assertEqual(tables[1].headers, ["X"])
        self.assertEqual(tables[1].row_count, 2)

    def test_no_table_returns_empty(self):
        self.assertEqual(te.parse_markdown_tables("# Hi\n\nno tables"), [])
        self.assertEqual(te.parse_markdown_tables(""), [])

    def test_ignores_tables_in_code_fences(self):
        md = "```\n| A |\n|---|\n| 1 |\n```\n"
        self.assertEqual(te.parse_markdown_tables(md), [])

    def test_escaped_pipe_in_cell(self):
        md = "| Name | Note |\n|---|---|\n| a \\| b | ok |\n"
        (table,) = te.parse_markdown_tables(md)
        self.assertEqual(table.rows[0], ["a | b", "ok"])

    def test_alignment_delimiters(self):
        md = "| L | C | R |\n|:--|:-:|--:|\n| 1 | 2 | 3 |\n"
        (table,) = te.parse_markdown_tables(md)
        self.assertEqual(table.headers, ["L", "C", "R"])
        self.assertEqual(table.rows, [["1", "2", "3"]])


class TestNormalization(unittest.TestCase):
    def test_duplicate_and_empty_headers(self):
        headers = te.normalize_headers(["price", "price", "", "price", ""])
        self.assertEqual(
            headers, ["price", "price_2", "column_3", "price_3", "column_5"]
        )

    def test_header_collision_with_literal_suffix(self):
        headers = te.normalize_headers(["price", "price_2", "price"])
        self.assertEqual(headers, ["price", "price_2", "price_3"])

    def test_ragged_rows_padded_and_widened(self):
        table = te.normalize_table(
            ["a", "b", "c"],
            [["1"], ["1", "2", "3", "4"], ["1", "2"]],
        )
        self.assertEqual(table.headers, ["a", "b", "c", "column_4"])
        self.assertEqual(
            table.rows,
            [["1", "", "", ""], ["1", "2", "3", "4"], ["1", "2", "", ""]],
        )

    def test_empty_rows_and_columns_dropped(self):
        table = te.normalize_table(
            ["a", "", "c"],
            [["1", "", "3"], ["", "", ""], ["4", "", "6"]],
        )
        self.assertEqual(table.headers, ["a", "c"])
        self.assertEqual(table.rows, [["1", "3"], ["4", "6"]])

    def test_whitespace_trimmed(self):
        table = te.normalize_table(["  a "], [["  x  "]])
        self.assertEqual(table.headers, ["a"])
        self.assertEqual(table.rows, [["x"]])


class TestTypeInference(unittest.TestCase):
    def test_classify_values(self):
        cases = {
            "42": "integer",
            "-7": "integer",
            "1,234": "integer",
            "$1,234": "integer",
            "3.14": "float",
            "$1,299.50": "float",
            "12.5%": "float",
            "1e3": "float",
            "true": "boolean",
            "No": "boolean",
            "2024-01-15": "date",
            "2024-01-15T10:30:00Z": "date",
            "hello": "string",
            "01/15/2024": "string",  # ambiguous format stays string
            "": "empty",
        }
        for value, expected in cases.items():
            with self.subTest(value=value):
                self.assertEqual(te.classify_value(value), expected)

    def test_column_types(self):
        self.assertEqual(te.infer_column_type(["1", "2", ""]), "integer")
        self.assertEqual(te.infer_column_type(["1", "2.5"]), "float")
        self.assertEqual(te.infer_column_type(["$9", "$10.50"]), "float")
        self.assertEqual(te.infer_column_type(["true", "false"]), "boolean")
        self.assertEqual(
            te.infer_column_type(["2024-01-01", "2024-12-31"]), "date"
        )
        self.assertEqual(te.infer_column_type(["1", "two"]), "string")
        self.assertEqual(te.infer_column_type(["", ""]), "string")

    def test_infer_types_for_pricing_table(self):
        (table,) = te.parse_markdown_tables(PRICING_MD)
        self.assertEqual(
            te.infer_types(table),
            {
                "Plan": "string",
                "Price": "float",
                "Seats": "integer",
                "Active": "boolean",
                "Since": "date",
            },
        )

    def test_convert_values(self):
        self.assertEqual(te.convert_value("$1,299.50", "float"), 1299.50)
        self.assertEqual(te.convert_value("1,234", "integer"), 1234)
        self.assertEqual(te.convert_value("12.5%", "float"), 12.5)
        self.assertEqual(te.convert_value("(1,234)", "integer"), -1234)
        self.assertEqual(te.convert_value("yes", "boolean"), True)
        self.assertEqual(te.convert_value("2024-01-15", "date"), "2024-01-15")
        self.assertEqual(te.convert_value("", "integer"), "")
        # Unparseable values are preserved, never lost.
        self.assertEqual(te.convert_value("n/a", "integer"), "n/a")


class TestMarkdownExtraction(unittest.TestCase):
    """Mocked Firecrawl responses across SDK generations."""

    def test_document_object(self):
        doc = MagicMock()
        doc.markdown = PRICING_MD
        self.assertEqual(te._extract_markdown(doc), PRICING_MD)

    def test_dict_response(self):
        self.assertEqual(
            te._extract_markdown({"markdown": "# hi"}), "# hi"
        )

    def test_nested_data_response(self):
        self.assertEqual(
            te._extract_markdown({"data": {"markdown": "# hi"}}), "# hi"
        )

    def test_empty_responses(self):
        self.assertEqual(te._extract_markdown(None), "")
        self.assertEqual(te._extract_markdown({}), "")


class TestPipeline(unittest.TestCase):
    def test_writes_csv_and_manifest(self):
        def fake_scrape(url):
            return PRICING_MD

        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            results, manifest = te.process_urls(
                ["https://example.com/pricing"],
                fake_scrape,
                out,
                now=datetime(2027, 1, 1, tzinfo=timezone.utc),
            )
            self.assertTrue(results[0].ok)
            self.assertEqual(results[0].tables, 1)
            self.assertEqual(results[0].rows, 3)

            csv_path = out / "example-com-pricing-table-1.csv"
            with csv_path.open(newline="", encoding="utf-8") as fh:
                rows = list(csv.reader(fh))
            self.assertEqual(
                rows[0], ["Plan", "Price", "Seats", "Active", "Since"]
            )
            self.assertEqual(rows[2], ["Pro", "1299.5", "10", "True", "2024-06-01"])

            on_disk = json.loads((out / "manifest.json").read_text())
            self.assertEqual(on_disk, manifest)
            entry = manifest["tables"][0]
            self.assertEqual(entry["source_url"], "https://example.com/pricing")
            self.assertEqual(entry["table_index"], 1)
            self.assertEqual(entry["row_count"], 3)
            self.assertEqual(entry["column_count"], 5)
            self.assertIn("scraped_at", entry)
            types = {c["name"]: c["type"] for c in entry["columns"]}
            self.assertEqual(types["Price"], "float")
            self.assertEqual(manifest["errors"], [])

    def test_per_url_failure_is_graceful(self):
        def flaky_scrape(url):
            if "bad" in url:
                raise RuntimeError("boom")
            return MULTI_MD

        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            results, manifest = te.process_urls(
                ["https://bad.example/", "https://example.com/ok"],
                flaky_scrape,
                out,
            )
            self.assertEqual([r.ok for r in results], [False, True])
            self.assertEqual(results[1].tables, 2)
            self.assertEqual(len(manifest["errors"]), 1)
            self.assertEqual(manifest["errors"][0]["url"], "https://bad.example/")
            self.assertEqual(len(manifest["tables"]), 2)

    def test_page_without_tables(self):
        with tempfile.TemporaryDirectory() as tmp:
            results, manifest = te.process_urls(
                ["https://example.com/"],
                lambda url: "# Just text",
                Path(tmp),
            )
            self.assertTrue(results[0].ok)
            self.assertEqual(results[0].tables, 0)
            self.assertEqual(manifest["tables"], [])


class TestCliHelpers(unittest.TestCase):
    def test_read_urls_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "urls.txt"
            path.write_text(
                "# comment\nhttps://a.example/\n\n https://b.example/ \n"
            )
            self.assertEqual(
                te.read_urls_file(path),
                ["https://a.example/", "https://b.example/"],
            )

    def test_slugify_url(self):
        self.assertEqual(
            te.slugify_url("https://example.com/pricing/plans"),
            "example-com-pricing-plans",
        )

    def test_main_with_injected_scraper(self):
        with tempfile.TemporaryDirectory() as tmp:
            code = te.main(
                ["https://example.com/pricing", "--out-dir", tmp],
                scrape=lambda url: PRICING_MD,
            )
            self.assertEqual(code, 0)
            self.assertTrue((Path(tmp) / "manifest.json").exists())


class TestParsingEdgeCases(unittest.TestCase):
    def test_tilde_fence_and_language_fence_excluded_then_real_table(self):
        md = (
            "~~~markdown\n| A |\n|---|\n| 1 |\n~~~\n\n"
            "```text\n| B |\n|---|\n| 2 |\n```\n\n"
            "| C |\n|---|\n| 3 |\n"
        )
        tables = te.parse_markdown_tables(md)
        self.assertEqual([t.headers for t in tables], [["C"]])
        self.assertEqual(tables[0].rows, [["3"]])

    def test_escaped_pipe_in_header_and_trailing_cell(self):
        md = "| a \\| b | c |\n|---|---|\n| x | y \\| |\n"
        (table,) = te.parse_markdown_tables(md)
        self.assertEqual(table.headers, ["a | b", "c"])
        self.assertEqual(table.rows, [["x", "y |"]])

    def test_no_outer_pipes_and_single_dash_alignment(self):
        md = "L | C | R\n:- | :-: | -:\n1 | 2 | 3\n"
        (table,) = te.parse_markdown_tables(md)
        self.assertEqual(table.headers, ["L", "C", "R"])
        self.assertEqual(table.rows, [["1", "2", "3"]])

    def test_table_stops_at_blank_line_and_header_only_table(self):
        md = "| A |\n|---|\n| 1 |\n\n| not a row |\n\n| B |\n|---|\n"
        tables = te.parse_markdown_tables(md)
        self.assertEqual(len(tables), 2)
        self.assertEqual(tables[0].rows, [["1"]])
        self.assertEqual(tables[1].headers, ["B"])
        self.assertEqual(tables[1].rows, [])

    def test_delimiter_wider_than_header_and_extra_row_cells(self):
        md = "| A |\n|---|---|\n| 1 | 2 | 3 |\n"
        (table,) = te.parse_markdown_tables(md)
        self.assertEqual(table.headers, ["A", "column_2", "column_3"])
        self.assertEqual(table.rows, [["1", "2", "3"]])

    def test_non_table_pipe_lines_ignored(self):
        md = "a | b\nnot a delimiter\n| x | y |\n| nope | nah |\n"
        self.assertEqual(te.parse_markdown_tables(md), [])


class TestNormalizationEdgeCases(unittest.TestCase):
    def test_duplicate_headers_three_times(self):
        self.assertEqual(
            te.normalize_headers(["price", "price", "price"]),
            ["price", "price_2", "price_3"],
        )

    def test_duplicate_then_literal_suffix_stays_unique(self):
        headers = te.normalize_headers(["price", "price", "price_2"])
        self.assertEqual(headers, ["price", "price_2", "price_2_2"])

    def test_all_empty_table_keeps_shape(self):
        table = te.normalize_table(["", ""], [["", ""]])
        self.assertEqual(table.headers, ["column_1", "column_2"])
        self.assertEqual(table.rows, [])


class TestTypeEdgeCases(unittest.TestCase):
    def test_currency_codes_prefix_suffix_and_rupiah(self):
        cases = {
            "USD 9": ("integer", 9),
            "9 USD": ("integer", 9),
            "eur 1,234.50": ("float", 1234.50),
            "1,234 GBP": ("integer", 1234),
            "Rp 50,000": ("integer", 50000),
            "€1,234": ("integer", 1234),
            "1,234 €": ("integer", 1234),
        }
        for value, (kind, converted) in cases.items():
            with self.subTest(value=value):
                self.assertEqual(te.classify_value(value), kind)
                self.assertEqual(te.convert_value(value, kind), converted)

    def test_signed_currency_amounts(self):
        self.assertEqual(te.classify_value("-$5"), "integer")
        self.assertEqual(te.convert_value("-$5", "integer"), -5)
        self.assertEqual(te.classify_value("$-5.25"), "float")
        self.assertEqual(te.convert_value("$-5.25", "float"), -5.25)
        self.assertEqual(te.convert_value("-USD 5", "integer"), -5)

    def test_accounting_negatives_variants(self):
        self.assertEqual(te.classify_value("($1,234.50)"), "float")
        self.assertEqual(te.convert_value("($1,234.50)", "float"), -1234.50)
        self.assertEqual(te.convert_value("(12.5%)", "float"), -12.5)
        self.assertEqual(te.infer_column_type(["(100)", "200"]), "integer")

    def test_percent_is_float_even_when_whole(self):
        self.assertEqual(te.classify_value("50%"), "float")
        self.assertEqual(te.convert_value("50%", "float"), 50.0)
        self.assertEqual(te.infer_column_type(["50%", "75%"]), "float")
        self.assertEqual(te.convert_value("-12.5%", "float"), -12.5)

    def test_bool_variants_and_mixed_column(self):
        for value in ["TRUE", "False", "YES", "no"]:
            self.assertEqual(te.classify_value(value), "boolean")
        self.assertEqual(te.infer_column_type(["yes", "No", "TRUE"]), "boolean")
        self.assertEqual(te.convert_value("FALSE", "boolean"), False)
        self.assertEqual(te.infer_column_type(["true", "maybe"]), "string")

    def test_date_variants_and_invalid_dates(self):
        self.assertEqual(te.classify_value("2024-01-15 10:30:00"), "date")
        self.assertEqual(
            te.convert_value("2024-01-15T10:30:00Z", "date"),
            "2024-01-15T10:30:00+00:00",
        )
        self.assertEqual(te.classify_value("2024-02-30"), "string")
        self.assertEqual(te.classify_value("2024-13-01"), "string")
        self.assertEqual(
            te.infer_column_type(["2024-01-15", "2024-01-16T09:00:00Z"]),
            "date",
        )

    def test_numeric_lookalikes_stay_strings(self):
        for value in ["1,23", "12a", "$", "%", "1.2.3", "--5"]:
            with self.subTest(value=value):
                self.assertEqual(te.classify_value(value), "string")


class TestSdkShapes(unittest.TestCase):
    def test_object_with_nested_data_object(self):
        inner = _types.SimpleNamespace(markdown="# nested")
        outer = _types.SimpleNamespace(markdown=None, data=inner)
        # Dict-style nesting is handled; object .data is not required to be.
        self.assertEqual(te._extract_markdown({"data": inner}), "# nested")
        self.assertEqual(te._extract_markdown(inner), "# nested")
        self.assertEqual(te._extract_markdown(outer), "")

    def test_legacy_success_envelope(self):
        result = {"success": True, "data": {"markdown": "# legacy"}}
        self.assertEqual(te._extract_markdown(result), "# legacy")
        self.assertEqual(te._extract_markdown({"markdown": None}), "")
        self.assertEqual(te._extract_markdown({"data": None}), "")

    def test_make_scraper_current_sdk(self):
        calls = {}

        class FakeFirecrawl:
            def __init__(self, api_key):
                calls["api_key"] = api_key

            def scrape(self, url, formats=None):
                calls["scrape"] = (url, formats)
                return _types.SimpleNamespace(markdown="# current")

        fake_module = _types.SimpleNamespace(Firecrawl=FakeFirecrawl)
        with patch.dict(sys.modules, {"firecrawl": fake_module}):
            scrape = te.make_scraper("fc-test")
            self.assertEqual(scrape("https://example.com/"), "# current")
        self.assertEqual(calls["api_key"], "fc-test")
        self.assertEqual(
            calls["scrape"], ("https://example.com/", ["markdown"])
        )

    def test_make_scraper_legacy_sdk(self):
        calls = {}

        class FakeFirecrawlApp:
            def __init__(self, api_key):
                calls["api_key"] = api_key

            def scrape_url(self, url):  # old SDK: formats= would TypeError
                calls["scrape_url"] = (url,)
                return {"data": {"markdown": "# legacy"}}

        # No Firecrawl attribute -> ImportError path -> legacy client.
        fake_module = _types.SimpleNamespace(FirecrawlApp=FakeFirecrawlApp)
        with patch.dict(sys.modules, {"firecrawl": fake_module}):
            scrape = te.make_scraper("fc-test")
            self.assertEqual(scrape("https://example.com/"), "# legacy")
        self.assertEqual(calls["scrape_url"], ("https://example.com/",))


class TestPipelineEdgeCases(unittest.TestCase):
    def test_manifest_contents_multiple_tables_and_error(self):
        def scrape(url):
            if "bad" in url:
                raise ValueError("nope")
            return MULTI_MD

        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            _results, manifest = te.process_urls(
                ["https://example.com/multi", "https://bad.example/"],
                scrape,
                out,
                now=datetime(2027, 1, 1, 12, 0, tzinfo=timezone.utc),
            )
            self.assertEqual(
                manifest["generated_at"], "2027-01-01T12:00:00+00:00"
            )
            self.assertEqual(
                [t["table_index"] for t in manifest["tables"]], [1, 2]
            )
            self.assertEqual(
                manifest["tables"][0]["file"],
                "example-com-multi-table-1.csv",
            )
            self.assertEqual(
                manifest["tables"][0]["columns"],
                [
                    {"name": "A", "type": "integer"},
                    {"name": "B", "type": "integer"},
                ],
            )
            self.assertEqual(
                manifest["tables"][1]["scraped_at"],
                "2027-01-01T12:00:00+00:00",
            )
            self.assertEqual(
                manifest["errors"],
                [{"url": "https://bad.example/", "error": "nope"}],
            )
            for entry in manifest["tables"]:
                self.assertTrue((out / entry["file"]).exists())

    def test_scrape_returning_none_is_ok_no_tables(self):
        with tempfile.TemporaryDirectory() as tmp:
            results, manifest = te.process_urls(
                ["https://example.com/"], lambda url: None, Path(tmp)
            )
            self.assertTrue(results[0].ok)
            self.assertEqual(manifest["tables"], [])
            self.assertEqual(manifest["errors"], [])

    def test_summary_output(self):
        results = [
            te.UrlResult(url="https://example.com/", ok=True, tables=2, rows=5),
            te.UrlResult(
                url="https://bad.example/", ok=False, error="boom"
            ),
        ]
        buf = io.StringIO()
        with redirect_stdout(buf):
            te.print_summary(results, Path("out"))
        text = buf.getvalue()
        self.assertIn("ok", text)
        self.assertIn("FAILED", text)
        self.assertIn("error: boom", text)
        self.assertIn("manifest.json", text)


class TestCliEdgeCases(unittest.TestCase):
    def test_urls_file_comments_blanks_and_crlf(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "urls.txt"
            path.write_bytes(
                b"# heading\r\n\r\nhttps://a.example/\r\n"
                b"   # indented comment\r\nhttps://b.example/\r\n"
            )
            self.assertEqual(
                te.read_urls_file(path),
                ["https://a.example/", "https://b.example/"],
            )

    def test_main_urls_file_plus_positional(self):
        seen = []

        def scrape(url):
            seen.append(url)
            return MULTI_MD

        with tempfile.TemporaryDirectory() as tmp:
            urls_file = Path(tmp) / "urls.txt"
            urls_file.write_text("# c\nhttps://file.example/\n")
            code = te.main(
                [
                    "https://cli.example/",
                    "--urls-file",
                    str(urls_file),
                    "--out-dir",
                    str(Path(tmp) / "out"),
                ],
                scrape=scrape,
            )
            self.assertEqual(code, 0)
            self.assertEqual(
                seen, ["https://cli.example/", "https://file.example/"]
            )

    def test_main_all_urls_fail_returns_1(self):
        def scrape(url):
            raise RuntimeError("down")

        with tempfile.TemporaryDirectory() as tmp:
            code = te.main(
                ["https://bad.example/", "--out-dir", tmp], scrape=scrape
            )
            self.assertEqual(code, 1)

    def test_main_without_api_key_returns_2(self):
        with tempfile.TemporaryDirectory() as tmp:
            old_cwd = os.getcwd()
            try:
                os.chdir(tmp)  # no .env here
                with patch.dict(os.environ, {}, clear=True):
                    code = te.main(["https://example.com/"])
            finally:
                os.chdir(old_cwd)
            self.assertEqual(code, 2)

    def test_load_dotenv_existing_env_wins(self):
        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / ".env"
            env_file.write_text(
                "# comment\nFIRECRAWL_API_KEY='from-file'\nOTHER=1\n"
            )
            with patch.dict(
                os.environ, {"FIRECRAWL_API_KEY": "from-env"}, clear=True
            ):
                te.load_dotenv(env_file)
                self.assertEqual(os.environ["FIRECRAWL_API_KEY"], "from-env")
                self.assertEqual(os.environ["OTHER"], "1")

    def test_slugify_root_and_query(self):
        self.assertEqual(te.slugify_url("https://example.com/"), "example-com")
        slug = te.slugify_url("https://example.com/a b?x=1")
        self.assertTrue(slug.startswith("example-com-a-b-"))


class TestReviewFixes(unittest.TestCase):
    """Regression tests for the cubic review findings on PR #6916."""

    def test_query_string_urls_get_distinct_stable_slugs(self):
        a = te.slugify_url("https://example.com/p?page=1")
        b = te.slugify_url("https://example.com/p?page=2")
        self.assertNotEqual(a, b)
        self.assertEqual(a, te.slugify_url("https://example.com/p?page=1"))
        self.assertTrue(a.startswith("example-com-p-"))
        # Plain URLs keep the readable slug (README sample filename).
        self.assertEqual(
            te.slugify_url("https://example.com/pricing"),
            "example-com-pricing",
        )

    def test_query_urls_do_not_overwrite_each_others_csv(self):
        def scrape(url):
            value = "one" if url.endswith("=1") else "two"
            return f"| V |\n|---|\n| {value} |\n"

        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            _results, manifest = te.process_urls(
                [
                    "https://example.com/p?page=1",
                    "https://example.com/p?page=2",
                    "https://example.com/p?page=1",  # exact repeat too
                ],
                scrape,
                out,
            )
            files = [t["file"] for t in manifest["tables"]]
            self.assertEqual(len(files), len(set(files)))
            contents = [(out / f).read_text() for f in files]
            self.assertIn("one", contents[0])
            self.assertIn("two", contents[1])
            self.assertIn("one", contents[2])

    def test_extra_cells_preserved_via_widening(self):
        md = "| A | B |\n|---|---|\n| 1 | 2 | 3 | 4 |\n| 5 | 6 |\n"
        (table,) = te.parse_markdown_tables(md)
        self.assertEqual(table.headers, ["A", "B", "column_3", "column_4"])
        self.assertEqual(
            table.rows, [["1", "2", "3", "4"], ["5", "6", "", ""]]
        )

    def test_csv_formula_injection_escaped_numbers_untouched(self):
        table = te.Table(
            headers=["=hdr", "Note", "Amount"],
            rows=[
                ["=2+5", "+SUM(A1:A2)", "-5"],
                ["@SUM(A1)", "-not-a-number", "-12.5"],
                ["plain", "safe", "3"],
            ],
        )
        types = {"=hdr": "string", "Note": "string", "Amount": "float"}
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "t.csv"
            te.write_table_csv(table, types, path)
            with path.open(newline="", encoding="utf-8") as fh:
                rows = list(csv.reader(fh))
        self.assertEqual(rows[0], ["'=hdr", "Note", "Amount"])
        self.assertEqual(rows[1], ["'=2+5", "'+SUM(A1:A2)", "-5.0"])
        self.assertEqual(rows[2], ["'@SUM(A1)", "'-not-a-number", "-12.5"])
        self.assertEqual(rows[3], ["plain", "safe", "3.0"])

    def test_mixed_fence_characters_do_not_close_block(self):
        md = (
            "~~~\n```\n| A |\n|---|\n| 1 |\n~~~\n\n"
            "```\n~~~\n| B |\n|---|\n| 2 |\n```\n\n"
            "| C |\n|---|\n| 3 |\n"
        )
        tables = te.parse_markdown_tables(md)
        self.assertEqual([t.headers for t in tables], [["C"]])

    def test_longer_fence_needs_longer_close(self):
        md = (
            "````\n```\n| A |\n|---|\n| 1 |\n````\n\n"
            "| B |\n|---|\n| 2 |\n"
        )
        tables = te.parse_markdown_tables(md)
        self.assertEqual([t.headers for t in tables], [["B"]])

    def test_header_only_and_all_empty_tables_keep_shape(self):
        (table,) = te.parse_markdown_tables("| A | B |\n|---|---|\n")
        self.assertEqual(table.headers, ["A", "B"])
        self.assertEqual(table.rows, [])
        empty = te.normalize_table(["", ""], [["", ""]])
        self.assertEqual(empty.headers, ["column_1", "column_2"])
        self.assertEqual(empty.rows, [])


if __name__ == "__main__":
    unittest.main()
