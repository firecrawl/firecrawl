from unittest.mock import AsyncMock, Mock

import pytest
from pydantic import ValidationError

from firecrawl.v2.methods import usage as sync_usage
from firecrawl.v2.methods.aio import usage as async_usage
from firecrawl.v2.types import (
    ConcurrencyCheck,
    CreditUsage,
    QueueStatusResponse,
    TokenUsage,
)


def _sync_client(payload):
    response = Mock()
    response.ok = True
    response.json.return_value = payload
    client = Mock()
    client.get.return_value = response
    return client


def _async_client(payload):
    response = Mock()
    response.status_code = 200
    response.json.return_value = payload
    client = Mock()
    client.get = AsyncMock(return_value=response)
    return client


class TestUsageTypes:
    def test_concurrency_check_model(self):
        cc = ConcurrencyCheck(concurrency=3, max_concurrency=10)
        assert cc.concurrency == 3
        assert cc.max_concurrency == 10

    def test_concurrency_check_model_allows_none_max_concurrency(self):
        cc = ConcurrencyCheck(concurrency=3, max_concurrency=None)
        assert cc.max_concurrency is None

    def test_concurrency_check_model_requires_max_concurrency(self):
        with pytest.raises(ValidationError):
            ConcurrencyCheck(concurrency=3)

    def test_queue_status_model_allows_none_max_concurrency(self):
        status = QueueStatusResponse(
            jobs_in_queue=1,
            active_jobs_in_queue=1,
            waiting_jobs_in_queue=0,
            max_concurrency=None,
        )
        assert status.max_concurrency is None

    def test_queue_status_model_requires_max_concurrency(self):
        with pytest.raises(ValidationError):
            QueueStatusResponse(
                jobs_in_queue=1,
                active_jobs_in_queue=1,
                waiting_jobs_in_queue=0,
            )

    @pytest.mark.parametrize("max_concurrency", [10, None])
    def test_sync_get_concurrency_max_concurrency(self, max_concurrency):
        payload = {
            "success": True,
            "concurrency": 3,
            "maxConcurrency": max_concurrency,
        }
        result = sync_usage.get_concurrency(_sync_client(payload))
        assert result.concurrency == 3
        assert result.max_concurrency == max_concurrency

    @pytest.mark.parametrize("max_concurrency", [10, None])
    def test_sync_get_queue_status_max_concurrency(self, max_concurrency):
        payload = {
            "success": True,
            "jobsInQueue": 2,
            "activeJobsInQueue": 1,
            "waitingJobsInQueue": 1,
            "maxConcurrency": max_concurrency,
            "mostRecentSuccess": None,
        }
        result = sync_usage.get_queue_status(_sync_client(payload))
        assert result.jobs_in_queue == 2
        assert result.max_concurrency == max_concurrency

    def test_sync_get_concurrency_rejects_missing_max_concurrency(self):
        payload = {"success": True, "concurrency": 3}
        with pytest.raises(ValidationError):
            sync_usage.get_concurrency(_sync_client(payload))

    def test_sync_get_queue_status_defaults_missing_max_concurrency_to_zero(self):
        payload = {"success": True}
        result = sync_usage.get_queue_status(_sync_client(payload))
        assert result.max_concurrency == 0

    @pytest.mark.asyncio
    @pytest.mark.parametrize("max_concurrency", [10, None])
    async def test_async_get_concurrency_max_concurrency(self, max_concurrency):
        payload = {
            "success": True,
            "concurrency": 3,
            "maxConcurrency": max_concurrency,
        }
        result = await async_usage.get_concurrency(_async_client(payload))
        assert result.concurrency == 3
        assert result.max_concurrency == max_concurrency

    @pytest.mark.asyncio
    @pytest.mark.parametrize("max_concurrency", [10, None])
    async def test_async_get_queue_status_max_concurrency(self, max_concurrency):
        payload = {
            "success": True,
            "jobsInQueue": 2,
            "activeJobsInQueue": 1,
            "waitingJobsInQueue": 1,
            "maxConcurrency": max_concurrency,
            "mostRecentSuccess": None,
        }
        result = await async_usage.get_queue_status(_async_client(payload))
        assert result.jobs_in_queue == 2
        assert result.max_concurrency == max_concurrency

    @pytest.mark.asyncio
    async def test_async_get_concurrency_rejects_missing_max_concurrency(self):
        payload = {"success": True, "concurrency": 3}
        with pytest.raises(ValidationError):
            await async_usage.get_concurrency(_async_client(payload))

    @pytest.mark.asyncio
    async def test_async_get_queue_status_defaults_missing_max_concurrency_to_zero(self):
        payload = {"success": True}
        result = await async_usage.get_queue_status(_async_client(payload))
        assert result.max_concurrency == 0

    def test_credit_usage_model(self):
        cu = CreditUsage(remaining_credits=123)
        assert isinstance(cu.remaining_credits, int)
        assert cu.remaining_credits == 123

    def test_token_usage_model(self):
        tu = TokenUsage(remaining_tokens=10)
        assert tu.remaining_tokens == 10

