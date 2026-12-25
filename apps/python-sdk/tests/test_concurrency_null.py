import pytest
from pydantic import ValidationError
from firecrawl.v2.types import ConcurrencyCheck, QueueStatusResponse

def test_concurrency_check_accepts_null_max_concurrency():
    """Regression: self-hosted instances return maxConcurrency: null."""
    check = ConcurrencyCheck(concurrency=2, max_concurrency=None)
    assert check.concurrency == 2
    assert check.max_concurrency is None

def test_concurrency_check_requires_max_concurrency_key():
    """Field is required (nullable) so omitting it still fails validation."""
    with pytest.raises(ValidationError):
        ConcurrencyCheck(concurrency=2)

def test_queue_status_accepts_null_max_concurrency():
    """Regression: self-hosted instances return maxConcurrency: null."""
    status = QueueStatusResponse(
        jobs_in_queue=0,
        active_jobs_in_queue=0,
        waiting_jobs_in_queue=0,
        max_concurrency=None,
    )
    assert status.max_concurrency is None

def test_queue_status_requires_max_concurrency_key():
    with pytest.raises(ValidationError):
        QueueStatusResponse(
            jobs_in_queue=0,
            active_jobs_in_queue=0,
            waiting_jobs_in_queue=0,
        )
