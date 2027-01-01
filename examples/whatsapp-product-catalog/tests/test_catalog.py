"""Offline unit tests for the WhatsApp product catalog example.

No API key and no network access are needed: every Firecrawl response is a
small in-memory fake.
"""

from __future__ import annotations

import csv
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import catalog  # noqa: E402


def make_document(payload, url="https://shop.example.com/products/1", **extra):
    metadata = SimpleNamespace(source_url=url, url=url)
    return SimpleNamespace(json=payload, metadata=metadata, url=url, **extra)


class FakeClient:
    """Minimal stand-in for firecrawl.Firecrawl."""

    def __init__(self, job=None, errors=None, raise_on_crawl=None):
        self.job = job
        self.errors = errors
        self.raise_on_crawl = raise_on_crawl
        self.crawl_calls = []

    def crawl(self, **kwargs):
        self.crawl_calls.append(kwargs)
        if self.raise_on_crawl:
            raise self.raise_on_crawl
        return self.job

    def get_crawl_errors(self, job_id):
        if self.errors is None:
            return SimpleNamespace(errors=[], robots_blocked=[])
        return self.errors


# ---------------------------------------------------------------------------
# Price / availability normalization
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("$12.50", ("12.50", "USD")),
        ("12,50 EUR", ("12.50", "EUR")),
        ("1.234,56 €", ("1234.56", "EUR")),
        ("1,234.56 USD", ("1234.56", "USD")),
        (19.9, ("19.90", "")),
        (1500, ("1500.00", "")),
        ("1500 JPY", ("1500", "JPY")),
        ("", ("", "")),
        (None, ("", "")),
        ("ask us", ("", "")),
    ],
)
def test_parse_price_normalizes_common_formats(raw, expected):
    assert catalog.parse_price(raw) == expected


def test_parse_price_keeps_default_currency_when_price_has_no_symbol():
    assert catalog.parse_price("25", default_currency="ngn") == ("25.00", "NGN")


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("In Stock", "in stock"),
        (True, "in stock"),
        ("sold out", "out of stock"),
        (False, "out of stock"),
        ("Pre-Order", "preorder"),
        ("", ""),
        (None, ""),
    ],
)
def test_normalize_availability(raw, expected):
    assert catalog.normalize_availability(raw) == expected


# ---------------------------------------------------------------------------
# Extraction mapping
# ---------------------------------------------------------------------------


def test_products_from_document_maps_all_fields():
    document = make_document(
        {
            "products": [
                {
                    "name": "  Cotton Tote Bag ",
                    "price": "$12.50",
                    "availability": "In Stock",
                    "image_url": "/images/tote.jpg",
                    "product_url": "/products/tote-bag",
                    "description": "Sturdy\ncanvas tote",
                }
            ]
        },
        url="https://shop.example.com/collections/bags",
    )

    extraction = catalog.products_from_document(document)

    assert extraction.skipped_items == 0
    assert len(extraction.products) == 1
    product = extraction.products[0]
    assert product.name == "Cotton Tote Bag"
    assert product.price == "12.50"
    assert product.currency == "USD"
    assert product.price_label == "12.50 USD"
    assert product.availability == "in stock"
    assert product.description == "Sturdy canvas tote"
    assert product.image == "https://shop.example.com/images/tote.jpg"
    assert product.link == "https://shop.example.com/products/tote-bag"
    assert product.source_url == "https://shop.example.com/collections/bags"


def test_products_from_document_accepts_list_and_single_object_payloads():
    listing = make_document(
        [
            {"name": "Mug", "price": "8", "product_url": "https://shop.example.com/mug"},
            {"name": "Cap", "price": "15", "currency": "eur"},
        ],
        url="https://shop.example.com/shop",
    )
    single = make_document(
        {"name": "Kettle", "price": "40 USD", "image": "kettle.png"},
        url="https://shop.example.com/products/kettle",
    )

    assert [p.name for p in catalog.products_from_document(listing).products] == ["Mug", "Cap"]
    kettle = catalog.products_from_document(single).products[0]
    assert kettle.link == "https://shop.example.com/products/kettle"
    assert kettle.image == "https://shop.example.com/products/kettle.png"


def test_products_from_document_skips_incomplete_items_instead_of_failing():
    document = make_document(
        {
            "products": [
                {"name": "Valid", "price": "5 USD", "product_url": "/p/valid"},
                {"price": "5 USD", "product_url": "/p/no-name"},
                "not-a-dict",
            ]
        },
        url="https://shop.example.com/shop",
    )

    extraction = catalog.products_from_document(document)

    assert [p.name for p in extraction.products] == ["Valid"]
    assert extraction.skipped_items == 2


def test_products_from_document_without_json_payload_yields_nothing():
    document = SimpleNamespace(json=None, metadata=SimpleNamespace(source_url="https://shop.example.com"), url=None)
    extraction = catalog.products_from_document(document)
    assert extraction.products == []
    assert extraction.skipped_items == 0


def test_products_from_document_falls_back_to_page_description_and_url():
    document = make_document(
        {"products": [{"name": "Soap", "price": "3.00"}]},
        url="https://shop.example.com/products/soap",
        description="Cold process soap",
    )
    product = catalog.products_from_document(document).products[0]
    assert product.description == "Cold process soap"
    assert product.link == "https://shop.example.com/products/soap"


def test_products_from_document_rejects_unexpected_payload_types():
    with pytest.raises(ValueError):
        catalog.products_from_document(make_document(42))


# ---------------------------------------------------------------------------
# Dedupe
# ---------------------------------------------------------------------------


def _product(**overrides):
    base = dict(
        name="Tote Bag",
        price="12.50",
        currency="USD",
        availability="in stock",
        description="Canvas tote",
        image="https://shop.example.com/images/tote.jpg",
        link="https://shop.example.com/products/tote-bag",
        source_url="https://shop.example.com/collections/bags",
    )
    base.update(overrides)
    return catalog.Product(**base)


def test_dedupe_by_canonical_url():
    first = _product()
    second = _product(
        link="https://SHOP.example.com/products/tote-bag/#reviews",
        name="Tote Bag (listing copy)",
    )

    unique, dropped = catalog.dedupe_products([first, second])

    assert [p.link for p in unique] == [first.link]
    assert dropped == 1


def test_dedupe_by_content_hash_across_different_urls():
    first = _product()
    second = _product(link="https://shop.example.com/collections/bags/tote")

    unique, dropped = catalog.dedupe_products([first, second])

    assert len(unique) == 1
    assert dropped == 1


def test_dedupe_keeps_distinct_products_in_first_seen_order():
    tote = _product()
    mug = _product(name="Mug", price="8.00", link="https://shop.example.com/products/mug")

    unique, dropped = catalog.dedupe_products([tote, mug, tote])

    assert [p.name for p in unique] == ["Tote Bag", "Mug"]
    assert dropped == 1


# ---------------------------------------------------------------------------
# CSV output
# ---------------------------------------------------------------------------


def test_write_catalog_csv_uses_whatsapp_catalog_columns(tmp_path):
    products = [
        _product(description='Canvas tote, "heavy duty"'),
        _product(name="Mug", price="", link="https://shop.example.com/products/mug", image=""),
    ]
    path = tmp_path / "out" / "catalog.csv"

    rows_written = catalog.write_catalog_csv(products, path)

    assert rows_written == 2
    with path.open(encoding="utf-8", newline="") as handle:
        rows = list(csv.reader(handle))
    assert rows[0] == ["name", "price", "description", "link", "image"]
    assert rows[1] == [
        "Tote Bag",
        "12.50 USD",
        'Canvas tote, "heavy duty"',
        "https://shop.example.com/products/tote-bag",
        "https://shop.example.com/images/tote.jpg",
    ]
    # Missing price stays blank rather than rendering "ask for price".
    assert rows[2][1] == ""


def test_write_catalog_csv_handles_no_products(tmp_path):
    path = tmp_path / "catalog.csv"
    assert catalog.write_catalog_csv([], path) == 0
    assert path.read_text(encoding="utf-8").strip() == "name,price,description,link,image"


# ---------------------------------------------------------------------------
# Promo messages
# ---------------------------------------------------------------------------


def test_generate_promo_messages_is_deterministic_and_promotes_in_stock_items():
    products = [
        _product(name="Tote Bag"),
        _product(
            name="Winter Coat",
            price="80.00",
            availability="out of stock",
            link="https://shop.example.com/products/winter-coat",
            image="https://shop.example.com/images/coat.jpg",
        ),
        _product(
            name="Mug",
            price="8.00",
            link="https://shop.example.com/products/mug",
            image="https://shop.example.com/images/mug.jpg",
        ),
    ]

    messages = catalog.generate_promo_messages(products, shop_name="Acme Store", limit=3)

    assert len(messages) == 3
    assert messages == catalog.generate_promo_messages(products, shop_name="Acme Store", limit=3)
    featured, price_list, ordering = messages
    assert "Acme Store" in featured
    assert "Tote Bag" in featured and "12.50 USD" in featured
    assert "Mug" in featured
    assert "Winter Coat" not in featured
    assert "Tote Bag — 12.50 USD" in price_list
    assert "catalog.csv" in price_list
    assert "Out of stock right now: Winter Coat" in ordering


def test_generate_promo_messages_respects_limit_and_empty_input():
    products = [_product()]
    assert len(catalog.generate_promo_messages(products, limit=1)) == 1
    assert catalog.generate_promo_messages(products, limit=0) == []
    assert catalog.generate_promo_messages([], limit=3) == []


def test_write_promo_messages_separates_messages(tmp_path):
    path = tmp_path / "promo_messages.txt"
    count = catalog.write_promo_messages(["first", "second"], path)

    assert count == 2
    assert path.read_text(encoding="utf-8") == "first\n\n---\n\nsecond\n"


# ---------------------------------------------------------------------------
# Pipeline: crawl kwargs, partial failures, summary
# ---------------------------------------------------------------------------


def test_build_crawl_kwargs_passes_paths_limit_and_json_schema():
    config = catalog.CrawlConfig(
        url="https://shop.example.com",
        limit=10,
        include_paths=["/products/*"],
        exclude_paths=["/cart/*"],
    )

    kwargs = catalog.build_crawl_kwargs(config)

    assert kwargs["url"] == "https://shop.example.com"
    assert kwargs["limit"] == 10
    assert kwargs["include_paths"] == ["/products/*"]
    assert kwargs["exclude_paths"] == ["/cart/*"]
    assert kwargs["formats"][0]["type"] == "json"
    schema = kwargs["formats"][0]["schema"]
    assert set(schema["properties"]["products"]["items"]["required"]) >= {
        "name",
        "price",
        "product_url",
    }


def test_run_catalog_tolerates_bad_pages_and_writes_outputs(tmp_path):
    job = SimpleNamespace(
        id="job-1",
        status="completed",
        data=[
            make_document(
                {"products": [{"name": "Tote Bag", "price": "$12.50", "product_url": "/products/tote"}]},
                url="https://shop.example.com/products/tote",
            ),
            # Same product listed again on a collection page -> deduped.
            make_document(
                {"products": [{"name": "Tote Bag", "price": "$12.50", "product_url": "/products/tote"}]},
                url="https://shop.example.com/collections/bags",
            ),
            make_document(
                {"products": [{"name": "Mug", "price": "8 USD", "product_url": "/products/mug"}]},
                url="https://shop.example.com/products/mug",
            ),
            # Page with no extractable product.
            make_document({"products": []}, url="https://shop.example.com/about"),
            # Broken payload: must not kill the run.
            make_document(42, url="https://shop.example.com/broken"),
        ],
    )
    errors = SimpleNamespace(
        errors=[SimpleNamespace(url="https://shop.example.com/boom", error="timeout")],
        robots_blocked=["https://shop.example.com/private"],
    )
    client = FakeClient(job=job, errors=errors)
    config = catalog.CrawlConfig(
        url="https://shop.example.com",
        limit=5,
        shop_name="Acme Store",
        out_dir=str(tmp_path / "out"),
    )

    result = catalog.run_catalog(config, client)

    assert len(client.crawl_calls) == 1
    assert [p.name for p in result.products] == ["Tote Bag", "Mug"]
    summary = result.summary
    # The collection page still counts as succeeded: it yielded a (duplicate) product.
    assert (summary.pages_succeeded, summary.pages_failed, summary.pages_skipped) == (3, 2, 2)
    assert summary.duplicates_dropped == 1
    assert summary.products == 2
    assert "Pages: 3 succeeded, 2 failed, 2 skipped" in summary.render()

    catalog_path = tmp_path / "out" / "catalog.csv"
    promo_path = tmp_path / "out" / "promo_messages.txt"
    assert result.catalog_path == catalog_path
    assert result.promo_path == promo_path
    with catalog_path.open(encoding="utf-8", newline="") as handle:
        rows = list(csv.reader(handle))
    assert [row[0] for row in rows[1:]] == ["Tote Bag", "Mug"]
    assert "Acme Store" in promo_path.read_text(encoding="utf-8")


def test_run_catalog_raises_catalog_error_when_crawl_fails():
    client = FakeClient(raise_on_crawl=RuntimeError("401 Unauthorized"))
    config = catalog.CrawlConfig(url="https://shop.example.com")

    with pytest.raises(catalog.CatalogError, match="crawl failed"):
        catalog.run_catalog(config, client)


def test_run_catalog_works_without_error_endpoint(tmp_path):
    job = SimpleNamespace(
        id="job-2",
        status="completed",
        data=[make_document({"products": [{"name": "Soap", "price": "3 USD"}]})],
    )
    client = FakeClient(job=job)
    client.get_crawl_errors = None  # type: ignore[assignment]
    config = catalog.CrawlConfig(url="https://shop.example.com", out_dir=str(tmp_path))

    result = catalog.run_catalog(config, client)

    assert result.summary.pages_succeeded == 1
    assert result.summary.pages_failed == 0
    assert result.products[0].name == "Soap"


def test_main_reports_summary_and_writes_files(tmp_path, monkeypatch, capsys):
    job = SimpleNamespace(
        id="job-3",
        status="completed",
        data=[
            make_document(
                {"products": [{"name": "Tote Bag", "price": "$12.50", "product_url": "/products/tote"}]},
                url="https://shop.example.com/products/tote",
            )
        ],
    )
    monkeypatch.setattr(catalog, "build_client", lambda config: FakeClient(job=job))

    exit_code = catalog.main(
        [
            "--url",
            "https://shop.example.com",
            "--limit",
            "3",
            "--shop-name",
            "Acme Store",
            "--out-dir",
            str(tmp_path / "out"),
        ]
    )

    assert exit_code == 0
    stdout = capsys.readouterr().out
    assert "Pages: 1 succeeded, 0 failed, 0 skipped" in stdout
    assert (tmp_path / "out" / "catalog.csv").exists()
    assert (tmp_path / "out" / "promo_messages.txt").exists()


def test_main_fails_when_no_products_are_extracted(tmp_path, monkeypatch):
    job = SimpleNamespace(id="job-4", status="completed", data=[])
    monkeypatch.setattr(catalog, "build_client", lambda config: FakeClient(job=job))

    exit_code = catalog.main(["--url", "https://shop.example.com", "--out-dir", str(tmp_path)])

    assert exit_code == 1


def test_main_rejects_non_positive_limit():
    assert catalog.main(["--url", "https://shop.example.com", "--limit", "0"]) == 2


def test_load_dotenv_sets_missing_variables_only(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "# comment\nSHOP_NAME=Acme Store\nFIRECRAWL_API_KEY=\"fc-test\"\nEXISTING=from-file\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("EXISTING", "from-env")
    monkeypatch.delenv("SHOP_NAME", raising=False)
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)

    catalog.load_dotenv(env_file)

    assert os.environ["SHOP_NAME"] == "Acme Store"
    assert os.environ["FIRECRAWL_API_KEY"] == "fc-test"
    assert os.environ["EXISTING"] == "from-env"
    # Missing files are a no-op.
    catalog.load_dotenv(tmp_path / "nope.env")

