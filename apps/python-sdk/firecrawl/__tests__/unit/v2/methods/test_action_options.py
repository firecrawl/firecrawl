"""Scroll and click action options accepted by the v2 scrape schema."""

import pytest

from firecrawl.v2.methods.scrape import _prepare_scrape_request
from firecrawl.v2.types import ClickAction, ScrapeOptions, ScrollAction


def _actions_payload(*actions):
    options = ScrapeOptions(actions=list(actions))
    return _prepare_scrape_request("https://example.com", options)["actions"]


def test_click_action_all_is_serialized_from_model():
    assert _actions_payload(ClickAction(selector=".item", all=True)) == [
        {"type": "click", "selector": ".item", "all": True}
    ]


def test_click_action_all_is_serialized_from_dict():
    assert _actions_payload({"type": "click", "selector": ".item", "all": True}) == [
        {"type": "click", "selector": ".item", "all": True}
    ]


def test_click_action_omits_all_when_unset():
    assert _actions_payload(ClickAction(selector=".item")) == [
        {"type": "click", "selector": ".item"}
    ]


@pytest.mark.parametrize("direction", ["up", "down", "left", "right"])
def test_scroll_action_directions(direction):
    assert _actions_payload(ScrollAction(direction=direction)) == [
        {"type": "scroll", "direction": direction}
    ]


@pytest.mark.parametrize("amount", [500, "viewport", "max"])
def test_scroll_action_amount_and_max_scrolls(amount):
    assert _actions_payload(
        ScrollAction(direction="down", amount=amount, max_scrolls=3)
    ) == [
        {
            "type": "scroll",
            "direction": "down",
            "amount": amount,
            "maxScrolls": 3,
        }
    ]


def test_scroll_action_accepts_camel_case_max_scrolls_dict():
    assert _actions_payload(
        {"type": "scroll", "direction": "down", "maxScrolls": 2}
    ) == [{"type": "scroll", "direction": "down", "maxScrolls": 2}]
