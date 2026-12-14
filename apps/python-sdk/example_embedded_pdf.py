"""Example: scrape PDFs embedded in a page with Firecrawl (#839).

A page can reference a PDF through <embed>, <iframe>, <object>, or a plain
<a href="...pdf">. Firecrawl's markdown output drops those references, so the
document is silently lost. This example extracts the candidates from the raw
HTML with the standard library, scrapes each one, and classifies failures so a
pipeline can degrade gracefully instead of aborting the whole crawl.

Run:
    pip install firecrawl-py
    export FIRECRAWL_API_KEY=...
    python apps/python-sdk/example_embedded_pdf.py https://example.com/docs
"""
from __future__ import annotations

import os
import sys
import time
from dataclasses import dataclass, field
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

PDF_ATTRS = {
    "embed": ("src",),
    "iframe": ("src",),
    "object": ("data",),
    "a": ("href",),
    "source": ("src",),
}


class _PdfLinkExtractor(HTMLParser):
    def __init__(self, base_url: str):
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.links: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        for name, value in attrs:
            if tag in PDF_ATTRS and name in PDF_ATTRS[tag] and value:
                absolute = urljoin(self.base_url, value)
                path = urlparse(absolute).path.lower()
                if path.endswith(".pdf") or "application/pdf" in name:
                    self.links.append(absolute)


def extract_pdf_links(html: str, base_url: str) -> list[str]:
    parser = _PdfLinkExtractor(base_url)
    parser.feed(html)
    # Preserve order while removing duplicates.
    return list(dict.fromkeys(parser.links))


@dataclass
class PdfResult:
    url: str
    content: str | None = None
    error: str | None = None
    attempts: int = 0

    @property
    def ok(self) -> bool:
        return self.error is None


@dataclass
class ScrapeReport:
    results: list[PdfResult] = field(default_factory=list)

    @property
    def succeeded(self) -> list[PdfResult]:
        return [r for r in self.results if r.ok]

    @property
    def failed(self) -> list[PdfResult]:
        return [r for r in self.results if not r.ok]

    def summary(self) -> str:
        return f"{len(self.succeeded)}/{len(self.results)} embedded PDFs scraped"


def scrape_embedded_pdfs(client, page_url: str, *, retries: int = 2) -> ScrapeReport:
    """Scrape a page, then every embedded PDF found in its raw HTML."""
    page = client.scrape(page_url, formats=["markdown", "html", "links"])
    html = getattr(page, "html", None) or (page.get("html", "") if isinstance(page, dict) else "")
    links = extract_pdf_links(html, page_url)

    report = ScrapeReport()
    for link in links:
        result = PdfResult(url=link)
        for attempt in range(1, retries + 2):
            result.attempts = attempt
            try:
                doc = client.scrape(link, formats=["markdown"])
                result.content = getattr(doc, "markdown", None) or ""
                break
            except Exception as exc:  # network / parser / rate limit
                result.error = f"{type(exc).__name__}: {exc}"
                if attempt <= retries:
                    time.sleep(0.5 * attempt)
        report.results.append(result)
    return report


def main() -> int:
    if not os.environ.get("FIRECRAWL_API_KEY"):
        print("set FIRECRAWL_API_KEY first", file=sys.stderr)
        return 2
    from firecrawl import Firecrawl  # imported lazily so --help works offline

    url = sys.argv[1] if len(sys.argv) > 1 else "https://example.com/docs"
    report = scrape_embedded_pdfs(Firecrawl(api_key=os.environ["FIRECRAWL_API_KEY"]), url)
    print(report.summary())
    for r in report.failed:
        print(f"[degraded] {r.url}: {r.error} after {r.attempts} attempts")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
