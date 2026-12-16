from unittest.mock import AsyncMock, Mock, call

import pytest

from firecrawl.v2.methods import monitor
from firecrawl.v2.methods.aio import monitor as async_monitor
from firecrawl.v2.types import PaginationConfig

FIRST = "/v2/monitor/m/checks/c"
SECOND = FIRST + "?skip=1"
THIRD = FIRST + "?skip=2"


def response(ids, next_url=None):
    pages = [
        {
            "id": i,
            "targetId": "t",
            "url": "https://example.org",
            "status": "new",
            "createdAt": "now",
        }
        for i in ids
    ]
    data = {
        "id": "c",
        "monitorId": "m",
        "status": "completed",
        "trigger": "manual",
        "billingStatus": "confirmed",
        "summary": {},
        "createdAt": "now",
        "updatedAt": "now",
        "pages": pages,
    }
    result = Mock(ok=True, status_code=200)
    result.json.return_value = {"success": True, "data": data, "next": next_url}
    return result


@pytest.mark.asyncio
@pytest.mark.parametrize("async_client", [False, True])
@pytest.mark.parametrize(
    "options, continuation, expected_ids, expected_next",
    [
        ({"auto_paginate": False}, [], ["a"], SECOND),
        ({"max_wait_time": 1}, [], ["a"], SECOND),
        ({"max_pages": 0}, [], ["a"], SECOND),
        ({"max_pages": 1}, [response(["b"], THIRD)], ["a", "b"], THIRD),
        ({"max_results": 2}, [response(["b"], THIRD)], ["a", "b"], THIRD),
        # The next URL would skip the unconsumed part of this response.
        ({"max_results": 2}, [response(["b", "c"], THIRD)], ["a", "b"], None),
        (
            {},
            [response(["b"], THIRD), Mock(ok=False, status_code=503)],
            ["a", "b"],
            THIRD,
        ),
        (
            {},
            [
                Mock(
                    ok=True, status_code=200, json=Mock(return_value={"success": False})
                )
            ],
            ["a"],
            SECOND,
        ),
        ({}, [response([], THIRD), response(["b"])], ["a", "b"], None),
    ],
)
async def test_monitor_check_unread_page(
    async_client, options, continuation, expected_ids, expected_next, monkeypatch
):
    client = Mock()
    replies = [response(["a"], SECOND), *continuation]
    config = PaginationConfig(**options)
    if "max_wait_time" in options:
        clock = Mock()
        clock.monotonic.side_effect = [0, 2]
        monkeypatch.setattr(async_monitor if async_client else monitor, "time", clock)
    if async_client:
        client.get = AsyncMock(side_effect=replies)
        detail = await async_monitor.get_monitor_check(
            client, "m", "c", pagination_config=config
        )
    else:
        client.get.side_effect = replies
        detail = monitor.get_monitor_check(client, "m", "c", pagination_config=config)

    assert [page.id for page in detail.pages] == expected_ids
    assert detail.next == expected_next
    assert client.get.call_args_list == [
        call(url) for url in (FIRST, SECOND, THIRD)[: len(replies)]
    ]
