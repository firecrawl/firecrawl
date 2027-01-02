"""Tests for direct scrape kwargs on batch_scrape() and start_batch_scrape()."""

import pytest

from firecrawl.v2.client import FirecrawlClient
from firecrawl.v2.types import RedactPIIOptions
import firecrawl.v2.methods.batch as batch_mod


@pytest.fixture
def client():
    return FirecrawlClient(api_key="fc-test", api_url="http://localhost:9")


class TestSyncBatchScrapeDirectKwargs:
    def test_start_batch_scrape_forwards_remaining_scrape_options(self, client, monkeypatch):
        captured = {}

        def fake_start_batch_scrape(http, urls, **kwargs):
            captured.update(kwargs)
            raise ConnectionError("captured")

        monkeypatch.setattr(batch_mod, "start_batch_scrape", fake_start_batch_scrape)

        with pytest.raises(ConnectionError):
            client.start_batch_scrape(
                ["https://example.com"],
                min_age=1000,
                redact_pii={"mode": "fast"},
                profile={"name": "agent", "save_changes": False},
                domain_tools=True,
                tool_detail="full",
            )

        options = captured["options"]
        assert options is not None
        assert options.min_age == 1000
        assert options.redact_pii == RedactPIIOptions(mode="fast")
        assert options.profile == {"name": "agent", "save_changes": False}
        assert options.domain_tools is True
        assert options.tool_detail == "full"

    def test_start_batch_scrape_maps_new_options_to_wire_payload(self, client, monkeypatch):
        captured = {}

        def fake_start_batch_scrape(http, urls, **kwargs):
            captured.update(kwargs)
            raise ConnectionError("captured")

        monkeypatch.setattr(batch_mod, "start_batch_scrape", fake_start_batch_scrape)

        with pytest.raises(ConnectionError):
            client.start_batch_scrape(
                ["https://example.com"],
                min_age=1000,
                redact_pii=True,
                profile={"name": "agent"},
                domain_tools=True,
                tool_detail="summary",
            )

        data = batch_mod.prepare_batch_scrape_request(
            ["https://example.com"], options=captured["options"]
        )
        assert data["minAge"] == 1000
        assert data["redactPII"] is True
        assert data["profile"] == {"name": "agent", "saveChanges": True}
        assert data["domainTools"] is True
        assert data["toolDetail"] == "summary"

    def test_start_batch_scrape_maps_structured_redact_pii_to_wire_payload(
        self, client, monkeypatch
    ):
        captured = {}

        def fake_start_batch_scrape(http, urls, **kwargs):
            captured.update(kwargs)
            raise ConnectionError("captured")

        monkeypatch.setattr(batch_mod, "start_batch_scrape", fake_start_batch_scrape)

        with pytest.raises(ConnectionError):
            client.start_batch_scrape(
                ["https://example.com"],
                redact_pii=RedactPIIOptions(mode="fast", replace_style="mask"),
            )

        data = batch_mod.prepare_batch_scrape_request(
            ["https://example.com"], options=captured["options"]
        )
        assert data["redactPII"] == {"mode": "fast", "replaceStyle": "mask"}

    def test_batch_scrape_forwards_remaining_scrape_options(self, client, monkeypatch):
        captured = {}

        def fake_batch_scrape(http, urls, **kwargs):
            captured.update(kwargs)
            raise ConnectionError("captured")

        monkeypatch.setattr(batch_mod, "batch_scrape", fake_batch_scrape)

        with pytest.raises(ConnectionError):
            client.batch_scrape(
                ["https://example.com"],
                min_age=500,
                redact_pii=RedactPIIOptions(mode="fast", replace_style="mask"),
                profile={"name": "agent", "save_changes": True},
                domain_tools=False,
                tool_detail="compact",
            )

        options = captured["options"]
        assert options is not None
        assert options.min_age == 500
        assert options.redact_pii == RedactPIIOptions(mode="fast", replace_style="mask")
        assert options.profile == {"name": "agent", "save_changes": True}
        assert options.domain_tools is False
        assert options.tool_detail == "compact"

    def test_new_options_in_signatures(self):
        import inspect

        for method in (FirecrawlClient.start_batch_scrape, FirecrawlClient.batch_scrape):
            params = inspect.signature(method).parameters
            for name in ("min_age", "redact_pii", "profile", "domain_tools", "tool_detail"):
                assert name in params, f"{method.__name__} missing {name}"
