"""Differential checks for the network URL pattern validator experiment."""

from typing import Any, Callable, List, Tuple

import pytest

from experiment import builtin_ascii, clean, installed, nytro_ascii, validator
from firecrawl.v2.types import ScrapeOptions, _validate_network_url_patterns
from firecrawl.v2.methods.scrape import _prepare_scrape_request
from firecrawl.v2.methods.aio.scrape import _prepare_scrape_request as prepare_async


def _result(fn: Callable[[Any], Any], value: Any) -> Tuple:
    try:
        return ("return", fn(value) is value)
    except Exception as exc:  # Compare the public failure behavior too.
        return ("raise", type(exc), str(exc))


def _cases() -> List[Any]:
    long_url = "https://example.test/" + "a" * 1800
    cases = [
        ["https://example.test"],
        ["http://example.test/*", "https://*.example.test/api/**", "*://example.test/x"],
        [long_url],
        [long_url] * 10,
        [long_url, 42],
        [long_url + "\n"],
        [long_url + "🚀"],
        [long_url + "\u2028"],
        [long_url + "\u009f"],
        ["ftp://" + "a" * 300],
        ["*://" + "a" * 252],
        ["http://" + "a" * 248],
        ["http://" + "a" * 249],
        [],
        ["https://example.test"] * 10,
        ["https://example.test"] * 11,
        "https://example.test",
        None,
        [""],
        ["ftp://example.test"],
        ["https://"],
        ["https://example.test/é"],
        ["https://example.test/🚀"],
        ["https://example.test/" + "a" * 2027],
        ["https://example.test/" + "a" * 2028],
    ]

    # The validator also rejects C1 controls; probe their full range.
    for code in range(0x80, 0xA0):
        cases.append(["https://example.test/" + chr(code)])
    return cases


@pytest.fixture(params=["regex", "native", "builtin"])
def candidate(request):
    if request.param == "native" and clean is None:
        pytest.skip("build _nytro_globs to exercise the native path")
    return validator({"native": nytro_ascii, "regex": None, "builtin": builtin_ascii}[request.param])


def test_equivalence(candidate):
    for case in _cases():
        assert _result(candidate, case) == _result(_validate_network_url_patterns, case), case


def test_dispatch_only_long_ascii():
    scanned = []

    def record(url):
        scanned.append(url)
        return True

    short = "http://".ljust(255, "x")
    long = short + "x"
    urls = [short, short + "例", long]
    assert validator(record)(urls) is urls
    assert scanned == [long]


@pytest.mark.parametrize("code", [*range(33), 127])
def test_invalid_ascii_at_every_position(candidate, code):
    url = "https://example.test/".ljust(2048, "a")
    for pos in range(len(url)):
        with pytest.raises(ValueError, match="full URL glob"):
            candidate([url[:pos] + chr(code) + url[pos + 1:]])


@pytest.mark.asyncio
async def test_sdk_requests(candidate):
    args = {"formats": [{"type": "network", "urls": ["*://example.test/" + "x" * 500]}]}
    url = "https://example.org"
    expected = _prepare_scrape_request(url, ScrapeOptions(**args))
    with installed(candidate):
        assert _prepare_scrape_request(url, ScrapeOptions(**args)) == expected
        assert await prepare_async(url, ScrapeOptions(**args)) == expected
        invalid = {"type": "network", "urls": ["https://" + "x" * 500 + "\n"]}
        with pytest.raises(ValueError, match="full URL glob"):
            _prepare_scrape_request(url, ScrapeOptions(formats=[invalid]))
        with pytest.raises(ValueError, match="full URL glob"):
            await prepare_async(url, ScrapeOptions(formats=[invalid]))
