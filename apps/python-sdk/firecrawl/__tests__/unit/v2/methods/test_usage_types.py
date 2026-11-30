from unittest.mock import Mock

import pytest

from firecrawl.v2.methods import usage as sync_usage
from firecrawl.v2.methods.aio import usage as async_usage
from firecrawl.v2.types import ConcurrencyCheck, CreditUsage, QueueStatusResponse, TokenUsage


class TestUsageTypes:
    def test_concurrency_check_model(self):
        cc = ConcurrencyCheck(concurrency=3, max_concurrency=10)
        assert cc.concurrency == 3
        assert cc.max_concurrency == 10

    def test_concurrency_check_model_allows_none_max_concurrency(self):
        cc = ConcurrencyCheck(concurrency=0, max_concurrency=None)
        assert cc.concurrency == 0
        assert cc.max_concurrency is None

    def test_queue_status_response_allows_none_max_concurrency(self):
        qs = QueueStatusResponse(
            jobs_in_queue=1,
            active_jobs_in_queue=1,
            waiting_jobs_in_queue=0,
            max_concurrency=None,
        )
        assert qs.jobs_in_queue == 1
        assert qs.max_concurrency is None

    def test_credit_usage_model(self):
        cu = CreditUsage(remaining_credits=123)
        assert isinstance(cu.remaining_credits, int)
        assert cu.remaining_credits == 123

    def test_token_usage_model(self):
        tu = TokenUsage(remaining_tokens=10)
        assert tu.remaining_tokens == 10

    def test_sync_get_concurrency_with_null_max_concurrency(self):
        resp = Mock()
        resp.ok = True
        resp.json.return_value = {"success": True, "concurrency": 0, "maxConcurrency": None}
        client = Mock()
        client.get.return_value = resp

        cc = sync_usage.get_concurrency(client)
        assert cc.concurrency == 0
        assert cc.max_concurrency is None

    def test_sync_get_queue_status_with_null_max_concurrency(self):
        resp = Mock()
        resp.ok = True
        resp.json.return_value = {
            "success": True,
            "jobsInQueue": 2,
            "activeJobsInQueue": 1,
            "waitingJobsInQueue": 1,
            "maxConcurrency": None,
            "mostRecentSuccess": None,
        }
        client = Mock()
        client.get.return_value = resp

        qs = sync_usage.get_queue_status(client)
        assert qs.jobs_in_queue == 2
        assert qs.max_concurrency is None

    @pytest.mark.asyncio
    async def test_async_get_concurrency_with_null_max_concurrency(self):
        resp = Mock()
        resp.status_code = 200
        resp.json.return_value = {"success": True, "concurrency": 0, "maxConcurrency": None}

        class FakeAsyncClient:
            async def get(self, _path):
                return resp

        cc = await async_usage.get_concurrency(FakeAsyncClient())
        assert cc.concurrency == 0
        assert cc.max_concurrency is None

    @pytest.mark.asyncio
    async def test_async_get_queue_status_with_null_max_concurrency(self):
        resp = Mock()
        resp.status_code = 200
        resp.json.return_value = {
            "success": True,
            "jobsInQueue": 0,
            "activeJobsInQueue": 0,
            "waitingJobsInQueue": 0,
            "maxConcurrency": None,
            "mostRecentSuccess": None,
        }

        class FakeAsyncClient:
            async def get(self, _path):
                return resp

        qs = await async_usage.get_queue_status(FakeAsyncClient())
        assert qs.jobs_in_queue == 0
        assert qs.max_concurrency is None

