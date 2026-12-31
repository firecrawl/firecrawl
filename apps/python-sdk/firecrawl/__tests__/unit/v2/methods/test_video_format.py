import pytest
from firecrawl.v2.types import ScrapeFormats, ScrapeOptions, VideoFormat
from firecrawl.v2.methods.scrape import _prepare_scrape_request


class TestVideoFormatRequestPreparation:
    def test_video_format_model_sends_max_resolution(self):
        options = ScrapeOptions(formats=[VideoFormat(max_resolution="480p")])
        data = _prepare_scrape_request("https://www.youtube.com/watch?v=abc", options)
        assert data["formats"] == [{"type": "video", "maxResolution": "480p"}]

    def test_video_format_dict_snake_case_is_camel_cased(self):
        options = ScrapeOptions(formats=[{"type": "video", "max_resolution": "720p"}])
        data = _prepare_scrape_request("https://www.youtube.com/watch?v=abc", options)
        assert data["formats"] == [{"type": "video", "maxResolution": "720p"}]

    def test_video_format_dict_camel_case_passes_through(self):
        options = ScrapeOptions(formats=[{"type": "video", "maxResolution": "1080p"}])
        data = _prepare_scrape_request("https://www.youtube.com/watch?v=abc", options)
        assert data["formats"] == [{"type": "video", "maxResolution": "1080p"}]

    def test_video_format_without_cap_sends_type_only(self):
        options = ScrapeOptions(formats=[VideoFormat()])
        data = _prepare_scrape_request("https://www.youtube.com/watch?v=abc", options)
        assert data["formats"] == [{"type": "video"}]

    def test_video_format_inside_scrape_formats(self):
        options = ScrapeOptions(
            formats=ScrapeFormats(
                formats=[VideoFormat(max_resolution="360p"), {"type": "video", "max_resolution": "240p"}],
                markdown=False,
            )
        )
        data = _prepare_scrape_request("https://www.youtube.com/watch?v=abc", options)
        assert data["formats"] == [
            {"type": "video", "maxResolution": "360p"},
            {"type": "video", "maxResolution": "240p"},
        ]

    def test_video_format_dict_drops_null_max_resolution(self):
        options = ScrapeOptions(formats=[{"type": "video", "max_resolution": None}])
        data = _prepare_scrape_request("https://www.youtube.com/watch?v=abc", options)
        assert data["formats"] == [{"type": "video"}]

    def test_video_format_dict_rejects_unknown_preset(self):
        options = ScrapeOptions(formats=[{"type": "video", "max_resolution": "500p"}])
        with pytest.raises(ValueError):
            _prepare_scrape_request("https://www.youtube.com/watch?v=abc", options)

    def test_video_format_rejects_unknown_preset(self):
        with pytest.raises(ValueError):
            VideoFormat(max_resolution="500p")
