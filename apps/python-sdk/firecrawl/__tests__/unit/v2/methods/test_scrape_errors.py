from unittest.mock import Mock

import pytest

from firecrawl import (
    DNSResolutionError,
    FeatureDisabledError,
    FirecrawlError,
    InternalServerError,
    TLSError,
    WebsiteNotSupportedError,
)
from firecrawl.v2.methods.aio import scrape as aio_scrape
from firecrawl.v2.methods.scrape import interact, scrape

INTERACT_DISABLED = (
    "Interact is disabled for your organization: interactive browser sessions and saved browser "
    "profiles are not allowed. An organization admin can change this under Enterprise Controls "
    "in the Firecrawl dashboard."
)
HEADER_BLOCKED = (
    "Interact is disabled for your organization and credential headers are blocked: the Cookie "
    "header is not allowed. An organization admin can change this under Enterprise Controls in "
    "the Firecrawl dashboard."
)
SAFE_MODE_BLOCKED = (
    "Safe Mode is enabled for your organization, which does not support interactive browser sessions."
)


def _client(status_code, body):
    response = Mock()
    response.status_code = status_code
    response.ok = status_code < 400
    response.headers = {}
    response.json.return_value = body
    client = Mock()
    client.post.return_value = response
    return client


def test_dns_resolution_failure_raises_dns_resolution_error():
    client = _client(200, {
        "success": False,
        "code": "SCRAPE_DNS_RESOLUTION_ERROR",
        "error": 'DNS resolution failed for hostname "nonexistent.example".',
    })

    with pytest.raises(DNSResolutionError) as exc_info:
        scrape(client, "https://nonexistent.example")

    assert exc_info.value.code == "SCRAPE_DNS_RESOLUTION_ERROR"
    assert exc_info.value.status_code == 200
    assert 'hostname "nonexistent.example"' in str(exc_info.value)


def test_tls_failure_raises_tls_error_not_internal_server_error():
    client = _client(500, {
        "success": False,
        "code": "SCRAPE_SSL_ERROR",
        "error": "An SSL/TLS certificate error occurred while trying to establish a secure connection to this website.",
    })

    with pytest.raises(TLSError) as exc_info:
        scrape(client, "https://broken-tls.example", auto_resume=False)

    assert not isinstance(exc_info.value, InternalServerError)
    assert isinstance(exc_info.value, FirecrawlError)
    assert exc_info.value.code == "SCRAPE_SSL_ERROR"
    assert "No additional error details" not in str(exc_info.value)


def test_unmapped_server_error_still_raises_internal_server_error():
    client = _client(500, {
        "success": False,
        "code": "SCRAPE_SITE_ERROR",
        "error": "The connection was reset by the peer.",
    })

    with pytest.raises(InternalServerError) as exc_info:
        scrape(client, "https://down.example", auto_resume=False)

    assert exc_info.value.code == "SCRAPE_SITE_ERROR"


class _AsyncClient:
    def __init__(self, response):
        self.response = response

    async def post(self, endpoint, data, **kwargs):
        return self.response


def _assert_feature_disabled(error, code, message, response):
    assert isinstance(error, FirecrawlError)
    assert not isinstance(error, WebsiteNotSupportedError)
    assert error.status_code == 403
    assert error.code == code
    assert error.response is response
    assert message in str(error)
    assert "Website Not Supported" not in str(error)


@pytest.mark.parametrize("code, message", [
    ("INTERACT_DISABLED", INTERACT_DISABLED),
    ("SAFE_MODE_BLOCKED", SAFE_MODE_BLOCKED),
])
def test_org_refusal_of_interact_raises_feature_disabled_error(code, message):
    client = _client(403, {"success": False, "code": code, "error": message})

    with pytest.raises(FeatureDisabledError) as exc_info:
        interact(client, "job-1", prompt="Open the menu")

    _assert_feature_disabled(exc_info.value, code, message, client.post.return_value)


def test_blocked_credential_header_on_scrape_raises_feature_disabled_error():
    client = _client(403, {"success": False, "code": "INTERACT_DISABLED", "error": HEADER_BLOCKED})

    with pytest.raises(FeatureDisabledError) as exc_info:
        scrape(client, "https://example.com", auto_resume=False)

    _assert_feature_disabled(exc_info.value, "INTERACT_DISABLED", HEADER_BLOCKED, client.post.return_value)


@pytest.mark.asyncio
async def test_async_interact_refusal_raises_feature_disabled_error():
    response = _client(403, {"success": False, "code": "INTERACT_DISABLED", "error": INTERACT_DISABLED}).post.return_value

    with pytest.raises(FeatureDisabledError) as exc_info:
        await aio_scrape.interact(_AsyncClient(response), "job-1", prompt="Open the menu")

    _assert_feature_disabled(exc_info.value, "INTERACT_DISABLED", INTERACT_DISABLED, response)


def test_uncoded_403_still_raises_website_not_supported_error():
    client = _client(403, {"success": False, "error": "This website is not supported."})

    with pytest.raises(WebsiteNotSupportedError) as exc_info:
        scrape(client, "https://unsupported.example", auto_resume=False)

    assert not isinstance(exc_info.value, FeatureDisabledError)
    assert exc_info.value.code is None
