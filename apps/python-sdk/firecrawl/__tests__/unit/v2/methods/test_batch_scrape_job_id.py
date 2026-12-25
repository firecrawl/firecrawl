"""
Unit tests for the job id on BatchScrapeJob.

GET /v2/batch/scrape/{id} does not echo the job id, so the SDK fills it in from
the requested id (or from the status page URL), as it does for CrawlJob.
"""

from unittest.mock import AsyncMock, Mock

import pytest

from firecrawl.v2.methods import batch as batch_module
from firecrawl.v2.methods.aio import batch as async_batch_module
from firecrawl.v2.types import BatchScrapeJob

JOB_ID = "batch-job-123"
SAMPLE_DOC = {"url": "https://example.com", "markdown": "# Hello", "metadata": {"statusCode": 200}}
NEXT_URL = f"https://api.firecrawl.dev/v2/batch/scrape/{JOB_ID}?skip=1"


def _status_body(status="completed", next_url=None):
    # Like the API, the body carries no id.
    return {
        "success": True,
        "status": status,
        "completed": 1,
        "total": 1,
        "creditsUsed": 1,
        "expiresAt": "2024-01-01T00:00:00Z",
        "next": next_url,
        "data": [SAMPLE_DOC],
    }


def _sync_response(body):
    response = Mock()
    response.ok = True
    response.status_code = 200
    response.json.return_value = body
    return response


def _async_response(body):
    response = Mock()
    response.status_code = 200
    response.json.return_value = body
    return response


class TestBatchScrapeJobModel:
    def test_id_is_optional(self):
        job = BatchScrapeJob(status="completed", completed=0, total=0)
        assert job.id is None


class TestSyncBatchScrapeJobId:
    def test_get_batch_scrape_status_sets_id(self):
        client = Mock()
        client.get.return_value = _sync_response(_status_body())

        job = batch_module.get_batch_scrape_status(client, JOB_ID)

        assert job.id == JOB_ID

    def test_get_batch_scrape_status_keeps_id_across_pages(self):
        client = Mock()
        client.get.side_effect = [
            _sync_response(_status_body(next_url=NEXT_URL)),
            _sync_response(_status_body()),
        ]

        job = batch_module.get_batch_scrape_status(client, JOB_ID)

        assert job.id == JOB_ID
        assert len(job.data) == 2

    def test_get_batch_scrape_status_page_reads_id_from_url(self):
        client = Mock()
        client.get.return_value = _sync_response(_status_body())

        job = batch_module.get_batch_scrape_status_page(client, NEXT_URL)

        assert job.id == JOB_ID

    def test_get_batch_scrape_status_page_without_id_in_url(self):
        client = Mock()
        client.get.return_value = _sync_response(_status_body())

        job = batch_module.get_batch_scrape_status_page(client, "https://api.firecrawl.dev/unexpected")

        assert job.id is None

    def test_wait_for_batch_completion_returns_id(self):
        client = Mock()
        client.get.return_value = _sync_response(_status_body())

        job = batch_module.wait_for_batch_completion(client, JOB_ID, poll_interval=0)

        assert job.id == JOB_ID


class TestAsyncBatchScrapeJobId:
    @pytest.mark.asyncio
    async def test_get_batch_scrape_status_sets_id(self):
        client = Mock()
        client.get = AsyncMock(return_value=_async_response(_status_body()))

        job = await async_batch_module.get_batch_scrape_status(client, JOB_ID)

        assert job.id == JOB_ID

    @pytest.mark.asyncio
    async def test_get_batch_scrape_status_page_reads_id_from_url(self):
        client = Mock()
        client.get = AsyncMock(return_value=_async_response(_status_body()))

        job = await async_batch_module.get_batch_scrape_status_page(client, NEXT_URL)

        assert job.id == JOB_ID
