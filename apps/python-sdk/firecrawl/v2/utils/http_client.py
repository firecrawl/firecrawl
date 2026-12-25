"""
HTTP client utilities for v2 API.
"""

import time
from typing import Dict, Any, List, Optional, Tuple
from urllib.parse import urlparse, urljoin
import requests
from .api_origin import pin_to_api_origin
from .caller_origin import default_origin
from .get_version import get_version

version = get_version()

def _capture_stream_positions(files: Dict[str, Any]) -> List[Tuple[Any, int]]:
    """Record starting offsets for seekable file-like values so retries resend full bodies."""
    positions: List[Tuple[Any, int]] = []
    for value in files.values():
        candidate = value[1] if isinstance(value, tuple) and len(value) >= 2 else value
        if hasattr(candidate, "read") and hasattr(candidate, "tell") and hasattr(candidate, "seek"):
            try:
                if hasattr(candidate, "seekable") and not candidate.seekable():
                    continue
                positions.append((candidate, candidate.tell()))
            except (OSError, ValueError):
                continue
    return positions


def _rewind_streams(positions: List[Tuple[Any, int]]) -> None:
    for stream, pos in positions:
        try:
            stream.seek(pos)
        except (OSError, ValueError):
            continue


class HttpClient:
    """HTTP client with retry logic and error handling."""

    def __init__(
        self,
        api_key: Optional[str],
        api_url: str,
        timeout: Optional[float] = None,
        max_retries: int = 3,
        backoff_factor: float = 0.5,
        origin: Optional[str] = None,
    ):
        self.api_key = api_key
        self.api_url = api_url
        self.timeout = timeout
        self.max_retries = max_retries
        self.backoff_factor = backoff_factor
        # Attribution string stamped into request payloads / research query params.
        self.origin = origin or default_origin(version)

    def _build_url(self, endpoint: str) -> str:
        if urlparse(endpoint).netloc:
            return pin_to_api_origin(self.api_url, endpoint)
        base_str = self.api_url if self.api_url.endswith("/") else f"{self.api_url}/"
        return urljoin(base_str, endpoint)

    def _prepare_headers(
        self,
        idempotency_key: Optional[str] = None,
        include_json_content_type: bool = True,
    ) -> Dict[str, str]:
        """Prepare headers for API requests."""
        headers: Dict[str, str] = {}

        if include_json_content_type:
            headers['Content-Type'] = 'application/json'

        if self.api_key:
            headers['Authorization'] = f'Bearer {self.api_key}'
        
        if idempotency_key:
            headers['x-idempotency-key'] = idempotency_key
            
        return headers
    
    def post(
        self,
        endpoint: str,
        data: Dict[str, Any],
        headers: Optional[Dict[str, str]] = None,
        timeout: Optional[float] = None,
        retries: Optional[int] = None,
        backoff_factor: Optional[float] = None,
    ) -> requests.Response:
        """Make a POST request with retry logic."""
        if headers is None:
            headers = self._prepare_headers()
        if timeout is None:
            timeout = self.timeout
        if retries is None:
            retries = self.max_retries
        if backoff_factor is None:
            backoff_factor = self.backoff_factor

        payload = dict(data)
        payload['origin'] = payload.get('origin') or self.origin

        url = self._build_url(endpoint)

        last_exception = None
        num_attempts = max(1, retries)

        for attempt in range(num_attempts):
            try:
                response = requests.post(
                    url,
                    headers=headers,
                    json=payload,
                    timeout=timeout
                )

                if response.status_code == 502:
                    if attempt < num_attempts - 1:
                        time.sleep(backoff_factor * (2 ** attempt))
                        continue

                return response

            except requests.RequestException as e:
                last_exception = e
                if attempt == num_attempts - 1:
                    raise e
                time.sleep(backoff_factor * (2 ** attempt))

        # This should never be reached due to the exception handling above
        raise last_exception or Exception("Unexpected error in POST request")

    def post_multipart(
        self,
        endpoint: str,
        data: Dict[str, Any],
        files: Dict[str, Any],
        headers: Optional[Dict[str, str]] = None,
        timeout: Optional[float] = None,
        retries: Optional[int] = None,
        backoff_factor: Optional[float] = None,
    ) -> requests.Response:
        """Make a multipart/form-data POST request with retry logic."""
        multipart_headers = self._prepare_headers(include_json_content_type=False)
        if headers:
            multipart_headers.update(headers)
        multipart_headers.pop("Content-Type", None)
        multipart_headers.pop("content-type", None)
        if timeout is None:
            timeout = self.timeout
        if retries is None:
            retries = self.max_retries
        if backoff_factor is None:
            backoff_factor = self.backoff_factor

        url = self._build_url(endpoint)
        stream_positions = _capture_stream_positions(files)
        last_exception = None
        num_attempts = max(1, retries)

        for attempt in range(num_attempts):
            if attempt > 0:
                _rewind_streams(stream_positions)
            try:
                response = requests.post(
                    url,
                    headers=multipart_headers,
                    data=data,
                    files=files,
                    timeout=timeout,
                )

                if response.status_code == 502:
                    if attempt < num_attempts - 1:
                        time.sleep(backoff_factor * (2 ** attempt))
                        continue

                return response
            except requests.RequestException as e:
                last_exception = e
                if attempt == num_attempts - 1:
                    raise e
                time.sleep(backoff_factor * (2 ** attempt))

        raise last_exception or Exception("Unexpected error in multipart POST request")
    
    def get(
        self,
        endpoint: str,
        headers: Optional[Dict[str, str]] = None,
        timeout: Optional[float] = None,
        retries: Optional[int] = None,
        backoff_factor: Optional[float] = None,
    ) -> requests.Response:
        """Make a GET request with retry logic."""
        if headers is None:
            headers = self._prepare_headers()
        if timeout is None:
            timeout = self.timeout
        if retries is None:
            retries = self.max_retries
        if backoff_factor is None:
            backoff_factor = self.backoff_factor

        url = self._build_url(endpoint)

        last_exception = None
        num_attempts = max(1, retries)

        for attempt in range(num_attempts):
            try:
                response = requests.get(
                    url,
                    headers=headers,
                    timeout=timeout
                )

                if response.status_code == 502:
                    if attempt < num_attempts - 1:
                        time.sleep(backoff_factor * (2 ** attempt))
                        continue

                return response

            except requests.RequestException as e:
                last_exception = e
                if attempt == num_attempts - 1:
                    raise e
                time.sleep(backoff_factor * (2 ** attempt))

        # This should never be reached due to the exception handling above
        raise last_exception or Exception("Unexpected error in GET request")
    
    def delete(
        self,
        endpoint: str,
        headers: Optional[Dict[str, str]] = None,
        timeout: Optional[float] = None,
        retries: Optional[int] = None,
        backoff_factor: Optional[float] = None,
    ) -> requests.Response:
        """Make a DELETE request with retry logic."""
        if headers is None:
            headers = self._prepare_headers()
        if timeout is None:
            timeout = self.timeout
        if retries is None:
            retries = self.max_retries
        if backoff_factor is None:
            backoff_factor = self.backoff_factor

        url = self._build_url(endpoint)

        last_exception = None
        num_attempts = max(1, retries)

        for attempt in range(num_attempts):
            try:
                response = requests.delete(
                    url,
                    headers=headers,
                    timeout=timeout
                )

                if response.status_code == 502:
                    if attempt < num_attempts - 1:
                        time.sleep(backoff_factor * (2 ** attempt))
                        continue

                return response

            except requests.RequestException as e:
                last_exception = e
                if attempt == num_attempts - 1:
                    raise e
                time.sleep(backoff_factor * (2 ** attempt))

        # This should never be reached due to the exception handling above
        raise last_exception or Exception("Unexpected error in DELETE request")

    def patch(
        self,
        endpoint: str,
        data: Dict[str, Any],
        headers: Optional[Dict[str, str]] = None,
        timeout: Optional[float] = None,
        retries: Optional[int] = None,
        backoff_factor: Optional[float] = None,
    ) -> requests.Response:
        """Make a PATCH request with retry logic."""
        if headers is None:
            headers = self._prepare_headers()
        if timeout is None:
            timeout = self.timeout
        if retries is None:
            retries = self.max_retries
        if backoff_factor is None:
            backoff_factor = self.backoff_factor

        payload = dict(data)
        payload['origin'] = payload.get('origin') or self.origin
        url = self._build_url(endpoint)

        last_exception = None
        num_attempts = max(1, retries)

        for attempt in range(num_attempts):
            try:
                response = requests.patch(
                    url,
                    json=payload,
                    headers=headers,
                    timeout=timeout
                )
                if response.status_code == 502 and attempt < num_attempts - 1:
                    time.sleep(backoff_factor * (2 ** attempt))
                    continue
                return response
            except requests.RequestException as e:
                last_exception = e
                if attempt == num_attempts - 1:
                    raise e
                time.sleep(backoff_factor * (2 ** attempt))

        raise last_exception or Exception("Unexpected error in PATCH request")