#!/usr/bin/env python3
"""Extract structured product data from product pages with Firecrawl to CSV.

Each URL is scraped with a small JSON schema (name, price, currency,
availability, url). Missing fields are written as empty strings, and transient
scrape failures are retried with exponential backoff.

Examples:
    export FIRECRAWL_API_KEY=fc-...
    python extract_products.py --url https://example.com/product --out products.csv
    python extract_products.py --url https://a.example/p1 --url https://b.example/p2 --out products.csv
"""

from __future__ import annotations

import argparse
import csv
import logging
import math
import os
import sys
import time
from pathlib import Path
from typing import Optional

import requests
from dotenv import load_dotenv
from firecrawl import Firecrawl
from pydantic import BaseModel

logger = logging.getLogger("product-extract-to-csv")

FIELDS = ["name", "price", "currency", "availability", "url"]


class Product(BaseModel):
    """The product fields we try to extract from each page."""

    name: Optional[str] = None
    price: Optional[str] = None
    currency: Optional[str] = None
    availability: Optional[str] = None


def as_dict(value: object) -> dict:
    """Normalize the SDK's json result to a plain dict."""
    if isinstance(value, dict):
        return value
    for attr in ("model_dump", "dict"):
        method = getattr(value, attr, None)
        if callable(method):
            result = method()
            if isinstance(result, dict):
                return result
    return {}


def is_retryable(exc: Exception) -> bool:
    """Return True only for transient failures (transport errors, 408/429/5xx)."""
    status = getattr(exc, "status_code", None)
    if status is None:
        status = getattr(exc, "status", None)
    if isinstance(status, int):
        return status in (408, 429) or 500 <= status < 600
    return isinstance(exc, (OSError, requests.exceptions.RequestException))


def extract_product(
    client: Firecrawl,
    url: str,
    *,
    max_retries: int,
    retry_delay: float,
) -> dict:
    """Scrape a product page and return the extracted JSON object.

    Transient failures (rate limits, 5xx, transport errors) are retried with
    exponential backoff; deterministic 4xx errors and bad URLs are raised.
    """
    schema = {"type": "json", "schema": Product}
    attempt = 0
    while True:
        try:
            doc = client.scrape(url, formats=[schema])
            data = getattr(doc, "json", None)
            if data is None and isinstance(doc, dict):
                data = doc.get("json")
            result = as_dict(data)
            if not result:
                raise RuntimeError("Firecrawl returned no JSON object for this page")
            return result
        except Exception as exc:  # noqa: BLE001 - SDK raises several error types
            attempt += 1
            if attempt > max_retries or not is_retryable(exc):
                raise
            delay = retry_delay * (2 ** (attempt - 1))
            status = getattr(exc, "status_code", None)
            if status == 429:
                logger.warning("Rate limited (HTTP 429); retrying in %.1fs", delay)
            else:
                logger.warning("Extraction failed (%s); retrying in %.1fs", exc, delay)
            time.sleep(delay)


def to_row(data: dict, url: str) -> dict:
    """Keep the CSV columns; missing values become '', url is the requested page."""
    row = {}
    for field in FIELDS:
        if field == "url":
            continue
        value = data.get(field)
        row[field] = "" if value is None else str(value).strip()
    row["url"] = url
    return row


def write_rows(path: Path, rows: list, *, append: bool) -> None:
    exists = path.exists() and path.stat().st_size > 0
    mode = "a" if (append and exists) else "w"
    with path.open(mode, newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS)
        if mode == "w" or not exists:
            writer.writeheader()
        writer.writerows(rows)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Extract structured product data from product pages and save it as CSV.",
    )
    parser.add_argument(
        "--url",
        action="append",
        required=True,
        help="Product page URL; repeat the flag to process several pages",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=Path("products.csv"),
        help="CSV output path (default: products.csv)",
    )
    parser.add_argument(
        "--append",
        action="store_true",
        help="Append to an existing CSV instead of overwriting it",
    )
    parser.add_argument("--max-retries", type=int, default=3, help="Retries per scrape (default: 3)")
    parser.add_argument(
        "--retry-delay",
        type=float,
        default=2.0,
        help="Base delay in seconds for exponential backoff (default: 2.0)",
    )
    return parser.parse_args()


def main() -> int:
    load_dotenv()
    args = parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    api_key = (os.getenv("FIRECRAWL_API_KEY") or "").strip()
    if not api_key:
        logger.error("FIRECRAWL_API_KEY is not set. Copy .env.example to .env and add your key.")
        return 2
    if args.max_retries < 0:
        logger.error("--max-retries must be zero or greater")
        return 2
    if not math.isfinite(args.retry_delay) or args.retry_delay < 0:
        logger.error("--retry-delay must be a non-negative finite number")
        return 2

    client = Firecrawl(api_key=api_key)
    rows = []
    failed = 0

    for url in args.url:
        try:
            data = extract_product(
                client, url, max_retries=args.max_retries, retry_delay=args.retry_delay
            )
        except Exception as exc:  # noqa: BLE001 - keep going with the other URLs
            failed += 1
            logger.error("Skipping %s: %s", url, exc)
            continue
        row = to_row(data, url)
        rows.append(row)
        logger.info("OK %s -> %s", url, row)

    if rows:
        write_rows(args.out, rows, append=args.append)
        logger.info("Wrote %d row(s) to %s", len(rows), args.out)
    else:
        logger.error("No rows extracted; nothing written")

    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
