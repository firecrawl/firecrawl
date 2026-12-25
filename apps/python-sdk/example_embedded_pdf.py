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
PDF_MIME = "application/pdf"


class _PdfLinkExtractor(HTMLParser):
    def __init__(self, base_url: str):
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.links: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = {name: (value or "") for name, value in attrs}
        # `<object type="application/pdf" data="...">` has no .pdf extension,
        # so the MIME value (not the attribute name) has to be inspected.
        declared_mime = attributes.get("type", "").lower().split(";")[0].strip()
        has_pdf_mime = declared_mime == PDF_MIME
        if tag not in PDF_ATTRS:
            return
        for name in PDF_ATTRS[tag]:
            value = attributes.get(name)
            if not value:
                continue
            absolute = urljoin(self.base_url, value)
            path = urlparse(absolute).path.lower()
            if path.endswith(".pdf") or (has_pdf_mime and name != "href"):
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
        # An empty markdown string is a valid result for an image-only PDF,
        # but a None content means the scrape never produced a document.
        return self.error is None and self.content is not None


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
    if retries < 0:
        raise ValueError("retries must be >= 0 (0 means one attempt, no retry)")
    # raw_html keeps sidebars/headers that the processed `html` format strips;
    # embedded PDF links frequently live there.
    page = client.scrape(page_url, formats=["markdown", "raw_html", "links"])
    raw_html = getattr(page, "raw_html", None)
    if raw_html is None and isinstance(page, dict):
        raw_html = page.get("raw_html")
    if raw_html is None:
        raw_html = getattr(page, "html", None)
        if raw_html is None and isinstance(page, dict):
            raw_html = page.get("html", "")
    links = extract_pdf_links(raw_html or "", page_url)

    report = ScrapeReport()
    for link in links:
        result = PdfResult(url=link)
        for attempt in range(1, retries + 2):
            result.attempts = attempt
            try:
                doc = client.scrape(link, formats=["markdown"])
                markdown = getattr(doc, "markdown", None)
                if markdown is None and isinstance(doc, dict):
                    markdown = doc.get("markdown")
                if markdown is None:
                    raise RuntimeError("scrape returned no markdown content")
                result.content = markdown
                result.error = None  # a later successful retry clears prior failures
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
