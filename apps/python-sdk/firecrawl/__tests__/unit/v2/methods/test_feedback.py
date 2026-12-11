from unittest.mock import Mock

import httpx
import pytest

from firecrawl import (
    AsyncFirecrawl,
    EndpointFeedbackRequest,
    FeedbackResponse,
    Firecrawl,
    SearchFeedbackRequest,
)
from firecrawl.v2.utils.error_handler import BadRequestError


FEEDBACK_RESPONSE = {
    "success": True,
    "feedbackId": "fb-123",
    "creditsRefunded": 2,
    "alreadySubmitted": False,
    "dailyCapReached": False,
    "creditsRefundedToday": 2,
    "dailyRefundCap": 100,
    "warning": None,
}

ENDPOINT_REQUEST = {
    "endpoint": "scrape",
    "job_id": "job-abc-123",
    "rating": "partial",
    "issues": ["missing_content"],
    "tags": ["markdown"],
    "note": "Table rows were truncated",
    "url": "https://example.com/pricing",
    "page_numbers": [1, 2],
    "metadata": {"source": "unit-test"},
}

SEARCH_REQUEST = {
    "rating": "good",
    "valuable_sources": [{"url": "https://example.com/a", "reason": "Direct answer"}],
    "missing_content": [{"topic": "Pricing", "description": "Enterprise tier"}],
    "query_suggestions": "firecrawl pricing",
    "integration": "sdk-test",
    "origin": "api",
}


def make_response(status: int, data: dict) -> Mock:
    result = Mock(status_code=status)
    result.json.return_value = data
    return result


@pytest.mark.parametrize("async_client", [False, True])
@pytest.mark.asyncio
async def test_feedback_posts_endpoint_payload_and_parses_response(async_client, monkeypatch):
    sent = []
    if async_client:
        client = AsyncFirecrawl(api_key="fc-test")
        try:
            async def post(url, **kwargs):
                sent.append((url, kwargs["json"]))
                return httpx.Response(200, json=FEEDBACK_RESPONSE)

            monkeypatch.setattr(client._v2_client.async_http_client._client, "post", post)
            result = await client.feedback(ENDPOINT_REQUEST)
        finally:
            await client._v2_client.async_http_client.close()
    else:
        monkeypatch.setattr(
            "requests.post",
            lambda url, **kwargs: sent.append((url, kwargs["json"])) or make_response(200, FEEDBACK_RESPONSE),
        )
        result = Firecrawl(api_key="fc-test").feedback(ENDPOINT_REQUEST)

    assert isinstance(result, FeedbackResponse)
    assert result.success is True
    assert result.feedback_id == "fb-123"
    assert result.credits_refunded == 2
    assert result.already_submitted is False
    assert result.daily_cap_reached is False
    assert result.credits_refunded_today == 2
    assert result.daily_refund_cap == 100

    url, body = sent[0]
    assert url.endswith("/v2/feedback")
    assert body.pop("origin").startswith("python-sdk@")
    assert body == {
        "endpoint": "scrape",
        "jobId": "job-abc-123",
        "rating": "partial",
        "issues": ["missing_content"],
        "tags": ["markdown"],
        "note": "Table rows were truncated",
        "url": "https://example.com/pricing",
        "pageNumbers": [1, 2],
        "metadata": {"source": "unit-test"},
    }


def test_feedback_accepts_model_and_camel_case(monkeypatch):
    sent = []
    monkeypatch.setattr(
        "requests.post",
        lambda url, **kwargs: sent.append((url, kwargs["json"])) or make_response(200, FEEDBACK_RESPONSE),
    )
    client = Firecrawl(api_key="fc-test")

    model_req = EndpointFeedbackRequest(endpoint="parse", job_id="job-1", rating="bad", page_numbers=[3])
    client.feedback(model_req)
    first_body = dict(sent[0][1])
    assert first_body.pop("origin").startswith("python-sdk@")
    assert first_body == {"endpoint": "parse", "jobId": "job-1", "rating": "bad", "pageNumbers": [3]}

    client.feedback({"endpoint": "map", "jobId": "job-2", "rating": "good", "querySuggestions": "docs"})
    second_body = dict(sent[1][1])
    assert second_body.pop("origin").startswith("python-sdk@")
    assert second_body == {"endpoint": "map", "jobId": "job-2", "rating": "good", "querySuggestions": "docs"}


@pytest.mark.parametrize("async_client", [False, True])
@pytest.mark.asyncio
async def test_search_feedback_posts_encoded_job_id_and_payload(async_client, monkeypatch):
    sent = []
    job_id = "job/with space?1"
    if async_client:
        client = AsyncFirecrawl(api_key="fc-test")
        try:
            async def post(url, **kwargs):
                sent.append((url, kwargs["json"]))
                return httpx.Response(200, json=FEEDBACK_RESPONSE)

            monkeypatch.setattr(client._v2_client.async_http_client._client, "post", post)
            result = await client.search_feedback(job_id, SEARCH_REQUEST)
        finally:
            await client._v2_client.async_http_client.close()
    else:
        monkeypatch.setattr(
            "requests.post",
            lambda url, **kwargs: sent.append((url, kwargs["json"])) or make_response(200, FEEDBACK_RESPONSE),
        )
        result = Firecrawl(api_key="fc-test").search_feedback(job_id, SearchFeedbackRequest(**SEARCH_REQUEST))

    assert result.feedback_id == "fb-123"
    url, body = sent[0]
    assert url.endswith("/v2/search/job%2Fwith%20space%3F1/feedback")
    assert body == {
        "rating": "good",
        "valuableSources": [{"url": "https://example.com/a", "reason": "Direct answer"}],
        "missingContent": [{"topic": "Pricing", "description": "Enterprise tier"}],
        "querySuggestions": "firecrawl pricing",
        "integration": "sdk-test",
        "origin": "api",
    }


@pytest.mark.parametrize(
    "payload",
    [
        {"job_id": "job-1", "rating": "good"},
        {"endpoint": "invalid", "job_id": "job-1", "rating": "good"},
        {"endpoint": "scrape", "job_id": "", "rating": "good"},
        {"endpoint": "scrape", "job_id": "   ", "rating": "good"},
        {"endpoint": "scrape", "rating": "good"},
        {"endpoint": "scrape", "job_id": "job-1", "rating": "great"},
        {"endpoint": "scrape", "job_id": "job-1", "rating": "good", "unknownField": 1},
    ],
)
def test_feedback_validates_before_dispatch(payload, monkeypatch):
    post = Mock()
    monkeypatch.setattr("requests.post", post)
    with pytest.raises(ValueError):
        Firecrawl(api_key="fc-test").feedback(payload)
    post.assert_not_called()


@pytest.mark.parametrize(
    "job_id,payload",
    [
        ("", {"rating": "good"}),
        ("   ", {"rating": "good"}),
        ("job-1", {"rating": "invalid"}),
        ("job-1", {"rating": "good", "missing_content": [{"topic": ""}]}),
        ("job-1", {"rating": "good", "missing_content": [{"topic": "   "}]}),
        ("job-1", {"rating": "good", "extra": True}),
    ],
)
def test_search_feedback_validates_before_dispatch(job_id, payload, monkeypatch):
    post = Mock()
    monkeypatch.setattr("requests.post", post)
    with pytest.raises(ValueError):
        Firecrawl(api_key="fc-test").search_feedback(job_id, payload)
    post.assert_not_called()


def test_feedback_and_search_feedback_raise_on_api_error(monkeypatch):
    monkeypatch.setattr(
        "requests.post",
        lambda url, **kwargs: make_response(400, {"success": False, "error": "Invalid job"}),
    )
    client = Firecrawl(api_key="fc-test")
    with pytest.raises(BadRequestError):
        client.feedback({"endpoint": "scrape", "job_id": "job-1", "rating": "bad"})
    with pytest.raises(BadRequestError):
        client.search_feedback("job-1", {"rating": "bad"})
