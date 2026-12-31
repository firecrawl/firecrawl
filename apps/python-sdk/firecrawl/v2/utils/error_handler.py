"""
Error handling utilities for v2 API.
"""

import json
import requests
from typing import Any, Dict, Optional, List
from .agent_hints import agent_hint_metadata

PROVIDER_TERMS_REQUIRED_CODE = "THIRD_PARTY_DATA_TERMS_REQUIRED"
CATEGORY_REMOVED_CODE = "CATEGORY_REMOVED"


class FirecrawlError(Exception):
    """Base exception for Firecrawl API errors."""
    
    def __init__(self, message: str, status_code: Optional[int] = None, response: Optional[requests.Response] = None, *, request_id: Optional[str] = None, code: Optional[str] = None, charge_id: Optional[str] = None, requires_action: Optional["RequiresAction"] = None, agent_hints: Optional[List[str]] = None):
        super().__init__(message)
        self.status_code = status_code
        self.response = response
        self.request_id = request_id
        # Exchange-mediated scrape errors carry a machine-readable `code`
        # (e.g. duplicate_request, request_in_flight, request_unresolved,
        # unknown_provider, insufficient_credits, billing_unavailable) and,
        # when a charge was created before the failure, a `charge_id`.
        self.code = code
        self.charge_id = charge_id
        self.requires_action = requires_action
        self.agent_hints = agent_hints


class RequiresAction:
    """An out-of-band step the API requires before the request can succeed."""

    def __init__(self, type: str, terms: Optional[str] = None, version: Optional[str] = None, url: Optional[str] = None):
        self.type = type
        self.terms = terms
        self.version = version
        self.url = url

    @classmethod
    def from_payload(cls, payload: Any) -> Optional["RequiresAction"]:
        if not isinstance(payload, dict) or not isinstance(payload.get("type"), str):
            return None
        return cls(payload["type"], payload.get("terms"), payload.get("version"), payload.get("url"))

    def __repr__(self) -> str:
        return f"RequiresAction(type={self.type!r}, terms={self.terms!r}, version={self.version!r}, url={self.url!r})"


class BadRequestError(FirecrawlError):
    """Raised when the request is invalid (400)."""
    pass



class UnauthorizedError(FirecrawlError):
    """Raised when the request is unauthorized (401)."""
    pass


class PaymentRequiredError(FirecrawlError):
    """Raised when payment is required (402)."""
    pass


class WebsiteNotSupportedError(FirecrawlError):
    """Raised when website is not supported (403)."""
    pass


class ProviderTermsRequiredError(FirecrawlError):
    """Raised when a provider's data terms must be accepted first (403 THIRD_PARTY_DATA_TERMS_REQUIRED)."""
    pass


class RequestTimeoutError(FirecrawlError):
    """Raised when request times out (408)."""
    pass


class CrawlJobTimeoutError(TimeoutError):
    """Raised when a crawl job does not finish within the wait timeout.

    Subclasses the built-in ``TimeoutError``, so ``except TimeoutError`` still
    catches it. The ``job_id`` attribute lets callers keep using the job, for
    example to check its status later or to cancel it.
    """

    def __init__(self, job_id: str, timeout: float):
        super().__init__(f"Crawl job {job_id} did not complete within {timeout} seconds")
        self.job_id = job_id
        self.timeout = timeout

    def __reduce__(self):
        # self.args holds only the message, so rebuild from the constructor
        # arguments. This keeps pickle and copy.deepcopy working.
        return (type(self), (self.job_id, self.timeout))


class RateLimitError(FirecrawlError):
    """Raised when the rate limit is exceeded (429)."""
    pass


class InternalServerError(FirecrawlError):
    """Raised when there's an internal server error (500)."""
    pass


class DNSResolutionError(FirecrawlError):
    """Raised when the target URL's hostname could not be resolved (SCRAPE_DNS_RESOLUTION_ERROR)."""
    pass


class TLSError(FirecrawlError):
    """Raised when a secure connection to the target site could not be established (SCRAPE_SSL_ERROR)."""
    pass


ERROR_CODE_CLASSES = {
    "SCRAPE_DNS_RESOLUTION_ERROR": DNSResolutionError,
    "SCRAPE_SSL_ERROR": TLSError,
}

_UTF8_BOM = b"\xef\xbb\xbf"
_UTF8_BOM_CHAR = "\ufeff"


def _response_status_code(response: Any) -> Optional[int]:
    try:
        status_code = response.status_code
    except Exception:
        return None
    # bool is an int subclass; a stubbed flag must not become a status code.
    if isinstance(status_code, bool) or not isinstance(status_code, int):
        return None
    return status_code


def _response_content(response: Any) -> Optional[bytes]:
    """Raw body bytes, or None when the response does not expose real bytes.

    Test doubles often only stub ``json()``. Their ``content`` attribute is a
    mock, not ``bytes``, and must not be treated as a body.
    """
    try:
        content = response.content
    except Exception:
        return None
    if isinstance(content, bytearray):
        return bytes(content)
    if isinstance(content, bytes):
        return content
    return None


def _response_text(response: Any) -> Optional[str]:
    try:
        text = response.text
    except Exception:
        return None
    return text if isinstance(text, str) else None


def _decode_json_value(response: Any) -> Any:
    """Decode a response body, stripping a UTF-8 BOM that ``json()`` keeps.

    ``requests`` and ``httpx`` do not strip a BOM when the charset is UTF-8
    (or when it is left as the default), so ``response.json()`` raises
    ``JSONDecodeError: Unexpected UTF-8 BOM``.
    """
    content = _response_content(response)
    if content is not None and content.startswith(_UTF8_BOM):
        try:
            return json.loads(content.decode("utf-8-sig"))
        except UnicodeDecodeError as exc:
            raise ValueError(str(exc)) from exc

    try:
        return response.json()
    except ValueError:
        text = _response_text(response)
        if text is not None and text.startswith(_UTF8_BOM_CHAR):
            return json.loads(text.lstrip(_UTF8_BOM_CHAR))
        raise


def parse_json_object(response: Any, action: str) -> Dict[str, Any]:
    """Return the JSON object in an HTTP response body.

    Works with ``requests`` and ``httpx`` responses, and with test doubles that
    only implement ``json()`` (and optionally ``content`` / ``text`` /
    ``status_code``). A leading UTF-8 BOM is removed before decoding. Invalid
    JSON and JSON values that are not objects raise ``FirecrawlError``.
    """
    status_code = _response_status_code(response)
    try:
        value = _decode_json_value(response)
    except ValueError as exc:
        raise FirecrawlError(
            f"Failed to {action}: invalid JSON response ({exc})",
            status_code=status_code,
            response=response,
        ) from exc

    if isinstance(value, dict):
        return value

    received = "null" if value is None else type(value).__name__
    raise FirecrawlError(
        f"Failed to {action}: expected JSON object, got {received}",
        status_code=status_code,
        response=response,
    )


def handle_response_error(response: requests.Response, action: str) -> None:
    """
    Handle API response errors and raise appropriate exceptions.
    
    Args:
        response: The HTTP response object
        action: Description of the action being performed
        
    Raises:
        FirecrawlError: Appropriate error based on status code
    """
    code = None
    charge_id = None
    requires_action = None
    hints = {}
    try:
        response_json = response.json()
        hints = agent_hint_metadata(response_json)
        error_message = response_json.get('error', 'No error message provided.')
        error_details = response_json.get('details', 'No additional error details provided.')
        # Exchange-mediated scrape errors: { success: false, error, code?, chargeId?, requiresAction? }
        code = response_json.get('code')
        charge_id = response_json.get('chargeId')
        requires_action = RequiresAction.from_payload(response_json.get('requiresAction'))
    except:
        # If we can't parse JSON, provide a helpful error message
        try:
            response_text = response.text[:500]  # Limit to first 500 chars
            if response_text.strip():
                error_message = f"Server returned non-JSON response: {response_text}"
                error_details = f"Full response status: {response.status_code}"
            else:
                error_message = f"Server returned empty response with status {response.status_code}"
                error_details = "No additional details available"
        except:
            error_message = f"Server returned unreadable response with status {response.status_code}"
            error_details = "No additional details available"

    error_class = ERROR_CODE_CLASSES.get(code)
    if error_class is not None:
        message = f"Failed to {action}. {error_message}"
        if error_details != 'No additional error details provided.':
            message = f"{message} - {error_details}"
        raise error_class(message, response.status_code, response, code=code, charge_id=charge_id, **hints)

    if response.status_code == 400 and code == CATEGORY_REMOVED_CODE:
        raise BadRequestError(error_message, response.status_code, response, code=code, charge_id=charge_id, **hints)
    elif response.status_code == 400:
        message = f"Bad Request: Failed to {action}. {error_message} - {error_details}"
        raise BadRequestError(message, response.status_code, response, code=code, charge_id=charge_id, **hints)
    elif response.status_code == 401:
        message = f"Unauthorized: Failed to {action}. {error_message} - {error_details}"
        raise UnauthorizedError(message, response.status_code, response, code=code, charge_id=charge_id, **hints)
    elif response.status_code == 402:
        message = f"Payment Required: Failed to {action}. {error_message} - {error_details}"
        raise PaymentRequiredError(message, response.status_code, response, code=code, charge_id=charge_id, **hints)
    elif response.status_code == 403 and code == PROVIDER_TERMS_REQUIRED_CODE:
        raise ProviderTermsRequiredError(error_message, response.status_code, response, code=code, charge_id=charge_id, requires_action=requires_action, **hints)
    elif response.status_code == 403:
        message = f"Website Not Supported: Failed to {action}. {error_message} - {error_details}"
        raise WebsiteNotSupportedError(message, response.status_code, response, code=code, charge_id=charge_id, **hints)
    elif response.status_code == 408:
        message = f"Request Timeout: Failed to {action} as the request timed out. {error_message} - {error_details}"
        raise RequestTimeoutError(message, response.status_code, response, code=code, charge_id=charge_id, **hints)
    elif response.status_code == 410:
        raise FirecrawlError(error_message, response.status_code, response, code=code, charge_id=charge_id, **hints)
    elif response.status_code == 429:
        message = f"Rate Limit Exceeded: Failed to {action}. {error_message} - {error_details}"
        raise RateLimitError(message, response.status_code, response, code=code, charge_id=charge_id, **hints)
    elif response.status_code == 500:
        message = f"Internal Server Error: Failed to {action}. {error_message} - {error_details}"
        raise InternalServerError(message, response.status_code, response, code=code, charge_id=charge_id, **hints)
    else:
        message = f"Unexpected error during {action}: Status code {response.status_code}. {error_message} - {error_details}"
        raise FirecrawlError(message, response.status_code, response, code=code, charge_id=charge_id, **hints)
