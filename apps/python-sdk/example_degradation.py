"""
Example: Scraping with Graceful Degradation

This example shows how to build a resilient scraping pipeline with
Firecrawl that gracefully degrades when certain URLs fail to scrape.

Degradation strategies applied (in order):
    1. Retry with backoff — transient failures (network, 5xx).
    2. Fall back to Firecrawl's `wait_for` parameter with longer timeout.
    3. Skip the URL and log the failure rather than crashing the batch.
    4. Optionally use a secondary scraping method as a last resort.

The key insight: partial success is better than total failure.
"""

from __future__ import annotations

import os
import time
from dataclasses import dataclass, field
from typing import Any, Optional

from dotenv import load_dotenv

load_dotenv()

from firecrawl import FirecrawlApp


# ---------------------------------------------------------------------------
# Data classes for results
# ---------------------------------------------------------------------------
@dataclass
class ScrapeOutcome:
    url: str
    ok: bool
    markdown: Optional[str] = None
    error: Optional[str] = None
    strategy_used: str = "primary"  # primary | retry | extended_timeout | skipped | secondary


# ---------------------------------------------------------------------------
# Degradation pipeline
# ---------------------------------------------------------------------------
class ResilientScraper:
    """Wrap FirecrawlApp.scrape_url with multi-level fallback."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        max_retries: int = 2,
        initial_wait_for: int = 5000,
        extended_wait_for: int = 20000,
        request_timeout: int = 30,
    ):
        self.app = FirecrawlApp(api_key=api_key or os.getenv("FIRECRAWL_API_KEY"))
        self.max_retries = max_retries
        self.initial_wait_for = initial_wait_for
        self.extended_wait_for = extended_wait_for
        self.request_timeout = request_timeout

    def scrape_with_degradation(self, url: str) -> ScrapeOutcome:
        """
        Try to scrape ``url`` with escalating fallback strategies.
        """

        # Strategy 1 & 2: primary + retries with backoff
        for attempt in range(1, self.max_retries + 2):
            if attempt == 1:
                strategy = "primary"
            else:
                strategy = "retry"

            try:
                result = self.app.scrape_url(
                    url,
                    params={
                        "formats": ["markdown"],
                        "wait_for": self.initial_wait_for,
                        "timeout": self.request_timeout * 1000,
                    },
                )
                markdown = (
                    result.get("markdown")
                    or result.get("data", {}).get("markdown")
                    or ""
                )
                if markdown:
                    return ScrapeOutcome(
                        url=url, ok=True, markdown=markdown, strategy_used=strategy
                    )
            except Exception as exc:
                msg = str(exc).lower()
                retryable = any(
                    kw in msg
                    for kw in (
                        "timeout", "connection", "network", "502", "503",
                        "504", "rate", "429",
                    )
                )
                if not retryable:
                    # Terminal error — don't retry with primary strategy
                    break

                if attempt <= self.max_retries:
                    backoff = 2 ** attempt
                    print(f"[Degrade] {url} attempt {attempt} failed, backoff {backoff}s: {exc}")
                    time.sleep(backoff)

        # Strategy 3: extended wait_for
        print(f"[Degrade] {url} trying extended wait_for={self.extended_wait_for}ms")
        try:
            result = self.app.scrape_url(
                url,
                params={
                    "formats": ["markdown"],
                    "wait_for": self.extended_wait_for,
                    "timeout": self.request_timeout * 2 * 1000,
                },
            )
            markdown = (
                result.get("markdown")
                or result.get("data", {}).get("markdown")
                or ""
            )
            if markdown:
                return ScrapeOutcome(
                    url=url, ok=True, markdown=markdown, strategy_used="extended_timeout"
                )
        except Exception as exc:
            print(f"[Degrade] {url} extended timeout also failed: {exc}")

        # Strategy 4: skip gracefully
        print(f"[Degrade] {url} → skipping (all strategies exhausted)")
        return ScrapeOutcome(
            url=url,
            ok=False,
            error="All degradation strategies failed",
            strategy_used="skipped",
        )

    def scrape_batch(self, urls: list[str]) -> list[ScrapeOutcome]:
        """Scrape a batch of URLs, tolerating per-URL failures."""
        results: list[ScrapeOutcome] = []
        for url in urls:
            results.append(self.scrape_with_degradation(url))
        return results


# ---------------------------------------------------------------------------
# Example usage
# ---------------------------------------------------------------------------
def main():
    scraper = ResilientScraper()

    urls = [
        "https://firecrawl.dev",
        "https://httpbin.org/status/200",
        # Intentionally problematic URLs to demonstrate degradation
        # "https://httpbin.org/delay/10",
        # "https://this-domain-surely-does-not-exist.example",
    ]

    outcomes = scraper.scrape_batch(urls)

    ok = sum(1 for o in outcomes if o.ok)
    fail = len(outcomes) - ok
    print(f"\nDone. {ok} succeeded, {fail} failed.")

    for o in outcomes:
        status = "✓" if o.ok else "✗"
        snippet = (o.markdown or o.error or "")[:60].replace("\n", " ")
        print(f"  {status} [{o.strategy_used}] {o.url} → {snippet}...")


if __name__ == "__main__":
    main()
