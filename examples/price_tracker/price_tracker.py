#!/usr/bin/env python3
"""Track competitor product prices with Firecrawl structured extraction.

The script reads a list of products, asks Firecrawl for a structured price for
each one, appends the result to a CSV history file, and posts an alert when a
price drops past the product's threshold (or below a target price).

Only the Firecrawl Python SDK and the standard library are used. Every price
comparison works on ``Decimal``, so a 5% threshold means 5% and not 4.999.

Usage:
    export FIRECRAWL_API_KEY=fc-...
    python price_tracker.py --products products.json --webhook-url https://hooks.slack.com/...

Run ``python price_tracker.py --help`` for the flags, and see README.md for the
products file format, scheduling and the robots/terms note.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, Callable, Dict, List, Mapping, Optional, Sequence
from urllib import error as url_error
from urllib import parse as url_parse
from urllib import request as url_request

# The extraction schema sent with every scrape. Field names are what the CSV
# ledger and the alert payload use, so they stay stable.
PRODUCT_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "properties": {
        "product_name": {"type": "string"},
        "price": {"type": "number"},
        "currency": {"type": "string"},
        "availability": {"type": "string"},
        "discount_percent": {"type": "number"},
    },
    "required": ["price"],
}

HISTORY_FIELDS = [
    "scraped_at",
    "name",
    "url",
    "price",
    "currency",
    "availability",
    "discount_percent",
    "change_percent",
]

DEFAULT_HISTORY = "price_history.csv"
DEFAULT_THRESHOLD = Decimal("5")
WEBHOOK_TIMEOUT_SECONDS = 10

_CURRENCY_SYMBOLS = "$€£₹¥₽₩₺R$"
# A cell that starts with one of these runs as a formula when the ledger is
# opened in a spreadsheet, and product names and availability text come from
# the page.
_CSV_INJECTION_PREFIXES = ("=", "+", "-", "@", "\t", "\r", "\n")
# "1,299.00", "1.299,00", "1 299,00", "1299"
_NUMBER = re.compile(r"[0-9][0-9.,\s']*")


class ConfigError(Exception):
    """The products file or the history file cannot be used."""


class ScrapeError(Exception):
    """Firecrawl did not return a usable price for a product."""


@dataclass(frozen=True)
class Product:
    name: str
    url: str
    target_price: Optional[Decimal] = None
    drop_threshold_percent: Optional[Decimal] = None

    def threshold(self, default: Decimal) -> Decimal:
        return self.drop_threshold_percent if self.drop_threshold_percent is not None else default


@dataclass(frozen=True)
class Observation:
    """One scraped price for one product."""

    product: Product
    price: Decimal
    currency: str
    availability: str
    discount_percent: Optional[Decimal]
    previous_price: Optional[Decimal]
    change_percent: Optional[Decimal]

    def dropped(self, default_threshold: Decimal = DEFAULT_THRESHOLD) -> bool:
        """Whether the price fell by at least the product's threshold."""
        if self.change_percent is None:
            return False
        return self.change_percent <= -self.product.threshold(default_threshold)

    @property
    def below_target(self) -> bool:
        return self.product.target_price is not None and self.price <= self.product.target_price


def parse_price(raw: Any) -> Optional[Decimal]:
    """Read a price out of what a page or a model returned.

    Accepts numbers and strings such as ``"$1,299.00"``, ``"1.299,00 EUR"``,
    ``"1 299,00"`` or ``"1299"``. Returns ``None`` when no number is present.
    """
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float, Decimal)):
        try:
            value = Decimal(str(raw))
        except InvalidOperation:
            return None
        return value.quantize(Decimal("0.01")) if value.is_finite() else None

    text = str(raw).strip()
    if not text:
        return None

    match = _NUMBER.search(text)
    if match is None:
        return None
    number = match.group(0).replace(" ", "").replace("'", "").strip()
    number = number.rstrip(".,")

    if "." in number and "," in number:
        # The rightmost separator is the decimal one.
        if number.rfind(",") > number.rfind("."):
            number = number.replace(".", "").replace(",", ".")
        else:
            number = number.replace(",", "")
    elif "," in number:
        head, _, tail = number.rpartition(",")
        # "1,299" is a thousands separator, "12,50" is a decimal comma.
        number = f"{head}.{tail}" if len(tail) in (1, 2) and head else number.replace(",", "")
    elif number.count(".") > 1:
        number = number.replace(".", "")

    try:
        value = Decimal(number)
    except InvalidOperation:
        return None
    return value.quantize(Decimal("0.01")) if value.is_finite() else None


def parse_percent(raw: Any) -> Optional[Decimal]:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float, Decimal)):
        try:
            value = Decimal(str(raw))
        except InvalidOperation:
            return None
        return value.quantize(Decimal("0.01")) if value.is_finite() else None
    match = _NUMBER.search(str(raw))
    if match is None:
        return None
    try:
        value = Decimal(match.group(0).replace(",", "."))
    except InvalidOperation:
        return None
    return value.quantize(Decimal("0.01")) if value.is_finite() else None


def load_products(path: Path) -> List[Product]:
    """Read and validate the products file.

    The file is either a JSON list of objects or an object with a ``products``
    list. Every entry needs a ``name`` and an ``url``.
    """
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise ConfigError(f"products file not found: {path}") from exc
    except json.JSONDecodeError as exc:
        raise ConfigError(f"{path} is not valid JSON: {exc}") from exc

    entries = payload.get("products") if isinstance(payload, Mapping) else payload
    if not isinstance(entries, list) or not entries:
        raise ConfigError(f"{path} must contain a non-empty list of products")

    products: List[Product] = []
    for index, entry in enumerate(entries):
        where = f"{path} entry {index + 1}"
        if not isinstance(entry, Mapping):
            raise ConfigError(f"{where} must be an object")
        name = str(entry.get("name") or "").strip()
        url = str(entry.get("url") or "").strip()
        if not name:
            raise ConfigError(f"{where} has no name")
        if not url.startswith(("http://", "https://")):
            raise ConfigError(f"{where} has no http(s) url")
        target = entry.get("target_price")
        threshold = entry.get("drop_threshold_percent")
        target_price = None if target is None else parse_price(target)
        if target is not None and target_price is None:
            raise ConfigError(f"{where} has an unreadable target_price: {target!r}")
        if target_price is not None and target_price < 0:
            raise ConfigError(f"{where} has a negative target_price")
        drop_threshold = None if threshold is None else parse_percent(threshold)
        if threshold is not None and drop_threshold is None:
            raise ConfigError(f"{where} has an unreadable drop_threshold_percent: {threshold!r}")
        if drop_threshold is not None and drop_threshold < 0:
            raise ConfigError(f"{where} has a negative drop_threshold_percent")
        products.append(
            Product(
                name=name,
                url=url,
                target_price=target_price,
                drop_threshold_percent=drop_threshold,
            )
        )
    return products


def previous_price(history_path: Path, url: str) -> Optional[Decimal]:
    """The last price recorded for a URL, or None on the first run."""
    if not history_path.exists():
        return None
    last: Optional[Decimal] = None
    with history_path.open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            if row.get("url") != url:
                continue
            price = parse_price(row.get("price"))
            if price is not None:
                last = price
    return last


def change_percent(previous: Optional[Decimal], current: Decimal) -> Optional[Decimal]:
    """Percent change from the previous price, negative when the price fell."""
    if previous is None or previous == 0:
        return None
    return ((current - previous) / previous * 100).quantize(Decimal("0.01"))


def append_history(history_path: Path, rows: Sequence[Mapping[str, Any]]) -> None:
    """Append rows, writing the header once when the file is new."""
    if not rows:
        return
    history_path.parent.mkdir(parents=True, exist_ok=True)
    needs_header = not history_path.exists() or history_path.stat().st_size == 0
    with history_path.open("a", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=HISTORY_FIELDS)
        if needs_header:
            writer.writeheader()
        for row in rows:
            writer.writerow({field: row.get(field, "") for field in HISTORY_FIELDS})


def build_alert_payload(observation: Observation, webhook_url: Optional[str] = None) -> Dict[str, Any]:
    """A payload both Slack and Discord accept.

    Discord rejects unknown top-level keys, Slack reads ``text``, so the shape
    follows the webhook host.
    """
    previous = observation.previous_price
    change = observation.change_percent
    reason = "below target" if observation.below_target else "price drop"
    lines = [
        f"{observation.product.name}: {observation.currency} {observation.price}",
        f"was {observation.currency} {previous}" if previous is not None else "first price recorded",
    ]
    if change is not None:
        lines.append(f"{change:+.2f}% ({reason})")
    elif observation.below_target:
        lines.append(f"at or below the target of {observation.product.target_price}")
    lines.append(observation.product.url)
    text = "\n".join(lines)

    host = url_parse.urlparse(webhook_url or "").hostname or ""
    if host.endswith("discord.com") or host.endswith("discordapp.com"):
        return {"content": text}
    return {"text": text}


def send_alert(
    webhook_url: Optional[str], payload: Mapping[str, Any], dry_run: bool = False
) -> bool:
    """Post the payload. In dry-run mode it is printed and never sent."""
    body = json.dumps(payload, indent=2, sort_keys=True)
    if dry_run:
        destination = webhook_url or "(no webhook configured)"
        print(f"[dry-run] would post to {destination}:\n{body}")
        return True
    if not webhook_url:
        return False

    data = body.encode("utf-8")
    try:
        request = url_request.Request(
            webhook_url,
            data=data,
            headers={"Content-Type": "application/json", "User-Agent": "firecrawl-price-tracker/1.0"},
            method="POST",
        )
        with url_request.urlopen(request, timeout=WEBHOOK_TIMEOUT_SECONDS) as response:
            return 200 <= response.status < 300
    except (url_error.URLError, url_error.HTTPError, TimeoutError, ValueError) as exc:
        print(f"warning: webhook failed: {exc}", file=sys.stderr)
        return False


def build_client() -> Any:
    """Create the Firecrawl client, with a clear message when the SDK is missing."""
    try:
        from firecrawl import Firecrawl
    except ImportError as exc:  # pragma: no cover - depends on the environment
        raise ConfigError(
            "the Firecrawl Python SDK is not installed: pip install firecrawl-py"
        ) from exc

    api_key = os.environ.get("FIRECRAWL_API_KEY")
    if not api_key or not api_key.strip():
        raise ConfigError("set FIRECRAWL_API_KEY")
    return Firecrawl(api_key=api_key)


def scrape_product(client: Any, product: Product) -> Observation:
    """Ask Firecrawl for one product's price and turn it into an observation."""
    document = client.scrape(
        product.url,
        formats=[{"type": "json", "schema": PRODUCT_SCHEMA}],
        only_main_content=True,
    )
    extracted = getattr(document, "json", None)
    if not isinstance(extracted, Mapping):
        raise ScrapeError("no structured price in the response")

    price = parse_price(extracted.get("price"))
    if price is None:
        raise ScrapeError("the page carried no readable price")

    return Observation(
        product=product,
        price=price,
        currency=str(extracted.get("currency") or "").strip(),
        availability=str(extracted.get("availability") or "").strip(),
        discount_percent=parse_percent(extracted.get("discount_percent")),
        previous_price=None,
        change_percent=None,
    )


def safe_cell(value: str) -> str:
    """Neutralise a spreadsheet formula in text that came from the page."""
    text = str(value)
    return "'" + text if text.startswith(_CSV_INJECTION_PREFIXES) else text


def history_row(observation: Observation, scraped_at: str) -> Dict[str, Any]:
    return {
        "scraped_at": scraped_at,
        "name": safe_cell(observation.product.name),
        "url": safe_cell(observation.product.url),
        "price": f"{observation.price:.2f}",
        "currency": safe_cell(observation.currency),
        "availability": safe_cell(observation.availability),
        "discount_percent": "" if observation.discount_percent is None else f"{observation.discount_percent:.2f}",
        "change_percent": "" if observation.change_percent is None else f"{observation.change_percent:.2f}",
    }


def with_previous(observation: Observation, previous: Optional[Decimal]) -> Observation:
    return Observation(
        product=observation.product,
        price=observation.price,
        currency=observation.currency,
        availability=observation.availability,
        discount_percent=observation.discount_percent,
        previous_price=previous,
        change_percent=change_percent(previous, observation.price),
    )


def print_summary(
    observations: Sequence[Observation],
    failures: Sequence[tuple],
    out: Callable[[str], None],
    default_threshold: Decimal = DEFAULT_THRESHOLD,
) -> None:
    rows = [("product", "price", "change", "status")]
    for observation in observations:
        change = "" if observation.change_percent is None else f"{observation.change_percent:+.2f}%"
        if observation.below_target:
            status = "below target"
        elif observation.dropped(default_threshold):
            status = "dropped"
        elif observation.previous_price is None:
            status = "first run"
        else:
            status = "unchanged"
        rows.append((observation.product.name, f"{observation.price:.2f}", change, status))
    for name, message in failures:
        rows.append((name, "-", "-", f"failed: {message}"))

    widths = [max(len(str(row[column])) for row in rows) for column in range(len(rows[0]))]
    for row in rows:
        out("  ".join(str(cell).ljust(width) for cell, width in zip(row, widths)).rstrip())


def run(
    products: Sequence[Product],
    history_path: Path,
    webhook_url: Optional[str],
    dry_run: bool,
    client: Any,
    default_threshold: Decimal = DEFAULT_THRESHOLD,
    now: Optional[datetime] = None,
    out: Callable[[str], None] = print,
    err: Callable[[str], None] = lambda message: print(message, file=sys.stderr),
) -> int:
    """Scrape every product, record the history and alert on drops.

    A failure on one product is reported and the run continues. Returns 0 when
    at least one product was scraped, 1 otherwise.
    """
    scraped_at = (now or datetime.now(timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ")
    observations: List[Observation] = []
    failures: List[tuple] = []
    rows: List[Dict[str, Any]] = []

    for product in products:
        try:
            observation = with_previous(
                scrape_product(client, product), previous_price(history_path, product.url)
            )
        except Exception as exc:  # one bad page must not end the run
            failures.append((product.name, str(exc) or exc.__class__.__name__))
            err(f"{product.name}: {exc}")
            continue

        observations.append(observation)
        rows.append(history_row(observation, scraped_at))
        if (observation.dropped(default_threshold) or observation.below_target) and (
            webhook_url or dry_run
        ):
            send_alert(webhook_url, build_alert_payload(observation, webhook_url), dry_run)

    append_history(history_path, rows)
    print_summary(observations, failures, out, default_threshold)
    out(f"{len(observations)} scraped, {len(failures)} failed, history: {history_path}")
    return 0 if observations else 1


def parse_args(argv: Optional[Sequence[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Track competitor prices with Firecrawl.")
    parser.add_argument("--products", default="products.json", help="products file (JSON)")
    parser.add_argument("--history", default=DEFAULT_HISTORY, help="CSV ledger to append to")
    parser.add_argument("--webhook-url", default=os.environ.get("PRICE_ALERT_WEBHOOK_URL"), help="Slack or Discord webhook for drop alerts")
    parser.add_argument("--threshold", default=str(DEFAULT_THRESHOLD), help="default drop threshold in percent")
    parser.add_argument("--dry-run", action="store_true", help="print alerts instead of posting them")
    parser.add_argument("--limit", type=int, default=0, help="scrape at most N products")
    return parser.parse_args(argv)


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = parse_args(argv)
    try:
        products = load_products(Path(args.products))
        default_threshold = parse_percent(args.threshold)
        if default_threshold is None:
            raise ConfigError("--threshold must be a number")
        if args.limit > 0:
            products = products[: args.limit]
        client = build_client()
    except ConfigError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    return run(
        products,
        Path(args.history),
        args.webhook_url,
        args.dry_run,
        client,
        default_threshold=default_threshold,
    )


if __name__ == "__main__":
    raise SystemExit(main())
