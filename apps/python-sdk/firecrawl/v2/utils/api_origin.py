from typing import Optional
from urllib.parse import urlparse, urlunparse


def validate_api_url(api_url: Optional[str]) -> str:
    """Validate that ``api_url`` is an absolute http(s) URL with a host.

    Returns the URL unchanged so callers can write ``self.api_url = validate_api_url(api_url)``.
    Raises ValueError with an actionable message instead of letting a later HTTP
    request fail with a transport-level error such as ``MissingSchema``.
    """
    example = "e.g. 'http://localhost:3002' or 'https://api.firecrawl.dev'"
    if not isinstance(api_url, str) or not api_url.strip():
        raise ValueError(f"api_url must be a non-empty absolute http(s) URL, {example}")
    if any(ch.isspace() for ch in api_url):
        raise ValueError(f"api_url must not contain whitespace, got {api_url!r}")
    parsed = urlparse(api_url)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        raise ValueError(
            f"api_url must be an absolute http(s) URL with a scheme and host, got {api_url!r}; {example}"
        )
    try:
        parsed.port
    except ValueError:
        raise ValueError(f"api_url has an invalid port, got {api_url!r}")
    if not parsed.hostname:
        raise ValueError(
            f"api_url must be an absolute http(s) URL with a scheme and host, got {api_url!r}; {example}"
        )
    return api_url


def pin_to_api_origin(api_url: str, url: str) -> str:
    """Rewrite an absolute or protocol-relative URL onto api_url's scheme and host so credentials never leave it.

    Relative URLs are returned unchanged. Raises ValueError if api_url is not an absolute URL.
    """
    parsed = urlparse(url)
    if not parsed.netloc:
        return url
    base = urlparse(api_url)
    if not base.scheme or not base.netloc:
        raise ValueError(f"api_url must be an absolute URL, got {api_url!r}")
    return urlunparse((base.scheme, base.netloc, parsed.path or "/", parsed.params, parsed.query, ""))
