"""Crawl a documentation site with Firecrawl into the local knowledge base.

The crawler:

1. Maps the site with ``fc.map()`` to discover page URLs (same origin only).
2. Scrapes each page to Markdown with ``fc.scrape()``.
3. Stores the result in SQLite via :mod:`db`, skipping pages whose content
   hash did not change, so re-crawls only re-index what actually changed.

The Firecrawl client is injected, which keeps this module testable offline:
tests pass a stub with the same ``map``/``scrape`` surface and no API key.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from urllib.parse import urlsplit

from db import INSERTED, UPDATED, UNCHANGED, connect, upsert_page


MAX_MAP_LIMIT = 100_000


@dataclass
class CrawlResult:
    """Summary of one crawl run."""

    mapped: int = 0
    inserted: int = 0
    updated: int = 0
    unchanged: int = 0
    failed: int = 0
    errors: list = field(default_factory=list)

    @property
    def changed(self) -> int:
        return self.inserted + self.updated

    def summary(self) -> str:
        return (
            f"mapped {self.mapped} pages: "
            f"{self.inserted} new, {self.updated} updated, "
            f"{self.unchanged} unchanged, {self.failed} failed"
        )


def _same_origin(url: str, base_url: str) -> bool:
    def origin(value):
        parts = urlsplit(value)
        port = parts.port
        if not parts.hostname or parts.scheme not in ("http", "https") or parts.username is not None:
            raise ValueError("Expected an HTTP(S) URL without credentials")
        return parts.scheme, parts.hostname, port if port is not None else (443 if parts.scheme == "https" else 80)

    try:
        return origin(url) == origin(base_url)
    except ValueError:
        return False


def map_site(fc, site_url: str, limit: int = 500) -> list:
    """Return same-origin page URLs discovered by ``fc.map()``.

    Each element contains a URL and a title (empty if unavailable).
    """
    if not 1 <= limit <= MAX_MAP_LIMIT:
        raise ValueError(f"limit must be between 1 and {MAX_MAP_LIMIT}")
    result = fc.map(site_url, limit=limit)
    links = getattr(result, "links", None) or []
    urls, seen = [], set()
    for link in links:
        # MapData links may be objects or plain dicts depending on SDK version.
        if isinstance(link, dict):
            url = link.get("url", "")
            meta = link
        else:
            url = getattr(link, "url", "") or ""
            meta = {
                "title": getattr(link, "title", "") or "",
                "description": getattr(link, "description", "") or "",
            }
        if not url or url in seen or not _same_origin(url, site_url):
            continue
        seen.add(url)
        urls.append({"url": url, "title": meta.get("title") or ""})
        if len(urls) == limit:
            break
    return urls


def scrape_page(fc, url: str) -> dict:
    """Scrape one page to Markdown. Returns ``{"url", "title", "markdown"}``.

    Raises whatever the Firecrawl client raises on failure; the caller
    (:func:`crawl_site`) counts and reports failures.
    """
    doc = fc.scrape(url, formats=["markdown"], only_main_content=True)
    markdown = getattr(doc, "markdown", None) or ""
    title = getattr(doc, "title", None)
    if not title:
        metadata = getattr(doc, "metadata", None)
        title = getattr(metadata, "title", None) if metadata is not None else None
    return {"url": url, "title": title or "", "markdown": markdown}


def crawl_site(
    fc,
    site_url: str,
    db_path: str,
    limit: int = 500,
) -> CrawlResult:
    """Map, scrape and index a documentation site into ``db_path``.

    Re-running against the same database is safe and incremental: unchanged
    pages are not rewritten and not re-indexed.
    """
    result = CrawlResult()
    conn = connect(db_path)
    try:
        pages = map_site(fc, site_url, limit=limit)
        result.mapped = len(pages)
        for page in pages:
            try:
                scraped = scrape_page(fc, page["url"])
            except Exception as exc:  # keep crawling; report failures at the end
                result.failed += 1
                result.errors.append(f"{page['url']}: {exc}")
                continue
            outcome = upsert_page(
                conn,
                url=scraped["url"],
                title=scraped["title"] or page.get("title", ""),
                markdown=scraped["markdown"],
            )
            if outcome == INSERTED:
                result.inserted += 1
            elif outcome == UPDATED:
                result.updated += 1
            else:
                result.unchanged += 1
    finally:
        conn.close()
    return result
