from typing import Any, Dict, List, Optional
import asyncio
import warnings

from ...types import AgentOptions, ExtractResponse, ScrapeOptions, ThreatProtectionOptions
from ...utils.error_handler import handle_response_error
from ...utils.http_client_async import AsyncHttpClient
from ..extract import _normalize_extract_response_payload, _prepare_extract_request

_EXTRACT_DEPRECATION_MSG = (
    "The extract endpoint is in maintenance mode and its use is discouraged. "
    "Review https://docs.firecrawl.dev/developer-guides/usage-guides/choosing-the-data-extractor "
    "to find a replacement."
)


async def start_extract(
    client: AsyncHttpClient,
    urls: Optional[List[str]],
    *,
    prompt: Optional[str] = None,
    schema: Optional[Dict[str, Any]] = None,
    system_prompt: Optional[str] = None,
    allow_external_links: Optional[bool] = None,
    enable_web_search: Optional[bool] = None,
    show_sources: Optional[bool] = None,
    scrape_options: Optional[ScrapeOptions] = None,
    ignore_invalid_urls: Optional[bool] = None,
    integration: Optional[str] = None,
    agent: Optional[AgentOptions] = None,
    threat_protection: Optional[ThreatProtectionOptions] = None,
) -> ExtractResponse:
    """Start an extract job (non-blocking, async).

    .. deprecated::
        The extract endpoint is in maintenance mode and its use is discouraged.
        Review https://docs.firecrawl.dev/developer-guides/usage-guides/choosing-the-data-extractor
        to find a replacement.
    """
    warnings.warn(_EXTRACT_DEPRECATION_MSG, DeprecationWarning, stacklevel=2)
    body = _prepare_extract_request(
        urls,
        prompt=prompt,
        schema=schema,
        system_prompt=system_prompt,
        allow_external_links=allow_external_links,
        enable_web_search=enable_web_search,
        show_sources=show_sources,
        scrape_options=scrape_options,
        ignore_invalid_urls=ignore_invalid_urls,
        integration=integration,
        agent=agent,
        threat_protection=threat_protection,
    )
    resp = await client.post("/v2/extract", body)
    if resp.status_code >= 400:
        handle_response_error(resp, "extract")
    payload = _normalize_extract_response_payload(resp.json())
    return ExtractResponse(**payload)


async def get_extract_status(client: AsyncHttpClient, job_id: str) -> ExtractResponse:
    """Get the current status of an extract job (async).

    .. deprecated::
        The extract endpoint is in maintenance mode and its use is discouraged.
        Review https://docs.firecrawl.dev/developer-guides/usage-guides/choosing-the-data-extractor
        to find a replacement.
    """
    warnings.warn(_EXTRACT_DEPRECATION_MSG, DeprecationWarning, stacklevel=2)
    resp = await client.get(f"/v2/extract/{job_id}")
    if resp.status_code >= 400:
        handle_response_error(resp, "extract-status")
    payload = _normalize_extract_response_payload(resp.json())
    return ExtractResponse(**payload)


async def wait_extract(
    client: AsyncHttpClient,
    job_id: str,
    *,
    poll_interval: int = 2,
    timeout: Optional[int] = None,
) -> ExtractResponse:
    start_ts = asyncio.get_event_loop().time()
    while True:
        status = await get_extract_status(client, job_id)
        if status.status in ("completed", "failed", "cancelled"):
            return status
        if timeout is not None and (asyncio.get_event_loop().time() - start_ts) > timeout:
            return status
        await asyncio.sleep(max(1, poll_interval))


async def extract(
    client: AsyncHttpClient,
    urls: Optional[List[str]],
    *,
    prompt: Optional[str] = None,
    schema: Optional[Dict[str, Any]] = None,
    system_prompt: Optional[str] = None,
    allow_external_links: Optional[bool] = None,
    enable_web_search: Optional[bool] = None,
    show_sources: Optional[bool] = None,
    scrape_options: Optional[ScrapeOptions] = None,
    ignore_invalid_urls: Optional[bool] = None,
    poll_interval: int = 2,
    timeout: Optional[int] = None,
    integration: Optional[str] = None,
    agent: Optional[AgentOptions] = None,
    threat_protection: Optional[ThreatProtectionOptions] = None,
) -> ExtractResponse:
    """Extract structured data and wait until completion (async).

    .. deprecated::
        The extract endpoint is in maintenance mode and its use is discouraged.
        Review https://docs.firecrawl.dev/developer-guides/usage-guides/choosing-the-data-extractor
        to find a replacement.
    """
    warnings.warn(_EXTRACT_DEPRECATION_MSG, DeprecationWarning, stacklevel=2)
    started = await start_extract(
        client,
        urls,
        prompt=prompt,
        schema=schema,
        system_prompt=system_prompt,
        allow_external_links=allow_external_links,
        enable_web_search=enable_web_search,
        show_sources=show_sources,
        scrape_options=scrape_options,
        ignore_invalid_urls=ignore_invalid_urls,
        integration=integration,
        agent=agent,
        threat_protection=threat_protection,
    )
    job_id = getattr(started, "id", None)
    if not job_id:
        return started
    return await wait_extract(client, job_id, poll_interval=poll_interval, timeout=timeout)

