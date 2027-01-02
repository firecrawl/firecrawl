import pytest

from firecrawl.v2.methods.parse import _prepare_parse_options_payload
from firecrawl.v2.methods.scrape import _prepare_scrape_request
from firecrawl.v2.types import Document, ParseOptions, ScrapeFormats, ScrapeOptions
from firecrawl.v2.utils.normalize import normalize_document_input


class TestRawBase64FormatRequest:
    def test_string_format_is_accepted_and_sent(self):
        options = ScrapeOptions(formats=["rawBase64"])
        data = _prepare_scrape_request("https://example.com", options)
        assert data["formats"] == ["rawBase64"]

    def test_snake_case_string_alias_is_camel_cased(self):
        options = ScrapeOptions(formats=["raw_base64"])
        data = _prepare_scrape_request("https://example.com", options)
        assert data["formats"] == ["rawBase64"]

    def test_object_format_passes_through(self):
        options = ScrapeOptions(formats=[{"type": "rawBase64"}])
        data = _prepare_scrape_request("https://example.com", options)
        assert data["formats"] == [{"type": "rawBase64"}]

    def test_object_snake_case_type_is_camel_cased(self):
        options = ScrapeOptions(formats=[{"type": "raw_base64"}])
        data = _prepare_scrape_request("https://example.com", options)
        assert data["formats"] == [{"type": "rawBase64"}]

    def test_combined_with_markdown(self):
        options = ScrapeOptions(formats=["markdown", "rawBase64"])
        data = _prepare_scrape_request("https://example.com", options)
        assert data["formats"] == ["markdown", "rawBase64"]

    def test_scrape_formats_container_accepts_raw_base64(self):
        options = ScrapeOptions(
            formats=ScrapeFormats(formats=["rawBase64"], markdown=False)
        )
        data = _prepare_scrape_request("https://example.com", options)
        assert data["formats"] == ["rawBase64"]


class TestRawBase64DocumentField:
    def test_raw_base64_is_preserved_on_document(self):
        raw = {"markdown": "# Body", "rawBase64": "aGVsbG8="}
        doc = Document(**normalize_document_input(raw))
        assert doc.raw_base64 == "aGVsbG8="

    def test_raw_base64_alias_is_accepted_directly(self):
        doc = Document.model_validate({"rawBase64": "aGVsbG8="})
        assert doc.raw_base64 == "aGVsbG8="

    def test_model_dump_uses_snake_case_field(self):
        doc = Document(**normalize_document_input({"rawBase64": "aGVsbG8="}))
        dumped = doc.model_dump(exclude_none=True)
        assert dumped == {"raw_base64": "aGVsbG8="}


class TestParseRejectsRawBase64:
    @pytest.mark.parametrize(
        "options",
        [
            ParseOptions(formats=["rawBase64"]),
            ParseOptions(formats=[{"type": "rawBase64"}]),
        ],
    )
    def test_parse_rejects_raw_base64(self, options):
        with pytest.raises(ValueError, match="rawBase64 output"):
            _prepare_parse_options_payload(options)
