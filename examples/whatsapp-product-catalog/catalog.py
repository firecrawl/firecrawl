#!/usr/bin/env python3
"""Turn a small shop's website into a WhatsApp-ready product catalog.

The script crawls a shop or product-listing site with the Firecrawl Python SDK,
extracts products with a JSON schema (no CSS selectors), and writes two files:

* ``catalog.csv``       - columns ``name, price, description, link, image``
* ``promo_messages.txt`` - ready-to-send WhatsApp promo texts

Nothing here talks to the WhatsApp Business API: the outputs are plain files a
shop owner can import into WhatsApp Business (catalog) or copy into a chat.

Usage:
    export FIRECRAWL_API_KEY=fc-...
    python catalog.py --url https://shop.example.com --limit 25 \
        --include-path "/products/*" --exclude-path "/cart/*" \
        --out-dir out --shop-name "Acme Store"
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple
from urllib.parse import urljoin, urlparse, urlunsplit

DEFAULT_SHOP_NAME = "Our shop"
DEFAULT_LIMIT = 25
DEFAULT_PROMO_COUNT = 3
DEFAULT_PROMO_MAX_PRODUCTS = 10
MAX_DESCRIPTION_CHARS = 400

CATALOG_COLUMNS = ("name", "price", "description", "link", "image")

# JSON schema handed to Firecrawl. Schema-driven extraction keeps the example
# free of brittle CSS selectors and lets the same code work across shop themes.
PRODUCT_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "properties": {
        "products": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "Product name"},
                    "price": {
                        "type": "string",
                        "description": "Product price, for example '12.50 USD'",
                    },
                    "currency": {
                        "type": "string",
                        "description": "ISO 4217 currency code, for example USD",
                    },
                    "availability": {
                        "type": "string",
                        "description": "in stock, out of stock, or preorder",
                    },
                    "image_url": {
                        "type": "string",
                        "description": "Main product image URL",
                    },
                    "product_url": {
                        "type": "string",
                        "description": "Product detail page URL",
                    },
                    "description": {
                        "type": "string",
                        "description": "Short product description",
                    },
                },
                "required": ["name", "price", "product_url"],
            },
        }
    },
    "required": ["products"],
}

# ---------------------------------------------------------------------------
# Field normalization helpers
# ---------------------------------------------------------------------------

_CURRENCY_SYMBOLS: Tuple[Tuple[str, str], ...] = (
    ("US$", "USD"),
    ("CA$", "CAD"),
    ("A$", "AUD"),
    ("NZ$", "NZD"),
    ("R$", "BRL"),
    ("$", "USD"),
    ("€", "EUR"),
    ("£", "GBP"),
    ("₹", "INR"),
    ("₦", "NGN"),
    ("₽", "RUB"),
    ("¥", "JPY"),
    ("₩", "KRW"),
    ("₺", "TRY"),
    ("₫", "VND"),
    ("₱", "PHP"),
    ("₴", "UAH"),
    ("₪", "ILS"),
    ("฿", "THB"),
)

_CURRENCY_CODE_RE = re.compile(r"\b([A-Z]{3})\b")
_ZERO_DECIMAL_CURRENCIES = {"JPY", "KRW", "VND"}

_IN_STOCK = {
    "in stock",
    "instock",
    "in-stock",
    "available",
    "available now",
    "yes",
    "true",
    "on sale",
}
_OUT_OF_STOCK = {
    "out of stock",
    "outofstock",
    "out-of-stock",
    "sold out",
    "soldout",
    "sold-out",
    "unavailable",
    "not available",
    "no",
    "false",
}
_PREORDER = {"preorder", "pre-order", "pre order", "coming soon"}


def parse_price(raw: Any, default_currency: str = "") -> Tuple[str, str]:
    """Normalize a price into ``("12.50", "USD")``.

    Accepts numbers as well as strings such as ``"$12.50"``, ``"12,50 EUR"``
    or ``"1.234,56 €"``. Returns ``("", currency)`` when no number is found so
    callers can keep the product and render "ask for price".
    """
    currency = (default_currency or "").strip().upper()

    if raw is None:
        return "", currency
    if isinstance(raw, bool):
        return "", currency
    if isinstance(raw, (int, float)):
        return _format_amount(float(raw), currency), currency

    text = str(raw).strip()
    if not text:
        return "", currency

    code_match = _CURRENCY_CODE_RE.search(text)
    if code_match:
        currency = code_match.group(1)
    else:
        for symbol, code in _CURRENCY_SYMBOLS:
            if symbol in text:
                currency = code
                break

    number = re.sub(r"[^\d.,]", "", text)
    if not number or not any(ch.isdigit() for ch in number):
        return "", currency

    if "," in number and "." in number:
        if number.rfind(",") > number.rfind("."):
            number = number.replace(".", "").replace(",", ".")
        else:
            number = number.replace(",", "")
    elif "," in number:
        if re.fullmatch(r"\d+,\d{1,2}", number):
            number = number.replace(",", ".")
        else:
            number = number.replace(",", "")
    elif number.count(".") > 1:
        number = number.replace(".", "")

    try:
        amount = float(number)
    except ValueError:
        return "", currency

    return _format_amount(amount, currency), currency


def _format_amount(amount: float, currency: str) -> str:
    if currency in _ZERO_DECIMAL_CURRENCIES:
        return str(int(round(amount)))
    return f"{amount:.2f}"


def normalize_availability(raw: Any) -> str:
    """Map a raw availability value onto ``in stock`` / ``out of stock`` / ``preorder``."""
    if raw is None:
        return ""
    if isinstance(raw, bool):
        return "in stock" if raw else "out of stock"

    text = str(raw).strip().lower()
    if not text:
        return ""
    if text in _IN_STOCK:
        return "in stock"
    if text in _OUT_OF_STOCK:
        return "out of stock"
    if text in _PREORDER:
        return "preorder"
    return text


def _clean_text(value: Any) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        value = str(value)
    return re.sub(r"\s+", " ", value).strip()


def _truncate(text: str, limit: int = MAX_DESCRIPTION_CHARS) -> str:
    if len(text) <= limit:
        return text
    return text[: limit - 1].rstrip() + "…"


def absolute_url(value: Any, base_url: str = "") -> str:
    """Resolve a possibly relative URL against the page URL, dropping junk values."""
    if not isinstance(value, str):
        return ""
    candidate = value.strip()
    if not candidate or candidate.startswith(("data:", "javascript:")):
        return ""
    if base_url:
        candidate = urljoin(base_url, candidate)
    return candidate


def canonical_link(link: str) -> str:
    """Normalize a product link for dedupe (case of host, trailing slash, fragment)."""
    candidate = (link or "").strip()
    if not candidate:
        return ""
    parsed = urlparse(candidate)
    if not parsed.scheme or not parsed.netloc:
        return candidate.rstrip("/").lower()
    path = parsed.path.rstrip("/") or "/"
    return urlunsplit(
        (parsed.scheme.lower(), parsed.netloc.lower(), path, parsed.query, "")
    )


# ---------------------------------------------------------------------------
# Product model and extraction
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Product:
    name: str
    price: str
    currency: str
    availability: str
    description: str
    image: str
    link: str
    source_url: str = ""

    @property
    def price_label(self) -> str:
        if not self.price:
            return "ask for price"
        return f"{self.price} {self.currency}".strip()

    def content_hash(self) -> str:
        payload = "|".join(
            (
                self.name.strip().lower(),
                self.price.strip().lower(),
                self.image.strip().lower(),
            )
        )
        return hashlib.sha1(payload.encode("utf-8")).hexdigest()


@dataclass
class PageExtraction:
    url: str
    products: List[Product] = field(default_factory=list)
    skipped_items: int = 0


def _document_payload(document: Any) -> Any:
    if isinstance(document, dict):
        return document.get("json", document.get("data"))
    return getattr(document, "json", None)


def _document_url(document: Any) -> str:
    metadata = (
        document.get("metadata") if isinstance(document, dict) else getattr(document, "metadata", None)
    )
    candidates = []
    if metadata is not None:
        for key in ("source_url", "sourceUrl", "url"):
            value = metadata.get(key) if isinstance(metadata, dict) else getattr(metadata, key, None)
            if value:
                candidates.append(value)
    url = document.get("url") if isinstance(document, dict) else getattr(document, "url", None)
    if url:
        candidates.append(url)
    return candidates[0] if candidates else ""


def _document_description(document: Any) -> str:
    description = (
        document.get("description")
        if isinstance(document, dict)
        else getattr(document, "description", None)
    )
    return _clean_text(description)


def iter_raw_products(payload: Any) -> Iterable[Any]:
    """Yield raw product dicts from the shapes Firecrawl JSON extraction returns."""
    if payload is None:
        return
    if isinstance(payload, str):
        # Some responses arrive as a JSON string.
        try:
            payload = json.loads(payload)
        except ValueError:
            return
    if isinstance(payload, list):
        for item in payload:
            yield item
        return
    if isinstance(payload, dict):
        for key in ("products", "items", "product", "data", "results"):
            value = payload.get(key)
            if isinstance(value, list):
                for item in value:
                    yield item
                return
            if isinstance(value, dict):
                yield value
                return
        if any(k in payload for k in ("name", "title", "product_name")):
            yield payload


def products_from_document(document: Any) -> PageExtraction:
    """Map one crawled Firecrawl document onto normalized products.

    Tolerates missing fields, relative URLs and unexpected payload shapes; items
    without a usable name are counted in ``skipped_items`` instead of raising.
    """
    page_url = _document_url(document)
    page_description = _document_description(document)
    extraction = PageExtraction(url=page_url)

    payload = _document_payload(document)
    if payload is None:
        return extraction
    if not isinstance(payload, (dict, list, str)):
        raise ValueError(f"unexpected extraction payload type: {type(payload).__name__}")

    for raw in iter_raw_products(payload):
        if not isinstance(raw, dict):
            extraction.skipped_items += 1
            continue

        name = _clean_text(raw.get("name") or raw.get("title") or raw.get("product_name"))
        if not name:
            extraction.skipped_items += 1
            continue

        currency_hint = _clean_text(raw.get("currency")).upper()
        price, currency = parse_price(raw.get("price"), default_currency=currency_hint)
        availability = normalize_availability(raw.get("availability"))
        image = absolute_url(
            raw.get("image_url") or raw.get("image") or raw.get("imageUrl"), page_url
        )
        link = absolute_url(
            raw.get("product_url") or raw.get("url") or raw.get("link"), page_url
        ) or page_url
        description = _truncate(
            _clean_text(raw.get("description") or raw.get("summary")) or page_description
        )

        extraction.products.append(
            Product(
                name=name,
                price=price,
                currency=currency,
                availability=availability,
                description=description,
                image=image,
                link=link,
                source_url=page_url,
            )
        )

    return extraction


def dedupe_products(products: Sequence[Product]) -> Tuple[List[Product], int]:
    """Drop duplicate products by canonical URL and by content hash.

    Returns ``(unique_products, dropped_count)`` preserving first-seen order.
    """
    seen_links: set = set()
    seen_hashes: set = set()
    unique: List[Product] = []
    dropped = 0

    for product in products:
        link_key = canonical_link(product.link)
        content_key = product.content_hash()
        if (link_key and link_key in seen_links) or content_key in seen_hashes:
            dropped += 1
            continue
        if link_key:
            seen_links.add(link_key)
        seen_hashes.add(content_key)
        unique.append(product)

    return unique, dropped


# ---------------------------------------------------------------------------
# Outputs: CSV catalog and promo messages
# ---------------------------------------------------------------------------


def write_catalog_csv(products: Sequence[Product], path: Path) -> int:
    """Write the WhatsApp-catalog-shaped CSV and return the number of rows."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(CATALOG_COLUMNS)
        for product in products:
            writer.writerow(
                [
                    product.name,
                    product.price_label if product.price else "",
                    product.description,
                    product.link,
                    product.image,
                ]
            )
    return len(products)


def _ordered_in_stock(products: Sequence[Product]) -> List[Product]:
    sellable = [p for p in products if p.availability != "out of stock"]
    return sellable or list(products)


def generate_promo_messages(
    products: Sequence[Product],
    shop_name: str = DEFAULT_SHOP_NAME,
    limit: int = DEFAULT_PROMO_COUNT,
    max_products: int = DEFAULT_PROMO_MAX_PRODUCTS,
) -> List[str]:
    """Build deterministic, ready-to-send WhatsApp promo texts.

    Only in-stock products are promoted (all products are used when nothing is
    marked in stock). ``limit`` caps how many messages are returned.
    """
    if limit <= 0 or not products:
        return []

    shop = _clean_text(shop_name) or DEFAULT_SHOP_NAME
    sellable = _ordered_in_stock(products)
    out_of_stock = [p for p in products if p.availability == "out of stock"]
    messages: List[str] = []

    # 1. Featured picks.
    featured = sellable[:3]
    lines = [f"*{shop}* — featured this week", ""]
    for index, product in enumerate(featured, start=1):
        lines.append(f"{index}. *{product.name}* — {product.price_label}")
        if product.link:
            lines.append(f"   {product.link}")
    lines.extend(["", "Reply with the product name to order."])
    messages.append("\n".join(lines))

    # 2. Price list.
    listed = sellable[:max_products]
    lines = [f"*{shop}* — price list", ""]
    for product in listed:
        lines.append(f"• {product.name} — {product.price_label}")
    if len(sellable) > len(listed):
        lines.append(f"…and {len(sellable) - len(listed)} more in the catalog.")
    lines.extend(["", "Full catalog: catalog.csv"])
    messages.append("\n".join(lines))

    # 3. Ordering steps, plus a nudge when something is out of stock.
    lines = [f"*{shop}* — how to order", ""]
    lines.append("1. Reply with the product name and quantity.")
    lines.append("2. We confirm price and delivery.")
    lines.append("3. Pay on delivery or by transfer.")
    if out_of_stock:
        names = ", ".join(p.name for p in out_of_stock[:5])
        lines.extend(["", f"Out of stock right now: {names}. Ask us about restocks."])
    lines.extend(["", f"{len(sellable)} products ready to order."])
    messages.append("\n".join(lines))

    return messages[:limit]


def write_promo_messages(messages: Sequence[str], path: Path) -> int:
    """Write promo messages separated by a horizontal rule; returns the count."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    body = "\n\n---\n\n".join(messages)
    path.write_text(body + ("\n" if body else ""), encoding="utf-8")
    return len(messages)


# ---------------------------------------------------------------------------
# Crawl pipeline
# ---------------------------------------------------------------------------


class CatalogError(RuntimeError):
    """Raised when the crawl itself fails and no catalog can be produced."""


@dataclass
class CrawlConfig:
    url: str
    api_key: Optional[str] = None
    api_url: Optional[str] = None
    limit: int = DEFAULT_LIMIT
    include_paths: List[str] = field(default_factory=list)
    exclude_paths: List[str] = field(default_factory=list)
    sitemap: str = "include"
    timeout: Optional[int] = None
    poll_interval: int = 2
    shop_name: str = DEFAULT_SHOP_NAME
    promo_count: int = DEFAULT_PROMO_COUNT
    out_dir: Optional[str] = None


@dataclass
class RunSummary:
    pages_succeeded: int = 0
    pages_failed: int = 0
    pages_skipped: int = 0
    items_skipped: int = 0
    duplicates_dropped: int = 0
    products: int = 0

    def render(self) -> str:
        return (
            f"Pages: {self.pages_succeeded} succeeded, {self.pages_failed} failed, "
            f"{self.pages_skipped} skipped | Products: {self.products} "
            f"({self.duplicates_dropped} duplicates dropped, "
            f"{self.items_skipped} incomplete items skipped)"
        )


@dataclass
class CatalogResult:
    products: List[Product]
    messages: List[str]
    summary: RunSummary
    catalog_path: Optional[Path] = None
    promo_path: Optional[Path] = None


def build_crawl_kwargs(config: CrawlConfig) -> Dict[str, Any]:
    """Translate a :class:`CrawlConfig` into ``Firecrawl.crawl(**kwargs)`` args."""
    kwargs: Dict[str, Any] = {
        "url": config.url,
        "limit": config.limit,
        "sitemap": config.sitemap,
        "formats": [{"type": "json", "schema": PRODUCT_SCHEMA}],
        "poll_interval": config.poll_interval,
    }
    if config.include_paths:
        kwargs["include_paths"] = list(config.include_paths)
    if config.exclude_paths:
        kwargs["exclude_paths"] = list(config.exclude_paths)
    if config.timeout:
        kwargs["timeout"] = config.timeout
    return kwargs


def load_dotenv(path: Path) -> None:
    """Load ``KEY=VALUE`` lines from a .env file without requiring python-dotenv.

    Existing environment variables always win, so ``export`` still overrides.
    """
    path = Path(path)
    if not path.is_file():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and value and key not in os.environ:
            os.environ[key] = value


def build_client(config: CrawlConfig) -> Any:
    """Create the Firecrawl client (imported lazily so tests need no SDK)."""
    try:
        from firecrawl import Firecrawl
    except ImportError as exc:  # pragma: no cover - exercised only without deps
        raise CatalogError(
            "firecrawl-py is not installed. Run: pip install -r requirements.txt"
        ) from exc

    api_key = config.api_key or os.getenv("FIRECRAWL_API_KEY")
    if not api_key:
        raise CatalogError("Set FIRECRAWL_API_KEY (or pass --api-key) before running.")
    api_url = config.api_url or os.getenv("FIRECRAWL_API_URL") or None
    return Firecrawl(api_key=api_key, api_url=api_url)


def _crawl_page_errors(client: Any, job: Any) -> Tuple[List[str], List[str]]:
    """Best-effort fetch of crawl-level error and robots-blocked URLs."""
    job_id = getattr(job, "id", None)
    getter = getattr(client, "get_crawl_errors", None)
    if not job_id or not callable(getter):
        return [], []
    try:
        response = getter(job_id)
    except Exception as exc:  # pragma: no cover - network dependent
        print(f"  ! could not fetch crawl errors: {exc}", file=sys.stderr)
        return [], []

    errors: List[str] = []
    robots_blocked: List[str] = []
    raw_errors = getattr(response, "errors", None)
    if raw_errors is None and isinstance(response, dict):
        raw_errors = response.get("errors")
    for item in raw_errors or []:
        if isinstance(item, dict):
            errors.append(f"{item.get('url', '?')}: {item.get('error', 'error')}")
        else:
            errors.append(f"{getattr(item, 'url', '?')}: {getattr(item, 'error', 'error')}")

    raw_robots = getattr(response, "robots_blocked", None)
    if raw_robots is None and isinstance(response, dict):
        raw_robots = response.get("robots_blocked")
    robots_blocked.extend(str(url) for url in (raw_robots or []))
    return errors, robots_blocked


def run_catalog(config: CrawlConfig, client: Any) -> CatalogResult:
    """Crawl the shop, extract products, dedupe, and write the two outputs."""
    kwargs = build_crawl_kwargs(config)
    try:
        job = client.crawl(**kwargs)
    except Exception as exc:
        raise CatalogError(f"crawl failed for {config.url}: {exc}") from exc

    documents = list(getattr(job, "data", None) or [])
    summary = RunSummary()
    products: List[Product] = []

    for document in documents:
        url = _document_url(document) or "(unknown page)"
        try:
            extraction = products_from_document(document)
        except Exception as exc:
            summary.pages_failed += 1
            print(f"  ! {url}: {exc}", file=sys.stderr)
            continue

        summary.items_skipped += extraction.skipped_items
        if not extraction.products:
            summary.pages_skipped += 1
            continue

        summary.pages_succeeded += 1
        products.extend(extraction.products)

    error_messages, robots_blocked = _crawl_page_errors(client, job)
    summary.pages_failed += len(error_messages)
    summary.pages_skipped += len(robots_blocked)
    for message in error_messages:
        print(f"  ! crawl error: {message}", file=sys.stderr)

    unique, dropped = dedupe_products(products)
    summary.duplicates_dropped = dropped
    summary.products = len(unique)

    messages = generate_promo_messages(
        unique, shop_name=config.shop_name, limit=config.promo_count
    )

    catalog_path: Optional[Path] = None
    promo_path: Optional[Path] = None
    if config.out_dir:
        out = Path(config.out_dir)
        catalog_path = out / "catalog.csv"
        promo_path = out / "promo_messages.txt"
        write_catalog_csv(unique, catalog_path)
        write_promo_messages(messages, promo_path)

    return CatalogResult(
        products=unique,
        messages=messages,
        summary=summary,
        catalog_path=catalog_path,
        promo_path=promo_path,
    )


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Crawl a shop site and write a WhatsApp-ready catalog.csv + promo_messages.txt"
    )
    parser.add_argument("--url", required=True, help="Shop or product-listing URL to crawl")
    parser.add_argument(
        "--limit",
        type=int,
        default=int(os.getenv("CATALOG_PAGE_LIMIT", DEFAULT_LIMIT)),
        help=f"Maximum pages to crawl (default: {DEFAULT_LIMIT})",
    )
    parser.add_argument(
        "--include-path",
        action="append",
        default=[],
        dest="include_paths",
        metavar="GLOB",
        help="Only crawl URLs matching this path glob (repeatable)",
    )
    parser.add_argument(
        "--exclude-path",
        action="append",
        default=[],
        dest="exclude_paths",
        metavar="GLOB",
        help="Skip URLs matching this path glob (repeatable)",
    )
    parser.add_argument(
        "--shop-name",
        default=os.getenv("SHOP_NAME", DEFAULT_SHOP_NAME),
        help="Shop name used in promo messages",
    )
    parser.add_argument(
        "--promo-count",
        type=int,
        default=DEFAULT_PROMO_COUNT,
        help=f"How many promo messages to generate (default: {DEFAULT_PROMO_COUNT})",
    )
    parser.add_argument(
        "--out-dir",
        default=os.getenv("CATALOG_OUT_DIR", "out"),
        help="Directory for catalog.csv and promo_messages.txt (default: out)",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=None,
        help="Overall crawl timeout in seconds",
    )
    parser.add_argument("--api-key", default=None, help="Defaults to FIRECRAWL_API_KEY")
    parser.add_argument("--api-url", default=None, help="Defaults to FIRECRAWL_API_URL")
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    load_dotenv(Path(__file__).with_name(".env"))
    load_dotenv(Path.cwd() / ".env")
    args = build_parser().parse_args(argv)
    if args.limit <= 0:
        print("--limit must be positive", file=sys.stderr)
        return 2

    config = CrawlConfig(
        url=args.url,
        api_key=args.api_key,
        api_url=args.api_url,
        limit=args.limit,
        include_paths=list(args.include_paths or []),
        exclude_paths=list(args.exclude_paths or []),
        timeout=args.timeout,
        shop_name=args.shop_name,
        promo_count=args.promo_count,
        out_dir=args.out_dir,
    )

    try:
        client = build_client(config)
        result = run_catalog(config, client)
    except CatalogError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    print(result.summary.render())
    if result.catalog_path:
        print(f"wrote {result.catalog_path} ({len(result.products)} products)")
    if result.promo_path:
        print(f"wrote {result.promo_path} ({len(result.messages)} messages)")

    if not result.products:
        print("no products extracted — check --include-path/--exclude-path and the site's markup", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
