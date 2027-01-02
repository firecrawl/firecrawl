"""Documents scraped with the detailed `images` format carry `imageDetails`."""

from firecrawl.v2.types import Document
from firecrawl.v2.utils.normalize import normalize_document_input

RAW_DOCUMENT = {
    "images": ["https://example.com/a.png", "https://example.com/b.svg"],
    "imageDetails": [
        {
            "url": "https://example.com/a.png",
            "alt": "A photo",
            "width": 640,
            "height": 480,
            "classification": "photography",
            "fileUrl": "https://files.example.com/a.png",
        },
        {"url": "https://example.com/b.svg", "alt": None},
    ],
    "metadata": {"title": "t"},
}


def test_image_details_are_kept_on_the_document():
    doc = Document(**normalize_document_input(dict(RAW_DOCUMENT)))

    assert doc.images == ["https://example.com/a.png", "https://example.com/b.svg"]
    assert doc.image_details is not None
    first, second = doc.image_details
    assert first.url == "https://example.com/a.png"
    assert first.alt == "A photo"
    assert (first.width, first.height) == (640, 480)
    assert first.classification == "photography"
    assert first.file_url == "https://files.example.com/a.png"
    assert second.alt is None
    assert second.width is None and second.file_url is None


def test_image_details_default_to_none_when_not_requested():
    doc = Document(**normalize_document_input({"markdown": "x"}))

    assert doc.image_details is None


def test_image_details_round_trip_in_camel_case():
    doc = Document(**normalize_document_input(dict(RAW_DOCUMENT)))

    dumped = doc.model_dump(by_alias=True, exclude_none=True)

    assert dumped["imageDetails"][0]["fileUrl"] == "https://files.example.com/a.png"


def test_detailed_image_is_exported_from_the_public_types_facade():
    import firecrawl.types as public_types
    from firecrawl.v2.types import DetailedImage

    assert public_types.DetailedImage is DetailedImage
    assert "DetailedImage" in public_types.__all__
