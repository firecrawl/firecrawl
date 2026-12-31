import pytest

from firecrawl.v2.methods.parse import _validate_parse_options_payload
from firecrawl.v2.types import ScrapeOptions, Viewport
from firecrawl.v2.utils.validation import (
    prepare_scrape_options,
    validate_scrape_options,
)


def test_prepare_scrape_options_rendering_controls():
    opts = ScrapeOptions(
        viewport=Viewport(width=1280, height=720),
        color_scheme="dark",
        wait_for="#content",
        dismiss_cookies=True,
        dismiss_popups=False,
        include_frames="auto",
    )

    payload = prepare_scrape_options(opts)
    assert payload is not None
    assert payload["viewport"] == {"width": 1280, "height": 720}
    assert payload["colorScheme"] == "dark"
    assert payload["waitFor"] == "#content"
    assert payload["dismissCookies"] is True
    assert payload["dismissPopups"] is False
    assert payload["includeFrames"] == "auto"


def test_validate_scrape_options_rejects_invalid_rendering_controls():
    with pytest.raises(ValueError, match="at most 60000"):
        validate_scrape_options(ScrapeOptions(wait_for=60001))

    with pytest.raises(ValueError, match="wait_for selector must not be empty"):
        validate_scrape_options(ScrapeOptions(wait_for="   "))

    with pytest.raises(ValueError, match="not a numeric string"):
        validate_scrape_options(ScrapeOptions(wait_for="2000"))

    with pytest.raises(ValueError, match="at most 2048"):
        validate_scrape_options(ScrapeOptions(wait_for="a" * 2049))

    with pytest.raises(ValueError, match="viewport.width"):
        validate_scrape_options(ScrapeOptions(viewport={"width": 100, "height": 720}))

    with pytest.raises(ValueError, match="viewport.height"):
        validate_scrape_options(ScrapeOptions(viewport={"width": 1280, "height": 5000}))


def test_parse_rejects_browser_rendering_controls():
    with pytest.raises(ValueError, match="waitFor"):
        _validate_parse_options_payload({"waitFor": "#content"})

    with pytest.raises(ValueError, match="viewport"):
        _validate_parse_options_payload({"viewport": {"width": 1280, "height": 720}})

    with pytest.raises(ValueError, match="colorScheme"):
        _validate_parse_options_payload({"colorScheme": "dark"})

    with pytest.raises(ValueError, match="dismissCookies"):
        _validate_parse_options_payload({"dismissCookies": True})

    with pytest.raises(ValueError, match="dismissPopups"):
        _validate_parse_options_payload({"dismissPopups": True})

    with pytest.raises(ValueError, match="includeFrames"):
        _validate_parse_options_payload({"includeFrames": "auto"})

    with pytest.raises(ValueError, match="includeFrames"):
        _validate_parse_options_payload({"includeFrames": False})


def test_client_methods_expose_rendering_control_kwargs():
    import inspect
    from firecrawl.v2.client import FirecrawlClient

    expected = {
        "viewport",
        "color_scheme",
        "wait_for",
        "dismiss_cookies",
        "dismiss_popups",
        "include_frames",
    }
    for method_name in (
        "scrape",
        "crawl",
        "start_crawl",
        "batch_scrape",
        "start_batch_scrape",
    ):
        sig = inspect.signature(getattr(FirecrawlClient, method_name))
        assert expected.issubset(sig.parameters), f"{method_name} missing rendering kwargs"

