from typing import Optional
from urllib.parse import urlparse, urlunparse


def validate_api_url(api_url: Optional[str]) -> str:
    """Resolve the default and reject malformed HTTP(S) base URLs at construction."""
    if api_url is None:
        return "https://api.firecrawl.dev"
    error = "api_url must be an absolute http:// or https:// URL with a host"
    if not isinstance(api_url, str):
        raise ValueError(error)
    try:
        parsed = urlparse(api_url)
        host = parsed.hostname
        # urllib.parse validates the port only when the property is read.
        _ = parsed.port
    except ValueError:
        raise ValueError(error) from None
    if parsed.scheme not in ("http", "https") or not host:
        raise ValueError(error)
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
