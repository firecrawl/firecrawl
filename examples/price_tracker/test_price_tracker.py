"""Offline tests for the price tracker: no API key, no network.

Run with:  python -m unittest -v test_price_tracker
"""

from __future__ import annotations

import csv
import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from decimal import Decimal
from pathlib import Path
from unittest import mock
from urllib import error as url_error

import price_tracker as tracker


class FakeDocument:
    def __init__(self, payload):
        self.json = payload


class FakeClient:
    """Stands in for the Firecrawl client; records the calls it receives."""

    def __init__(self, results):
        self.results = results
        self.calls = []

    def scrape(self, url, **kwargs):
        self.calls.append((url, kwargs))
        result = self.results[url]
        if isinstance(result, Exception):
            raise result
        return FakeDocument(result)


def product(name="Widget", url="https://shop.example/widget", **kwargs):
    return tracker.Product(name=name, url=url, **kwargs)


class ParsePriceTests(unittest.TestCase):
    def test_reads_the_common_currency_formats(self):
        cases = {
            "$1,299.00": "1299.00",
            "1.299,00 EUR": "1299.00",
            "1 299,00": "1299.00",
            "€12,50": "12.50",
            "1299": "1299.00",
            "USD 42.5": "42.50",
            "£0.99": "0.99",
        }
        for raw, expected in cases.items():
            with self.subTest(raw=raw):
                self.assertEqual(tracker.parse_price(raw), Decimal(expected))

    def test_accepts_numbers_and_rejects_junk(self):
        self.assertEqual(tracker.parse_price(19.9), Decimal("19.90"))
        self.assertIsNone(tracker.parse_price("out of stock"))
        self.assertIsNone(tracker.parse_price(None))
        self.assertIsNone(tracker.parse_price(True))

    def test_rejects_non_finite_numbers(self):
        for raw in (float("nan"), float("inf"), "nan", "Infinity"):
            with self.subTest(raw=raw):
                self.assertIsNone(tracker.parse_price(raw))
                self.assertIsNone(tracker.parse_percent(raw))


class LoadProductsTests(unittest.TestCase):
    def write(self, payload):
        handle = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
        handle.write(json.dumps(payload))
        handle.close()
        self.addCleanup(Path(handle.name).unlink)
        return Path(handle.name)

    def test_reads_a_list_and_an_object_with_products(self):
        entry = {"name": "Widget", "url": "https://shop.example/widget", "target_price": "$10.00"}
        for payload in ([entry], {"products": [entry]}):
            with self.subTest(payload=payload):
                products = tracker.load_products(self.write(payload))
                self.assertEqual(len(products), 1)
                self.assertEqual(products[0].target_price, Decimal("10.00"))

    def test_rejects_a_missing_name_or_url(self):
        for entry in ({"url": "https://shop.example/widget"}, {"name": "Widget", "url": "ftp://x"}):
            with self.subTest(entry=entry):
                with self.assertRaises(tracker.ConfigError):
                    tracker.load_products(self.write([entry]))

    def test_rejects_unreadable_or_negative_numbers(self):
        for entry in (
            {"name": "W", "url": "https://shop.example/w", "target_price": "cheap"},
            {"name": "W", "url": "https://shop.example/w", "drop_threshold_percent": "lots"},
            {"name": "W", "url": "https://shop.example/w", "target_price": -5},
            {"name": "W", "url": "https://shop.example/w", "drop_threshold_percent": -1},
        ):
            with self.subTest(entry=entry):
                with self.assertRaises(tracker.ConfigError):
                    tracker.load_products(self.write([entry]))

    def test_rejects_a_missing_file(self):
        with self.assertRaises(tracker.ConfigError):
            tracker.load_products(Path("/nonexistent/products.json"))


class ChangeAndDropTests(unittest.TestCase):
    def test_change_percent_is_negative_when_the_price_falls(self):
        self.assertEqual(tracker.change_percent(Decimal("100"), Decimal("90")), Decimal("-10.00"))
        self.assertEqual(tracker.change_percent(Decimal("100"), Decimal("110")), Decimal("10.00"))
        self.assertIsNone(tracker.change_percent(None, Decimal("90")))

    def test_drop_respects_the_threshold_boundary(self):
        observation = tracker.Observation(
            product=product(drop_threshold_percent=Decimal("5")),
            price=Decimal("95"),
            currency="USD",
            availability="in stock",
            discount_percent=None,
            previous_price=Decimal("100"),
            change_percent=tracker.change_percent(Decimal("100"), Decimal("95")),
        )
        self.assertTrue(observation.dropped())

        smaller = tracker.Observation(
            product=product(drop_threshold_percent=Decimal("5")),
            price=Decimal("95.01"),
            currency="USD",
            availability="in stock",
            discount_percent=None,
            previous_price=Decimal("100"),
            change_percent=tracker.change_percent(Decimal("100"), Decimal("95.01")),
        )
        self.assertFalse(smaller.dropped())

    def test_a_first_observation_never_counts_as_a_drop(self):
        observation = tracker.Observation(
            product=product(),
            price=Decimal("10"),
            currency="USD",
            availability="",
            discount_percent=None,
            previous_price=None,
            change_percent=None,
        )
        self.assertFalse(observation.dropped())

    def test_the_default_threshold_applies_when_a_product_has_none(self):
        observation = tracker.Observation(
            product=product(),
            price=Decimal("90"),
            currency="USD",
            availability="",
            discount_percent=None,
            previous_price=Decimal("100"),
            change_percent=Decimal("-10.00"),
        )
        self.assertTrue(observation.dropped(Decimal("10")))
        self.assertFalse(observation.dropped(Decimal("11")))


class HistoryTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.path = Path(self.dir.name) / "history.csv"

    def row(self, url="https://shop.example/widget", price="10.00"):
        return {
            "scraped_at": "2026-12-29T00:00:00Z",
            "name": "Widget",
            "url": url,
            "price": price,
            "currency": "USD",
            "availability": "in stock",
            "discount_percent": "",
            "change_percent": "",
        }

    def test_writes_the_header_once_and_appends(self):
        tracker.append_history(self.path, [self.row(price="10.00")])
        tracker.append_history(self.path, [self.row(price="9.00")])

        lines = self.path.read_text(encoding="utf-8").splitlines()
        self.assertEqual(lines[0], ",".join(tracker.HISTORY_FIELDS))
        self.assertEqual(len(lines), 3)

    def test_creates_the_parent_directory(self):
        nested = Path(self.dir.name) / "runs" / "history.csv"
        tracker.append_history(nested, [self.row()])
        self.assertTrue(nested.exists())

    def test_previous_price_reads_the_last_row_for_that_url(self):
        tracker.append_history(self.path, [self.row(price="10.00"), self.row(url="https://other.example/p", price="1.00")])
        tracker.append_history(self.path, [self.row(price="9.50")])
        self.assertEqual(tracker.previous_price(self.path, "https://shop.example/widget"), Decimal("9.50"))
        self.assertIsNone(tracker.previous_price(self.path, "https://unknown.example/p"))

    def test_previous_price_is_none_before_the_first_run(self):
        self.assertIsNone(tracker.previous_price(self.path, "https://shop.example/widget"))


class SafeCellTests(unittest.TestCase):
    def test_neutralises_a_formula_in_scraped_text(self):
        self.assertEqual(tracker.safe_cell("=cmd|' /C calc'!A0"), "'=cmd|' /C calc'!A0")
        self.assertEqual(tracker.safe_cell("+1 555 0100"), "'+1 555 0100")
        self.assertEqual(tracker.safe_cell("@import"), "'@import")

    def test_neutralises_a_formula_behind_a_leading_control_character(self):
        # A cell that begins with a line feed, carriage return or tab is still
        # evaluated as a formula by some spreadsheets, so the prefix has to
        # cover them the same way it covers "=".
        for prefix in ("\n", "\r", "\t"):
            with self.subTest(prefix=repr(prefix)):
                self.assertEqual(
                    tracker.safe_cell(prefix + "=cmd"), "'" + prefix + "=cmd"
                )

    def test_leaves_ordinary_text_alone(self):
        self.assertEqual(tracker.safe_cell("Aeropress Go"), "Aeropress Go")
        self.assertEqual(tracker.safe_cell("in stock"), "in stock")

    def test_the_ledger_row_is_neutralised(self):
        observation = tracker.Observation(
            product=product(name="=HYPERLINK(\"http://x\")", url="https://shop.example/w"),
            price=Decimal("10.00"),
            currency="USD",
            availability="@cmd",
            discount_percent=None,
            previous_price=None,
            change_percent=None,
        )
        row = tracker.history_row(observation, "2026-12-29T00:00:00Z")
        self.assertTrue(row["name"].startswith("'="))
        self.assertTrue(row["availability"].startswith("'@"))
        self.assertEqual(row["url"], "https://shop.example/w")


class AlertPayloadTests(unittest.TestCase):
    def observation(self, previous="100.00", price="90.00", target=None):
        return tracker.Observation(
            product=product(target_price=target),
            price=Decimal(price),
            currency="USD",
            availability="in stock",
            discount_percent=None,
            previous_price=Decimal(previous) if previous else None,
            change_percent=tracker.change_percent(Decimal(previous), Decimal(price)) if previous else None,
        )

    def test_slack_payload_uses_text(self):
        payload = tracker.build_alert_payload(self.observation(), "https://hooks.slack.com/services/x")
        self.assertIn("text", payload)
        self.assertNotIn("content", payload)
        self.assertIn("Widget", payload["text"])
        self.assertIn("-10.00%", payload["text"])

    def test_discord_payload_uses_content(self):
        payload = tracker.build_alert_payload(self.observation(), "https://discord.com/api/webhooks/1/2")
        self.assertIn("content", payload)
        self.assertNotIn("text", payload)

    def test_target_crossing_is_named(self):
        payload = tracker.build_alert_payload(self.observation(target=Decimal("95")), "https://hooks.slack.com/x")
        self.assertIn("below target", payload["text"])

    def test_first_price_says_so(self):
        payload = tracker.build_alert_payload(self.observation(previous=None, price="90.00"), "https://hooks.slack.com/x")
        self.assertIn("first price recorded", payload["text"])


class SendAlertTests(unittest.TestCase):
    def test_dry_run_prints_and_sends_nothing(self):
        with mock.patch.object(tracker.url_request, "urlopen") as urlopen:
            with redirect_stdout(io.StringIO()) as printed:
                sent = tracker.send_alert("https://hooks.slack.com/x", {"text": "hello"}, dry_run=True)
        self.assertTrue(sent)
        urlopen.assert_not_called()
        self.assertIn("[dry-run]", printed.getvalue())

    def test_a_malformed_webhook_url_is_reported_not_raised(self):
        with redirect_stderr(io.StringIO()) as printed:
            sent = tracker.send_alert("not a url", {"text": "hello"})
        self.assertFalse(sent)
        self.assertIn("webhook failed", printed.getvalue())

    def test_a_webhook_failure_is_reported_not_raised(self):
        with mock.patch.object(tracker.url_request, "urlopen", side_effect=url_error.URLError("boom")):
            with redirect_stderr(io.StringIO()) as printed:
                sent = tracker.send_alert("https://hooks.slack.com/x", {"text": "hello"})
        self.assertFalse(sent)
        self.assertIn("webhook failed", printed.getvalue())


class RunTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.history = Path(self.dir.name) / "history.csv"
        self.products = [
            product(name="Drops", url="https://shop.example/drops"),
            product(name="Steady", url="https://shop.example/steady"),
            product(name="Broken", url="https://shop.example/broken"),
        ]
        self.client = FakeClient(
            {
                "https://shop.example/drops": {"price": 80, "currency": "USD", "availability": "in stock"},
                "https://shop.example/steady": {"price": 100, "currency": "USD", "availability": "in stock"},
                "https://shop.example/broken": tracker.ScrapeError("page had no price"),
            }
        )

    def seed(self):
        rows = [
            {"scraped_at": "2026-12-28T00:00:00Z", "name": "Drops", "url": "https://shop.example/drops", "price": "100.00", "currency": "USD", "availability": "", "discount_percent": "", "change_percent": ""},
            {"scraped_at": "2026-12-28T00:00:00Z", "name": "Steady", "url": "https://shop.example/steady", "price": "100.00", "currency": "USD", "availability": "", "discount_percent": "", "change_percent": ""},
        ]
        tracker.append_history(self.history, rows)

    def test_one_failure_does_not_stop_the_run_and_the_drop_alerts(self):
        self.seed()
        out = io.StringIO()
        err = io.StringIO()
        with mock.patch.object(tracker, "send_alert", return_value=True) as send:
            with redirect_stdout(out), redirect_stderr(err):
                code = tracker.run(self.products, self.history, "https://hooks.slack.com/x", False, self.client, out=out.write, err=err.write)

        self.assertEqual(code, 0)
        self.assertIn("2 scraped, 1 failed", out.getvalue())
        self.assertIn("page had no price", err.getvalue())
        self.assertEqual(send.call_count, 1)
        payload = send.call_args[0][1]
        self.assertIn("Drops", payload["text"])

    def test_the_ledger_gets_one_row_per_scraped_product(self):
        self.seed()
        out = io.StringIO()
        with mock.patch.object(tracker, "send_alert", return_value=True):
            with redirect_stdout(out), redirect_stderr(io.StringIO()):
                tracker.run(self.products, self.history, None, False, self.client, out=out.write, err=lambda _: None)

        with self.history.open(encoding="utf-8", newline="") as handle:
            rows = list(csv.DictReader(handle))
        self.assertEqual(len(rows), 4)
        drops = [row for row in rows if row["url"] == "https://shop.example/drops"]
        self.assertEqual(drops[-1]["price"], "80.00")
        self.assertEqual(drops[-1]["change_percent"], "-20.00")

    def test_dry_run_prints_without_a_webhook(self):
        self.seed()
        out = io.StringIO()
        with mock.patch.object(tracker, "send_alert", wraps=tracker.send_alert) as send:
            with redirect_stdout(out):
                tracker.run(self.products, self.history, None, True, self.client, out=lambda _: None, err=lambda _: None)
        self.assertEqual(send.call_count, 1)
        self.assertIn("[dry-run]", out.getvalue())

    def test_no_webhook_means_no_alert(self):
        self.seed()
        with mock.patch.object(tracker, "send_alert", return_value=True) as send:
            with redirect_stdout(io.StringIO()):
                tracker.run(self.products, self.history, None, False, self.client, out=lambda _: None, err=lambda _: None)
        send.assert_not_called()

    def test_the_scrape_asks_for_structured_json(self):
        with mock.patch.object(tracker, "send_alert", return_value=True):
            with redirect_stdout(io.StringIO()):
                tracker.run(self.products[:1], self.history, None, False, self.client, out=lambda _: None, err=lambda _: None)
        url, kwargs = self.client.calls[0]
        self.assertEqual(url, "https://shop.example/drops")
        self.assertEqual(kwargs["formats"][0]["type"], "json")
        self.assertEqual(kwargs["formats"][0]["schema"], tracker.PRODUCT_SCHEMA)

    def test_a_run_where_everything_fails_exits_non_zero(self):
        client = FakeClient({product_.url: tracker.ScrapeError("nope") for product_ in self.products})
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            code = tracker.run(self.products, self.history, None, False, client, out=lambda _: None, err=lambda _: None)
        self.assertEqual(code, 1)


class BuildClientTests(unittest.TestCase):
    def test_a_whitespace_only_key_is_rejected(self):
        with mock.patch.dict("os.environ", {"FIRECRAWL_API_KEY": "   "}):
            with self.assertRaises(tracker.ConfigError):
                tracker.build_client()


class ScrapeProductTests(unittest.TestCase):
    def test_rejects_a_document_without_structured_json(self):
        client = FakeClient({"https://shop.example/widget": None})
        with self.assertRaises(tracker.ScrapeError):
            tracker.scrape_product(client, product())

    def test_rejects_a_document_without_a_readable_price(self):
        client = FakeClient({"https://shop.example/widget": {"price": "call us"}})
        with self.assertRaises(tracker.ScrapeError):
            tracker.scrape_product(client, product())

    def test_reads_the_fields_it_needs(self):
        client = FakeClient(
            {"https://shop.example/widget": {"price": "$1,299.00", "currency": "USD", "availability": "in stock", "discount_percent": 15}}
        )
        observation = tracker.scrape_product(client, product())
        self.assertEqual(observation.price, Decimal("1299.00"))
        self.assertEqual(observation.currency, "USD")
        self.assertEqual(observation.discount_percent, Decimal("15.00"))


if __name__ == "__main__":
    unittest.main()
