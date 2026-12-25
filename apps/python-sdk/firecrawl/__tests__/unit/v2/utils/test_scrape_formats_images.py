from firecrawl.v2.types import ScrapeFormats, ScrapeOptions
from firecrawl.v2.utils.validation import prepare_scrape_options


def _formats(scrape_formats: ScrapeFormats):
    return prepare_scrape_options(ScrapeOptions(formats=scrape_formats)).get("formats")


def test_images_flag_is_sent_alongside_default_markdown():
    assert _formats(ScrapeFormats(images=True)) == ["markdown", "images"]


def test_images_flag_alone_produces_an_images_only_request():
    assert _formats(ScrapeFormats(markdown=False, images=True)) == ["images"]


def test_images_flag_combines_with_the_other_boolean_flags():
    assert _formats(ScrapeFormats(html=True, links=True, images=True, emails=True)) == [
        "markdown",
        "html",
        "links",
        "images",
        "emails",
    ]


def test_images_flag_combines_with_an_explicit_formats_list():
    assert _formats(ScrapeFormats(formats=["summary"], images=True)) == [
        "summary",
        "markdown",
        "images",
    ]


def test_images_flag_defaults_to_not_requesting_images():
    assert "images" not in _formats(ScrapeFormats())
