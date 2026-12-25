"""Async feedback functionality for Firecrawl v2."""

from typing import Any, Dict, Union

from ...types import (
    AlexandriaFeedbackRequest,
    AlexandriaFeedbackResponse,
    EndpointFeedbackRequest,
    FeedbackResponse,
    SearchFeedbackRequest,
)
from ...utils.error_handler import handle_response_error
from ...utils.http_client_async import AsyncHttpClient
from ..feedback import (
    ENDPOINT,
    prepare_alexandria_feedback_request,
    prepare_feedback_request,
    prepare_search_feedback_request,
)


async def feedback(
    client: AsyncHttpClient,
    request: Union[EndpointFeedbackRequest, Dict[str, Any]],
) -> FeedbackResponse:
    """Submit feedback for a search, scrape, parse, or map job asynchronously."""
    payload = prepare_feedback_request(request)
    response = await client.post(ENDPOINT, payload)
    if response.status_code != 200:
        handle_response_error(response, "submit feedback")
    body = response.json()
    if not body.get("success"):
        handle_response_error(response, "submit feedback")
    return FeedbackResponse.model_validate(body)


async def search_feedback(
    client: AsyncHttpClient,
    job_id: str,
    request: Union[SearchFeedbackRequest, Dict[str, Any]],
) -> FeedbackResponse:
    """Submit feedback for a search job by job ID asynchronously."""
    endpoint, payload = prepare_search_feedback_request(job_id, request)
    response = await client.post(endpoint, payload)
    if response.status_code != 200:
        handle_response_error(response, "submit search feedback")
    body = response.json()
    if not body.get("success"):
        handle_response_error(response, "submit search feedback")
    return FeedbackResponse.model_validate(body)


async def alexandria_feedback(
    client: AsyncHttpClient,
    request: Union[AlexandriaFeedbackRequest, Dict[str, Any]],
) -> AlexandriaFeedbackResponse:
    """Submit feedback for Alexandria calls asynchronously."""
    payload = prepare_alexandria_feedback_request(request)
    response = await client.post(ENDPOINT, payload)
    if response.status_code != 200:
        handle_response_error(response, "submit alexandria feedback")
    body = response.json()
    if not body.get("success"):
        handle_response_error(response, "submit alexandria feedback")
    return AlexandriaFeedbackResponse.model_validate(body)
