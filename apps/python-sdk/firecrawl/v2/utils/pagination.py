import time
from typing import Awaitable, Callable, List, Optional, Tuple, Type, TypeVar

import httpx
import requests

from ..types import PaginationConfig
from .error_handler import FirecrawlError

T = TypeVar("T")
R = TypeVar("R")


def _pagination_limits(
    pagination_config: Optional[PaginationConfig],
) -> Tuple[Optional[int], Optional[int], Optional[float]]:
    if not pagination_config:
        return None, None, None
    return (
        pagination_config.max_pages,
        pagination_config.max_results,
        pagination_config.max_wait_time,
    )


def paginate_sync(
    fetch_page: Callable[[str], R],
    parse_page: Callable[[R], Tuple[List[T], Optional[str]]],
    initial_items: List[T],
    next_url: str,
    pagination_config: Optional[PaginationConfig] = None,
    *,
    monotonic: Callable[[], float] = time.monotonic,
    is_http_error: Callable[[R], bool] = lambda response: not response.ok,
    handled_errors: Tuple[Type[BaseException], ...] = (FirecrawlError,),
    fetch_errors: Tuple[Type[BaseException], ...] = (requests.RequestException,),
    stop_on_repeated_empty: bool = True,
    on_http_error: Optional[Callable[[R], None]] = None,
    on_parse_error: Optional[Callable[[BaseException], None]] = None,
    on_fetch_error: Optional[Callable[[BaseException], None]] = None,
) -> Tuple[List[T], Optional[str]]:
    """Follow paginated `next` URLs and return `(items, unread_next_url)`."""
    items = initial_items.copy()
    current_url: Optional[str] = next_url
    page_count = 0
    max_pages, max_results, max_wait_time = _pagination_limits(pagination_config)
    start_time = monotonic()

    while current_url:
        if max_pages is not None and page_count >= max_pages:
            break
        if max_wait_time is not None and (monotonic() - start_time) > max_wait_time:
            break
        if max_results is not None and len(items) >= max_results:
            current_url = None
            break

        try:
            response = fetch_page(current_url)
        except fetch_errors as error:
            handler = on_fetch_error or on_parse_error
            if handler is not None:
                handler(error)
            break
        if is_http_error(response):
            if on_http_error is not None:
                on_http_error(response)
            break

        try:
            page_items, next_page_url = parse_page(response)
        except handled_errors as error:
            if on_parse_error is not None:
                on_parse_error(error)
            break

        for item in page_items:
            if max_results is not None and len(items) >= max_results:
                break
            items.append(item)

        if max_results is not None and len(items) >= max_results:
            current_url = None
            break

        if stop_on_repeated_empty and not page_items and next_page_url == current_url:
            current_url = None
            break

        current_url = next_page_url
        page_count += 1

    return items, current_url


async def paginate_async(
    fetch_page: Callable[[str], Awaitable[R]],
    parse_page: Callable[[R], Awaitable[Tuple[List[T], Optional[str]]]],
    initial_items: List[T],
    next_url: str,
    pagination_config: Optional[PaginationConfig] = None,
    *,
    monotonic: Callable[[], float] = time.monotonic,
    is_http_error: Callable[[R], bool] = lambda response: response.status_code >= 400,
    handled_errors: Tuple[Type[BaseException], ...] = (FirecrawlError,),
    fetch_errors: Tuple[Type[BaseException], ...] = (httpx.HTTPError,),
    stop_on_repeated_empty: bool = True,
    on_http_error: Optional[Callable[[R], None]] = None,
    on_parse_error: Optional[Callable[[BaseException], None]] = None,
    on_fetch_error: Optional[Callable[[BaseException], None]] = None,
) -> Tuple[List[T], Optional[str]]:
    """Async counterpart of `paginate_sync` returning `(items, unread_next_url)`."""
    items = initial_items.copy()
    current_url: Optional[str] = next_url
    page_count = 0
    max_pages, max_results, max_wait_time = _pagination_limits(pagination_config)
    start_time = monotonic()

    while current_url:
        if max_pages is not None and page_count >= max_pages:
            break
        if max_wait_time is not None and (monotonic() - start_time) > max_wait_time:
            break
        if max_results is not None and len(items) >= max_results:
            current_url = None
            break

        try:
            response = await fetch_page(current_url)
        except fetch_errors as error:
            handler = on_fetch_error or on_parse_error
            if handler is not None:
                handler(error)
            break
        if is_http_error(response):
            if on_http_error is not None:
                on_http_error(response)
            break

        try:
            page_items, next_page_url = await parse_page(response)
        except handled_errors as error:
            if on_parse_error is not None:
                on_parse_error(error)
            break

        for item in page_items:
            if max_results is not None and len(items) >= max_results:
                break
            items.append(item)

        if max_results is not None and len(items) >= max_results:
            current_url = None
            break

        if stop_on_repeated_empty and not page_items and next_page_url == current_url:
            current_url = None
            break

        current_url = next_page_url
        page_count += 1

    return items, current_url
