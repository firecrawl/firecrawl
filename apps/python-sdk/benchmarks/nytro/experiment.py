"""Optional network glob prototype for the benchmark process only."""

import re
from contextlib import contextmanager
from unittest.mock import patch

from firecrawl.v2 import types
from firecrawl.v2.utils import validation

try:
    from _nytro_globs import clean
except ImportError:
    clean = None

# Same regex as #6665. Only printable ASCII can use the byte-based kernel.
GLOB = re.compile(r"(?:https?|\*)://[^\s\x00-\x1f\x7f-\x9f]+")
SCHEMES = ("http://", "https://", "*://")
MIN_NATIVE_LENGTH = 256


def validator(scan_ascii):
    """Use the supplied ASCII predicate for long patterns, or None for regex only."""
    def validate(urls):
        if not isinstance(urls, list) or not 1 <= len(urls) <= 10:
            raise ValueError("network format requires 1 to 10 URL patterns in 'urls'")
        for url in urls:
            valid = False
            if isinstance(url, str) and 1 <= len(url) <= 2048:
                if scan_ascii is not None and len(url) >= MIN_NATIVE_LENGTH and url.isascii():
                    # The length threshold guarantees content after every allowed scheme.
                    valid = url.startswith(SCHEMES) and scan_ascii(url)
                else:
                    valid = GLOB.fullmatch(url)
            if not valid:
                raise ValueError(
                    "Each network URL pattern must be a full URL glob starting with "
                    "http://, https://, or *:// (max 2048 characters, no whitespace or control characters)"
                )
        return urls

    return validate


def nytro_ascii(url):
    return clean(url.encode("ascii"))


def builtin_ascii(url):
    # Space is printable, but the SDK rejects it in a glob.
    return " " not in url and url.isprintable()


@contextmanager
def installed(validate):
    """Swap both SDK references for one isolated benchmark or test run."""
    name = "_validate_network_url_patterns"
    with patch.object(types, name, validate), patch.object(validation, name, validate):
        yield
