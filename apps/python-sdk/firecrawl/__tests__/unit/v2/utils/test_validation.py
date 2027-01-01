import pytest
from firecrawl.v2.types import (
    HighlightsFormat,
    JsonFormat,
    QueryFormat,
    QuestionFormat,
    ScrapeOptions,
    PDFParser,
)
from firecrawl.v2.utils.validation import validate_scrape_options, prepare_scrape_options


class TestValidateScrapeOptions:
    """Unit tests for validate_scrape_options function."""

    def test_validate_none_options(self):
        """Test validation with None options."""
        result = validate_scrape_options(None)
        assert result is None

    def test_validate_valid_options(self):
        """Test validation with valid options."""
        options = ScrapeOptions(
            formats=["markdown"],
            timeout=30000,
            wait_for=2000
        )
        result = validate_scrape_options(options)
        assert result == options

    def test_validate_invalid_timeout(self):
        """Test validation with invalid timeout."""
        options = ScrapeOptions(timeout=0)
        with pytest.raises(ValueError, match="Timeout must be positive"):
            validate_scrape_options(options)

    def test_validate_negative_timeout(self):
        """Test validation with negative timeout."""
        options = ScrapeOptions(timeout=-1000)
        with pytest.raises(ValueError, match="Timeout must be positive"):
            validate_scrape_options(options)

    def test_validate_invalid_wait_for(self):
        """Test validation with invalid wait_for."""
        options = ScrapeOptions(wait_for=-500)
        with pytest.raises(ValueError, match="wait_for must be non-negative"):
            validate_scrape_options(options)

    def test_validate_zero_wait_for(self):
        """Test validation with zero wait_for (should be valid)."""
        options = ScrapeOptions(wait_for=0)
        result = validate_scrape_options(options)
        assert result == options

    def test_validate_complex_options(self):
        """Test validation with complex options."""
        options = ScrapeOptions(
            formats=["markdown", "html"],
            headers={"User-Agent": "Test"},
            include_tags=["h1", "h2"],
            exclude_tags=["nav"],
            only_main_content=False,
            timeout=15000,
            wait_for=2000,
            mobile=True,
            skip_tls_verification=True,
            remove_base64_images=False,
            raw_html=True,
            screenshot_full_page=True
        )
        result = validate_scrape_options(options)
        assert result == options

    def test_validate_multiple_invalid_fields(self):
        """Test validation with multiple invalid fields."""
        options = ScrapeOptions(timeout=-1000, wait_for=-500)
        with pytest.raises(ValueError, match="Timeout must be positive"):
            validate_scrape_options(options)
        # Should fail on first invalid field (timeout)

    def test_validate_edge_cases(self):
        """Test validation with edge case values."""
        # Test with very large timeout
        options = ScrapeOptions(timeout=999999)
        result = validate_scrape_options(options)
        assert result == options

        # Test with maximum valid wait_for (60000 ms)
        options = ScrapeOptions(wait_for=60000)
        result = validate_scrape_options(options)
        assert result == options

        # Test with wait_for above API maximum
        with pytest.raises(ValueError, match="at most 60000"):
            validate_scrape_options(ScrapeOptions(wait_for=999999))


class TestPrepareScrapeOptions:
    """Unit tests for prepare_scrape_options function."""

    def test_prepare_none_options(self):
        """Test preparation with None options."""
        result = prepare_scrape_options(None)
        assert result is None

    def test_prepare_basic_options(self):
        """Test preparation with basic options."""
        options = ScrapeOptions(
            formats=["markdown", "video"],
            timeout=30000,
            wait_for=2000
        )
        result = prepare_scrape_options(options)
        
        assert isinstance(result, dict)
        assert "formats" in result
        assert "timeout" in result
        assert "waitFor" in result
        assert result["formats"] == ["markdown", "video"]
        assert result["timeout"] == 30000
        assert result["waitFor"] == 2000

    def test_prepare_top_level_check_prompt_injection(self):
        """check_prompt_injection is sent as the top-level checkPromptInjection."""
        result = prepare_scrape_options(
            ScrapeOptions(formats=["markdown"], check_prompt_injection=True)
        )

        assert result["checkPromptInjection"] is True
        assert "check_prompt_injection" not in result

    def test_prepare_json_format_check_prompt_injection_still_sent(self):
        """The deprecated json-format field keeps working."""
        result = prepare_scrape_options(
            ScrapeOptions(
                formats=[JsonFormat(prompt="Extract", check_prompt_injection=True)]
            )
        )

        assert result["formats"][0]["checkPromptInjection"] is True

    def test_prepare_snake_case_conversion(self):
        """Test snake_case to camelCase conversion."""
        options = ScrapeOptions(
            include_tags=["h1", "h2"],
            exclude_tags=["nav"],
            only_main_content=False,
            wait_for=2000,
            skip_tls_verification=True,
            remove_base64_images=False
            # Note: raw_html should be in formats array, not as a separate field
        )
        result = prepare_scrape_options(options)
    
        # Check conversions
        assert "includeTags" in result
        assert result["includeTags"] == ["h1", "h2"]
        assert "excludeTags" in result
        assert result["excludeTags"] == ["nav"]
        assert "onlyMainContent" in result
        assert result["onlyMainContent"] is False
        assert "waitFor" in result
        assert result["waitFor"] == 2000
        assert "skipTlsVerification" in result
        assert result["skipTlsVerification"] is True
        assert "removeBase64Images" in result
        assert result["removeBase64Images"] is False
        
        # Check that snake_case fields are not present
        assert "include_tags" not in result
        assert "exclude_tags" not in result
        assert "only_main_content" not in result
        assert "wait_for" not in result
        assert "skip_tls_verification" not in result
        assert "remove_base64_images" not in result

    def test_prepare_complex_options(self):
        """Test preparation with complex options."""
        options = ScrapeOptions(
            formats=["markdown", "html", "rawHtml"],
            headers={"User-Agent": "Test Bot"},
            include_tags=["h1", "h2", "h3"],
            exclude_tags=["nav", "footer"],
            only_main_content=False,
            timeout=15000,
            wait_for=2000,
            mobile=True,
            skip_tls_verification=True,
            remove_base64_images=False
        )
        result = prepare_scrape_options(options)
        
        # Check all fields are present and converted
        assert "formats" in result
        assert "headers" in result
        assert "includeTags" in result
        assert "excludeTags" in result
        assert "onlyMainContent" in result
        assert "timeout" in result
        assert "waitFor" in result
        assert "mobile" in result
        assert "skipTlsVerification" in result
        assert "removeBase64Images" in result
        
        # Check values
        assert result["formats"] == ["markdown", "html", "rawHtml"]
        assert result["headers"] == {"User-Agent": "Test Bot"}
        assert result["includeTags"] == ["h1", "h2", "h3"]
        assert result["excludeTags"] == ["nav", "footer"]
        assert result["onlyMainContent"] is False
        assert result["timeout"] == 15000
        assert result["waitFor"] == 2000
        assert result["mobile"] is True
        assert result["skipTlsVerification"] is True
        assert result["removeBase64Images"] is False

    def test_prepare_invalid_options(self):
        """Test preparation with invalid options (should raise error)."""
        options = ScrapeOptions(timeout=-1000)
        with pytest.raises(ValueError, match="Timeout must be positive"):
            prepare_scrape_options(options)

    def test_prepare_query_format_with_mode(self):
        """Test query format mode is preserved."""
        options = ScrapeOptions(
            formats=[QueryFormat(prompt="What is Firecrawl?", mode="directQuote")]
        )
        result = prepare_scrape_options(options)

        assert result["formats"] == [
            {"type": "query", "prompt": "What is Firecrawl?", "mode": "directQuote"}
        ]

    def test_prepare_question_and_highlights_formats(self):
        """Test question and highlights formats are preserved."""
        options = ScrapeOptions(
            formats=[
                QuestionFormat(question="What is Firecrawl?"),
                HighlightsFormat(query="What is Firecrawl?"),
            ]
        )
        result = prepare_scrape_options(options)

        assert result["formats"] == [
            {"type": "question", "question": "What is Firecrawl?"},
            {"type": "highlights", "query": "What is Firecrawl?"},
        ]

    def test_prepare_question_and_highlights_reject_empty_values(self):
        """Test question and highlights validation."""
        with pytest.raises(ValueError, match="question format requires"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "question", "question": ""}])
            )

        with pytest.raises(ValueError, match="highlights format requires"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "highlights", "query": ""}])
            )

    def test_prepare_query_format_rejects_direct_quote_boolean(self):
        """Test old query directQuote layout is rejected."""
        options = ScrapeOptions(
            formats=[
                {
                    "type": "query",
                    "prompt": "What is Firecrawl?",
                    "directQuote": True,
                }
            ]
        )

        with pytest.raises(ValueError, match="uses 'mode' instead of 'directQuote'"):
            prepare_scrape_options(options)

    def test_prepare_query_format_rejects_invalid_mode(self):
        """Test query mode validation."""
        options = ScrapeOptions(
            formats=[
                {
                    "type": "query",
                    "prompt": "What is Firecrawl?",
                    "mode": "quoted",
                }
            ]
        )

        with pytest.raises(ValueError, match="mode must be 'freeform' or 'directQuote'"):
            prepare_scrape_options(options)

    def test_prepare_empty_options(self):
        """Test preparation with empty options."""
        options = ScrapeOptions()  # All defaults
        result = prepare_scrape_options(options)
        
        # Should return dict with default values
        assert isinstance(result, dict)
        assert "onlyMainContent" in result
        assert result["onlyMainContent"] is True
        assert "mobile" in result
        assert result["mobile"] is False

    def test_prepare_none_values(self):
        """Test preparation with None values in options."""
        options = ScrapeOptions(
            formats=None,
            timeout=None,
            wait_for=None,
            include_tags=None,
            exclude_tags=None
        )
        result = prepare_scrape_options(options)
        
        # Should only include non-None values
        assert isinstance(result, dict)
        # Should have default values for required fields
        assert "onlyMainContent" in result
        assert "mobile" in result 

    def test_format_schema_conversion(self):
        """Test that Format schema is properly handled."""
        # Create a JsonFormat object with schema
        format_obj = JsonFormat(
            type="json",
            prompt="Extract product info",
            schema={"type": "object", "properties": {"name": {"type": "string"}}}
        )
        
        dumped = format_obj.model_dump()
        assert "schema" in dumped
        assert dumped["schema"] == {"type": "object", "properties": {"name": {"type": "string"}}} 

    def test_prepare_new_v2_fields(self):
        """Test preparation with new v2 fields."""
        from firecrawl.v2.types import Viewport, ScreenshotAction
        
        viewport = Viewport(width=1920, height=1080)
        screenshot_action = ScreenshotAction(
            type="screenshot",
            full_page=True,
            quality=90,
            viewport=viewport
        )
        
        options = ScrapeOptions(
            fast_mode=True,
            use_mock="test-mock",
            block_ads=False,
            store_in_cache=False,
            lockdown=True,
            web_bot_auth=True,
            max_age=7200000,  # 2 hours
            actions=[screenshot_action],
            parsers=["pdf"]
        )

        result = prepare_scrape_options(options)

        # Check new field conversions
        assert "fastMode" in result
        assert result["fastMode"] is True
        assert "useMock" in result
        assert result["useMock"] == "test-mock"
        assert "blockAds" in result
        assert result["blockAds"] is False
        assert "storeInCache" in result
        assert result["storeInCache"] is False
        assert "lockdown" in result
        assert result["lockdown"] is True
        assert "webBotAuth" in result
        assert result["webBotAuth"] is True
        assert "web_bot_auth" not in result
        assert "maxAge" in result
        assert result["maxAge"] == 7200000
        
        # Check actions conversion
        assert "actions" in result
        assert len(result["actions"]) == 1
        action = result["actions"][0]
        assert action["type"] == "screenshot"
        assert action["fullPage"] is True
        assert action["quality"] == 90
        assert "viewport" in action
        assert action["viewport"]["width"] == 1920
        assert action["viewport"]["height"] == 1080
        
        # Check parsers
        assert "parsers" in result
        assert result["parsers"] == ["pdf"]
        
        # Check that snake_case fields are not present
        assert "fast_mode" not in result
        assert "use_mock" not in result
        assert "block_ads" not in result
        assert "store_in_cache" not in result
        assert "max_age" not in result 

    def test_prepare_screenshot_extended_options(self):
        """Test screenshot selector, clip, format, and settle_animations normalization."""
        from firecrawl.v2.types import ScreenshotAction, ScreenshotClip, ScreenshotFormat

        options = ScrapeOptions(
            formats=[
                ScreenshotFormat(
                    selector="#hero",
                    format="webp",
                    quality=80,
                    settle_animations=False,
                ),
            ],
            actions=[
                ScreenshotAction(
                    clip=ScreenshotClip(x=10, y=20, width=640, height=480),
                    format="jpeg",
                    quality=85,
                    settle_animations=True,
                ),
            ],
        )

        result = prepare_scrape_options(options)
        assert result["formats"] == [
            {
                "type": "screenshot",
                "selector": "#hero",
                "format": "webp",
                "quality": 80,
                "settleAnimations": False,
            }
        ]
        assert result["actions"] == [
            {
                "type": "screenshot",
                "clip": {"x": 10, "y": 20, "width": 640, "height": 480},
                "format": "jpeg",
                "quality": 85,
                "settleAnimations": True,
            }
        ]

    def test_prepare_screenshot_raw_dicts_omit_none(self):
        """Test raw dict screenshot format/action normalization and None omission."""
        options = ScrapeOptions(
            formats=[
                {
                    "type": "screenshot",
                    "full_page": None,
                    "selector": ".card",
                    "format": "webp",
                    "settle_animations": False,
                },
            ],
            actions=[
                {
                    "type": "screenshot",
                    "clip": {"x": 0, "y": 50, "width": 300, "height": 200},
                    "settle_animations": None,
                    "format": "png",
                },
            ],
        )

        result = prepare_scrape_options(options)
        assert result["formats"] == [
            {
                "type": "screenshot",
                "selector": ".card",
                "format": "webp",
                "settleAnimations": False,
            }
        ]
        assert result["actions"] == [
            {
                "type": "screenshot",
                "clip": {"x": 0, "y": 50, "width": 300, "height": 200},
                "format": "png",
            }
        ]

    def test_prepare_screenshot_validation_rejects_invalid_options(self):
        """Test Python SDK enforces API screenshot conflicts, quality, selector, and clip caps."""
        with pytest.raises(ValueError, match="selector"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "screenshot", "full_page": True, "selector": "#hero"}])
            )
        with pytest.raises(ValueError, match="clip"):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[
                        {
                            "type": "screenshot",
                            "full_page": True,
                            "clip": {"x": 0, "y": 0, "width": 100, "height": 100},
                        }
                    ]
                )
            )
        with pytest.raises(ValueError, match="clip"):
            prepare_scrape_options(
                ScrapeOptions(
                    actions=[
                        {
                            "type": "screenshot",
                            "selector": "#hero",
                            "clip": {"x": 0, "y": 0, "width": 100, "height": 100},
                        }
                    ]
                )
            )
        with pytest.raises(ValueError, match="quality"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "screenshot", "quality": 0}])
            )
        with pytest.raises(ValueError, match="2048"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "screenshot", "selector": "a" * 2049}])
            )
        with pytest.raises(ValueError, match="40 megapixels"):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[
                        {
                            "type": "screenshot",
                            "clip": {"x": 0, "y": 0, "width": 10000, "height": 4001},
                        }
                    ]
                )
            )
        with pytest.raises(ValueError, match="16383"):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[
                        {
                            "type": "screenshot",
                            "format": "webp",
                            "clip": {"x": 0, "y": 0, "width": 16384, "height": 100},
                        }
                    ]
                )
            )
        with pytest.raises(ValueError, match="settleAnimations"):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[{"type": "screenshot", "settle_animations": "false"}]
                )
            )
        with pytest.raises(ValueError, match="fullPage"):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[{"type": "screenshot", "full_page": "true"}]
                )
            )

    def test_prepare_parsers_max_pages_dict(self):
        """Ensure parser dicts convert max_pages to maxPages."""
        options = ScrapeOptions(
            parsers=[{"type": "pdf", "max_pages": 3}]
        )

        result = prepare_scrape_options(options)

        assert "parsers" in result
        assert result["parsers"][0]["maxPages"] == 3
        assert "max_pages" not in result["parsers"][0]

    def test_prepare_parsers_max_pages_model(self):
        """Ensure parser models convert max_pages to maxPages."""
        parser = PDFParser(max_pages=5)
        options = ScrapeOptions(parsers=[parser])

        result = prepare_scrape_options(options)

        assert result["parsers"][0]["maxPages"] == 5

    def test_prepare_parsers_blocks_and_pages(self):
        """PDF parser blocks, pages, and page_markers are forwarded to the API."""
        parser = PDFParser(mode="auto", pages=True, blocks=True, page_markers=True)
        options = ScrapeOptions(parsers=[parser])

        result = prepare_scrape_options(options)

        assert result["parsers"][0] == {
            "type": "pdf",
            "mode": "auto",
            "pages": True,
            "blocks": True,
            "pageMarkers": True,
        }

        markers_options = ScrapeOptions(
            parsers=[{"type": "pdf", "page_markers": True}]
        )
        markers_result = prepare_scrape_options(markers_options)
        assert markers_result["parsers"][0]["pageMarkers"] is True
        assert "page_markers" not in markers_result["parsers"][0]

        dict_options = ScrapeOptions(
            parsers=[{"type": "pdf", "page_markdown": True, "blocks": True}]
        )
        dict_result = prepare_scrape_options(dict_options)
        assert dict_result["parsers"][0]["pages"] is True
        assert dict_result["parsers"][0]["blocks"] is True
        assert "page_markdown" not in dict_result["parsers"][0]
        assert "pageMarkdown" not in dict_result["parsers"][0]

        camel_options = ScrapeOptions(
            parsers=[{"type": "pdf", "pageMarkdown": True}]
        )
        camel_result = prepare_scrape_options(camel_options)
        assert camel_result["parsers"][0]["pages"] is True
        assert "pageMarkdown" not in camel_result["parsers"][0]

    def test_prepare_min_age_maps_to_camel_case(self):
        """min_age must be sent as minAge; the server drops the snake_case key."""
        options = ScrapeOptions(min_age=1000, max_age=5000)

        result = prepare_scrape_options(options)

        assert result["minAge"] == 1000
        assert "min_age" not in result
        assert result["maxAge"] == 5000

    def test_prepare_network_format_and_document_parsing(self):
        """network format validates urls and Document parses network responses."""
        from firecrawl.v2.types import Document, NetworkFormat

        options = ScrapeOptions(
            formats=[
                "markdown",
                NetworkFormat(urls=["https://api.example.com/v1/*"]),
            ]
        )
        result = prepare_scrape_options(options)
        assert result["formats"] == [
            "markdown",
            {"type": "network", "urls": ["https://api.example.com/v1/*"]},
        ]

        with pytest.raises(ValueError):
            ScrapeOptions(formats=["network"])

        with pytest.raises(ValueError, match="network format must be an object"):
            prepare_scrape_options(ScrapeOptions.model_construct(formats=["network"]))

        with pytest.raises(ValueError, match="1 to 10"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "network", "urls": []}])
            )

        with pytest.raises(ValueError):
            NetworkFormat(urls=[])

        with pytest.raises(ValueError, match="full URL glob"):
            NetworkFormat(urls=["https*://api.example.com/*"])

        with pytest.raises(ValueError, match="full URL glob"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "network", "urls": ["/relative/*"]}])
            )

        with pytest.raises(ValueError, match="full URL glob"):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[
                        {"type": "network", "urls": ["https://example.com/a\u0085b"]}
                    ]
                )
            )

        with pytest.raises(ValueError, match="only specify one network format"):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[
                        NetworkFormat(urls=["https://api.example.com/a*"]),
                        NetworkFormat(urls=["https://api.example.com/b*"]),
                    ]
                )
            )

        with pytest.raises(ValueError, match="network format cannot be combined with rawBase64"):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[
                        {"type": "rawBase64"},
                        {"type": "network", "urls": ["https://api.example.com/*"]},
                    ]
                )
            )

        from firecrawl.v2.types import SearchRequest
        from firecrawl.v2.methods.search import _validate_search_request
        from firecrawl.v2.methods.aio.search import (
            _validate_search_request as _validate_async_search_request,
        )

        search_req_with_network = SearchRequest(
            query="example",
            scrape_options=ScrapeOptions(
                formats=[NetworkFormat(urls=["https://api.example.com/*"])]
            ),
        )
        with pytest.raises(ValueError, match="network format is not supported for search"):
            _validate_search_request(search_req_with_network)
        with pytest.raises(ValueError, match="network format is not supported for search"):
            _validate_async_search_request(search_req_with_network)

        doc = Document.model_validate(
            {
                "markdown": "# Hello",
                "network": [
                    {
                        "url": "https://api.example.com/v1/items?page=1",
                        "status": 200,
                        "contentType": "application/json",
                        "body": '{"ok":true}',
                        "encoding": "utf8",
                    }
                ],
            }
        )
        assert doc.network is not None
        assert len(doc.network) == 1
        assert doc.network[0].content_type == "application/json"
        assert doc.network[0].encoding == "utf8"

        from firecrawl.v2.methods.parse import _validate_parse_options_payload

        with pytest.raises(ValueError, match="Parse uploads do not support network output"):
            _validate_parse_options_payload(
                {"formats": [{"type": "network", "urls": ["https://api.example.com/*"]}]}
            )

    def test_prepare_parse_contacts_and_links_formats(self):
        """ParseRulesFormat, LinksFormat, EmailsFormat, PhoneNumbersFormat serialize cleanly."""
        import firecrawl
        from firecrawl.types import (
            Document,
            EmailsFormat,
            LinksFormat,
            LinkWithText,
            ParseRule,
            ParseRulesFormat,
            PhoneNumbersFormat,
        )
        from firecrawl.v2.types import ParseFormat, ScrapeFormats
        from firecrawl.v2.utils.normalize import normalize_document_input

        assert firecrawl.__version__ == "4.63.0"
        assert ParseFormat is not ParseRulesFormat

        options = ScrapeOptions(
            formats=[
                "markdown",
                "emails",
                "phoneNumbers",
                "phone_numbers",
                LinksFormat(include_text=True),
                EmailsFormat(),
                PhoneNumbersFormat(),
                ParseRulesFormat(
                    rules={
                        "title": "h1",
                        "contactLink": 'a[href*="user@example.com"]@href',
                        "contactText": 'a[href*="user@example.com"]',
                        "items": ParseRule(
                            selector=".item",
                            type="list",
                            output={
                                "name": "h2",
                                "href": "a@href",
                                "raw": ParseRule(selector=".body", output="html"),
                            },
                        ),
                    }
                ),
            ]
        )
        result = prepare_scrape_options(options)
        assert result["formats"] == [
            "markdown",
            "emails",
            "phoneNumbers",
            "phoneNumbers",
            {"type": "links", "includeText": True},
            {"type": "emails"},
            {"type": "phoneNumbers"},
            {
                "type": "parse",
                "rules": {
                    "title": "h1",
                    "contactLink": 'a[href*="user@example.com"]@href',
                    "contactText": 'a[href*="user@example.com"]',
                    "items": {
                        "selector": ".item",
                        "type": "list",
                        "output": {
                            "name": "h2",
                            "href": "a@href",
                            "raw": {"selector": ".body", "output": "html"},
                        },
                    },
                },
            },
        ]

        # Raw dict snake_case and camelCase normalization for links, contacts, parse
        links_dict = {"type": "links", "include_text": True}
        emails_dict = {"type": "emails"}
        phone_dict = {"type": "phone_numbers"}
        parse_dict = {
            "type": "parse",
            "rules": {
                "heading": {"selector": "h1", "type": None, "output": "text"}
            },
        }
        dict_result = prepare_scrape_options(
            ScrapeOptions(
                formats=[
                    links_dict,
                    {"type": "links", "includeText": False},
                    {"type": "links", "include_text": None},
                    {"type": "links"},
                    LinksFormat(includeText=True),
                    LinksFormat(include_text=False),
                    LinksFormat(),
                    emails_dict,
                    phone_dict,
                    {"type": "phoneNumbers"},
                    parse_dict,
                ]
            )
        )
        assert dict_result["formats"] == [
            {"type": "links", "includeText": True},
            {"type": "links", "includeText": False},
            {"type": "links"},
            {"type": "links"},
            {"type": "links", "includeText": True},
            {"type": "links", "includeText": False},
            {"type": "links"},
            {"type": "emails"},
            {"type": "phoneNumbers"},
            {"type": "phoneNumbers"},
            {
                "type": "parse",
                "rules": {"heading": {"selector": "h1", "output": "text"}},
            },
        ]
        # Verify caller dicts are never mutated
        assert links_dict == {"type": "links", "include_text": True}
        assert emails_dict == {"type": "emails"}
        assert phone_dict == {"type": "phone_numbers"}
        assert parse_dict == {
            "type": "parse",
            "rules": {
                "heading": {"selector": "h1", "type": None, "output": "text"}
            },
        }

        # ParseRulesFormat strips None and detaches caller dict references
        mutable_rules = {"h": {"selector": "h1", "type": None, "output": None}}
        parsed_fmt = ParseRulesFormat(rules=mutable_rules)
        mutable_rules["h"]["selector"] = "h2"
        assert parsed_fmt.model_dump(exclude_none=True) == {
            "type": "parse",
            "rules": {"h": {"selector": "h1"}},
        }

        # Nested field count boundary: 1 parent + 99 children = 100 total fields succeeds
        nested_100 = {
            "parent": {
                "selector": ".parent",
                "output": {f"c{i}": "span" for i in range(99)},
            }
        }
        assert prepare_scrape_options(
            ScrapeOptions(formats=[ParseRulesFormat(rules=nested_100)])
        )["formats"] == [{"type": "parse", "rules": nested_100}]

        # ScrapeFormats booleans and explicit formats list
        sf_result = prepare_scrape_options(
            ScrapeOptions(
                formats=ScrapeFormats(
                    formats=[
                        "links",
                        LinksFormat(include_text=True),
                        EmailsFormat(),
                        PhoneNumbersFormat(),
                        ParseRulesFormat(rules={"title": "h1"}),
                    ],
                    markdown=False,
                    emails=True,
                    phone_numbers=True,
                )
            )
        )
        assert sf_result["formats"] == [
            "links",
            {"type": "links", "includeText": True},
            {"type": "emails"},
            {"type": "phoneNumbers"},
            {"type": "parse", "rules": {"title": "h1"}},
            "emails",
            "phoneNumbers",
        ]

        # 5-level nesting is allowed
        depth_5 = {
            "l1": {
                "selector": ".l1",
                "output": {
                    "l2": {
                        "selector": ".l2",
                        "output": {
                            "l3": {
                                "selector": ".l3",
                                "output": {
                                    "l4": {
                                        "selector": ".l4",
                                        "output": {"l5": "span"},
                                    }
                                },
                            }
                        },
                    }
                },
            }
        }
        assert prepare_scrape_options(
            ScrapeOptions(formats=[ParseRulesFormat(rules=depth_5)])
        )["formats"] == [{"type": "parse", "rules": depth_5}]

        # Document parsing via model_validate (camelCase), normalize_document_input, and snake_case kwargs
        raw_doc = {
            "markdown": "# Hello",
            "links": ["https://example.com/about"],
            "linksWithText": [{"url": "https://example.com/about", "text": "About Us"}],
            "emails": ["hello@example.com"],
            "phoneNumbers": ["+15551234567"],
            "parsed": {"title": "Hello", "items": [{"name": "One"}]},
        }
        doc_direct = Document.model_validate(raw_doc)
        assert doc_direct.links_with_text == [
            LinkWithText(url="https://example.com/about", text="About Us")
        ]
        assert doc_direct.emails == ["hello@example.com"]
        assert doc_direct.phone_numbers == ["+15551234567"]
        assert doc_direct.parsed == {"title": "Hello", "items": [{"name": "One"}]}

        raw_doc_snapshot = dict(raw_doc)
        doc_normalized = Document(**normalize_document_input(raw_doc))
        assert raw_doc == raw_doc_snapshot
        assert doc_normalized.links_with_text == doc_direct.links_with_text
        assert doc_normalized.emails == ["hello@example.com"]
        assert doc_normalized.phone_numbers == ["+15551234567"]
        assert doc_normalized.parsed == {"title": "Hello", "items": [{"name": "One"}]}

        from firecrawl.v2.utils.v1_compat import as_v1_result

        v1_doc = as_v1_result(doc_normalized)
        assert v1_doc["linksWithText"][0]["url"] == "https://example.com/about"
        assert v1_doc["linksWithText"][0]["text"] == "About Us"
        assert v1_doc["emails"] == ["hello@example.com"]
        assert v1_doc["phoneNumbers"] == ["+15551234567"]
        assert v1_doc["parsed"] == {"title": "Hello", "items": [{"name": "One"}]}

        doc_snake = Document(
            links_with_text=[LinkWithText(url="https://example.com", text="Home")],
            emails=["a@example.com"],
            phone_numbers=["+15550001111"],
            parsed={"k": "v"},
        )
        assert doc_snake.links_with_text[0].text == "Home"
        assert doc_snake.phone_numbers == ["+15550001111"]

    def test_prepare_parse_and_links_rejects_invalid_inputs(self):
        """Invalid parse rules, bare 'parse', duplicate parse, and invalid links/contact dicts raise ValueError."""
        from firecrawl.v2.types import LinksFormat, ParseRule, ParseRulesFormat, ScrapeFormats

        # Bare "parse" rejected everywhere
        with pytest.raises(ValueError, match="parse format must be an object"):
            ScrapeOptions(formats=["parse"])
        with pytest.raises(ValueError, match="parse format must be an object"):
            ScrapeFormats(formats=["parse"])
        with pytest.raises(ValueError, match="parse format must be an object"):
            validate_scrape_options(ScrapeOptions.model_construct(formats=["parse"]))
        with pytest.raises(ValueError, match="parse format must be an object"):
            prepare_scrape_options(ScrapeOptions.model_construct(formats=["parse"]))

        # Empty or non-dict rules rejected
        with pytest.raises(ValueError, match="at least one field"):
            ParseRulesFormat(rules={})
        with pytest.raises(ValueError, match="at least one field"):
            prepare_scrape_options(ScrapeOptions(formats=[{"type": "parse", "rules": {}}]))
        with pytest.raises(ValueError, match="non-empty object"):
            prepare_scrape_options(ScrapeOptions(formats=[{"type": "parse", "rules": None}]))

        # Duplicate parse formats rejected
        with pytest.raises(ValueError, match="only specify one parse format"):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[
                        ParseRulesFormat(rules={"a": "h1"}),
                        ParseRulesFormat(rules={"b": "h2"}),
                    ]
                )
            )
        with pytest.raises(ValueError, match="only specify one parse format"):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[
                        ParseRulesFormat(rules={"a": "h1"}),
                        {"type": "parse", "rules": {"b": "h2"}},
                    ]
                )
            )
        with pytest.raises(ValueError, match="only specify one parse format"):
            ScrapeFormats(
                formats=[
                    ParseRulesFormat(rules={"a": "h1"}),
                    {"type": "parse", "rules": {"b": "h2"}},
                ]
            )

        # Invalid rule field names, selectors, shorthand @attr, type, output, extra keys
        with pytest.raises(ValueError, match="Invalid parse rule field name"):
            ParseRulesFormat(rules={"__proto__": "h1"})
        with pytest.raises(ValueError, match="Invalid parse rule field name"):
            ParseRulesFormat(rules={"   ": "h1"})
        with pytest.raises(ValueError, match="must not be empty"):
            ParseRulesFormat(rules={"title": "   "})
        with pytest.raises(ValueError, match="CSS selector before '@'"):
            ParseRulesFormat(rules={"href": "@href"})
        with pytest.raises(ValueError, match="Invalid attribute name"):
            ParseRulesFormat(rules={"href": "a@123"})
        with pytest.raises(ValueError, match="Invalid CSS selector"):
            ParseRulesFormat(rules={"bad": "<div>"})
        for bad_selector in (
            "div[",
            "div]",
            "div[]",
            "div[   ]",
            "div:not(.a",
            "div)",
            "div[a=(b]",
            'a[href="unclosed',
            "div,",
            ",div",
            "div,,span",
            "div >",
            "div +, span",
        ):
            with pytest.raises(ValueError, match="Invalid CSS selector"):
                ParseRulesFormat(rules={"bad": bad_selector})

        # Valid complex CSS / pseudo-selectors pass structural validation
        valid_complex = {
            "has": "div:has(> p)",
            "contains": 'div:contains("a[b")',
            "nth": "ul li:nth-child(2n+1)",
            "multi": "h1, h2",
            "attr": 'a[title="it\'s (ok)"]@href',
            "escaped": r"div.foo\:bar",
        }
        assert ParseRulesFormat(rules=valid_complex).rules == valid_complex
        with pytest.raises(ValueError, match="at most 1000 characters"):
            ParseRulesFormat(rules={"long": "a" * 1001})
        with pytest.raises(ValueError, match="Unrecognized key"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "parse", "rules": {"a": "h1"}, "extra": True}])
            )
        with pytest.raises(ValueError, match="Unrecognized key"):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[{"type": "parse", "rules": {"a": {"selector": "h1", "foo": 1}}}]
                )
            )
        with pytest.raises(ValueError, match='Rule type must be "item" or "list"'):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[{"type": "parse", "rules": {"a": {"selector": "h1", "type": "single"}}}]
                )
            )
        with pytest.raises(ValueError, match='Rule output string must be'):
            ParseRule(selector="h1", output="markdown")
        with pytest.raises(ValueError, match="Invalid attribute name"):
            ParseRule(selector="a", output="@")
        with pytest.raises(ValueError, match="Invalid attribute name"):
            ParseRule(selector="a", output="@href\n")
        with pytest.raises(ValueError, match="Invalid attribute name"):
            ParseRulesFormat(rules={"a": {"selector": "a", "output": "@href\n"}})
        with pytest.raises(ValueError, match="Invalid attribute name"):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[{"type": "parse", "rules": {"a": {"selector": "a", "output": "@href\n"}}}]
                )
            )

        # Nesting depth > 5 rejected
        depth_6 = {
            "l1": {
                "selector": ".l1",
                "output": {
                    "l2": {
                        "selector": ".l2",
                        "output": {
                            "l3": {
                                "selector": ".l3",
                                "output": {
                                    "l4": {
                                        "selector": ".l4",
                                        "output": {
                                            "l5": {
                                                "selector": ".l5",
                                                "output": {"l6": "span"},
                                            }
                                        },
                                    }
                                },
                            }
                        },
                    }
                },
            }
        }
        with pytest.raises(ValueError, match="maximum nesting depth of 5"):
            ParseRulesFormat(rules=depth_6)

        # > 100 fields rejected (both flat and nested, plus standalone ParseRule with 100 children)
        too_many_fields = {f"f{i}": "p" for i in range(101)}
        with pytest.raises(ValueError, match="exceed 100 total fields"):
            ParseRulesFormat(rules=too_many_fields)
        nested_101 = {
            "parent": {
                "selector": ".parent",
                "output": {f"c{i}": "span" for i in range(100)},
            }
        }
        with pytest.raises(ValueError, match="exceed 100 total fields"):
            ParseRulesFormat(rules=nested_101)
        with pytest.raises(ValueError, match="exceed 100 total fields"):
            ParseRule(selector=".parent", output={f"c{i}": "span" for i in range(100)})

        # Invalid links / emails / phoneNumbers formats (including int/bool equality edge cases)
        with pytest.raises(ValueError, match="includeText.*boolean"):
            LinksFormat(include_text="yes")
        with pytest.raises(ValueError, match="includeText.*boolean"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "links", "includeText": "yes"}])
            )
        with pytest.raises(ValueError, match="includeText.*boolean"):
            validate_scrape_options(
                ScrapeOptions(formats=[{"type": "links", "includeText": "yes"}])
            )
        with pytest.raises(ValueError, match="includeText.*boolean"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "links", "include_text": True, "includeText": 1}])
            )
        with pytest.raises(ValueError, match="includeText.*boolean"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "links", "include_text": False, "includeText": 0}])
            )
        with pytest.raises(ValueError, match="conflicting"):
            prepare_scrape_options(
                ScrapeOptions(
                    formats=[{"type": "links", "include_text": True, "includeText": False}]
                )
            )
        with pytest.raises(ValueError, match="Unrecognized key"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "links", "extra": True}])
            )
        with pytest.raises(ValueError, match="Unrecognized key"):
            validate_scrape_options(
                ScrapeOptions(formats=[{"type": "emails", "extra": True}])
            )
        with pytest.raises(ValueError, match="Unrecognized key"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "emails", "extra": True}])
            )
        with pytest.raises(ValueError, match="Unrecognized key"):
            validate_scrape_options(
                ScrapeOptions(formats=[{"type": "phoneNumbers", "extra": True}])
            )
        with pytest.raises(ValueError, match="Unrecognized key"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "phoneNumbers", "extra": True}])
            )

    def test_network_url_pattern_validation_boundaries(self):
        from firecrawl.v2.types import NetworkFormat, _validate_network_url_patterns

        prefix = "https://example.com/"
        longest = prefix.ljust(2048, "a")
        patterns = ["*://例え.example/路径/*", longest]
        assert _validate_network_url_patterns(patterns) is patterns
        assert NetworkFormat(urls=["http://example.com/*"]).urls == ["http://example.com/*"]
        assert prepare_scrape_options(
            ScrapeOptions(formats=[{"type": "network", "urls": patterns}])
        )["formats"][0]["urls"] == patterns
        assert _validate_network_url_patterns([longest] * 10) == [longest] * 10
        with pytest.raises(ValueError, match="full URL glob"):
            _validate_network_url_patterns([longest, longest + "a"])

        for invalid_urls in ([], ["https://example.com"] * 11, "https://example.com"):
            with pytest.raises(ValueError, match="1 to 10"):
                _validate_network_url_patterns(invalid_urls)
        with pytest.raises(ValueError):
            NetworkFormat(urls=["https://example.com"] * 11)

    @pytest.mark.parametrize("invalid", [
        "https://", "https://example.com/\n", "https://example.com/a b",
        "https://example.com/a\tb", "https://example.com/a\x00b",
        "https://example.com/a\x1fb", "https://example.com/a\x7fb",
        "https://example.com/a\x80b", "https://example.com/a\x9fb",
        "https://example.com/a\u00a0b", "https://example.com/a\u2028b",
        " https://example.com", "ftp://example.com",
    ])
    def test_network_rejects_invalid_url_patterns(self, invalid):
        from firecrawl.v2.types import NetworkFormat

        with pytest.raises(ValueError, match="full URL glob"):
            NetworkFormat(urls=[invalid])
        with pytest.raises(ValueError, match="full URL glob"):
            prepare_scrape_options(
                ScrapeOptions(formats=[{"type": "network", "urls": [invalid]}])
            )
