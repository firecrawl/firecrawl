from firecrawl.v2.types import JsonFormat, ScrapeOptions
from firecrawl.v2.utils.validation import prepare_scrape_options

SCHEMA = {"type": "object", "properties": {"title": {"type": "string"}}}


def _json_format(fmt: JsonFormat) -> dict:
    formats = prepare_scrape_options(ScrapeOptions(formats=[fmt]))["formats"]
    assert len(formats) == 1
    return formats[0]


def test_prompt_only_json_format_does_not_send_null_fields():
    # The API validates these fields as optional strings/booleans, which do not
    # accept an explicit null, so unset fields must be left out of the payload.
    assert _json_format(JsonFormat(prompt="Extract the title")) == {
        "type": "json",
        "prompt": "Extract the title",
    }


def test_schema_only_json_format_does_not_send_null_fields():
    assert _json_format(JsonFormat(schema=SCHEMA)) == {
        "type": "json",
        "schema": SCHEMA,
    }


def test_deprecated_check_prompt_injection_is_still_sent_when_set():
    assert _json_format(JsonFormat(prompt="p", check_prompt_injection=True)) == {
        "type": "json",
        "prompt": "p",
        "checkPromptInjection": True,
    }


def test_explicit_false_check_prompt_injection_is_kept():
    assert _json_format(JsonFormat(prompt="p", check_prompt_injection=False))[
        "checkPromptInjection"
    ] is False


def test_json_format_dict_input_is_unchanged():
    assert _json_format({"type": "json", "prompt": "p"}) == {"type": "json", "prompt": "p"}
