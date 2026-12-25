from unittest.mock import AsyncMock, Mock, call

import pytest

from firecrawl.v2.methods import monitor
from firecrawl.v2.methods.aio import monitor as async_monitor
from firecrawl.v2.types import PaginationConfig

NEXT = "/v2/monitor/m/checks/c?skip=2"


@pytest.mark.asyncio
@pytest.mark.parametrize("use_async", [False, True])
@pytest.mark.parametrize(
    "options, next_url, expected_ids, expected_next",
    [
        ({"max_results": 0}, NEXT, [], None),
        ({"max_results": 1}, NEXT, ["a"], None),
        ({"max_results": 1}, None, ["a"], None),
        ({"max_results": 2}, NEXT, ["a", "b"], NEXT),
        ({"auto_paginate": False, "max_results": 1}, NEXT, ["a", "b"], NEXT),
    ],
)
async def test_monitor_first_page_limit(
    use_async, options, next_url, expected_ids, expected_next
):
    data = {
        "id": "c",
        "monitorId": "m",
        "status": "completed",
        "trigger": "manual",
        "billingStatus": "confirmed",
        "summary": {},
        "createdAt": "now",
        "updatedAt": "now",
        "pages": [
            {
                "id": page_id,
                "targetId": "t",
                "url": "https://example.org",
                "status": "new",
                "createdAt": "now",
            }
            for page_id in ("a", "b")
        ],
    }
    response = Mock(ok=True, status_code=200)
    response.json.return_value = {"success": True, "data": data, "next": next_url}
    client = AsyncMock() if use_async else Mock()
    client.get.side_effect = [response]
    config = PaginationConfig(**options)

    if use_async:
        detail = await async_monitor.get_monitor_check(
            client, "m", "c", pagination_config=config
        )
    else:
        detail = monitor.get_monitor_check(client, "m", "c", pagination_config=config)

    assert [page.id for page in detail.pages] == expected_ids
    assert detail.next == expected_next
    client.get.assert_called_once_with("/v2/monitor/m/checks/c")


@pytest.mark.asyncio
@pytest.mark.parametrize("use_async", [False, True])
async def test_monitor_first_page_limit_fetches_continuation_when_capacity_remains(
    use_async,
):
    def make_response(ids, next_url):
        data = {
            "id": "c",
            "monitorId": "m",
            "status": "completed",
            "trigger": "manual",
            "billingStatus": "confirmed",
            "summary": {},
            "createdAt": "now",
            "updatedAt": "now",
            "pages": [
                {
                    "id": page_id,
                    "targetId": "t",
                    "url": "https://example.org",
                    "status": "new",
                    "createdAt": "now",
                }
                for page_id in ids
            ],
        }
        response = Mock(ok=True, status_code=200)
        response.json.return_value = {"success": True, "data": data, "next": next_url}
        return response

    client = AsyncMock() if use_async else Mock()
    client.get.side_effect = [make_response(["a", "b"], NEXT), make_response(["c"], None)]
    config = PaginationConfig(max_results=3)

    if use_async:
        detail = await async_monitor.get_monitor_check(client, "m", "c", pagination_config=config)
    else:
        detail = monitor.get_monitor_check(client, "m", "c", pagination_config=config)

    assert [page.id for page in detail.pages] == ["a", "b", "c"]
    assert detail.next is None
    assert client.get.call_count == 2
    assert client.get.call_args_list == [
        call("/v2/monitor/m/checks/c"),
        call(NEXT),
    ]
