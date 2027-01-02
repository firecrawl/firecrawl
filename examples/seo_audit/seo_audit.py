#!/usr/bin/env python3
"""
Example: crawl a website with the Firecrawl Python SDK and produce an SEO audit report.

For each crawled page the script checks:
  - missing or duplicate <title>
  - missing or over-long meta description
  - missing or multiple H1 headings
  - thin content (word count below a threshold)

It also collects internal links from the crawled pages and flags broken ones
(non-200 status), recording which page each broken link was found on.

Outputs:
  - seo_report.md   human-readable summary grouped by issue type
  - seo_report.csv  one row per page with its issues
  - a console summary

Setup:
  pip install -r requirements.txt
  cp .env.example .env   # then add your real FIRECRAWL_API_KEY
  export FIRECRAWL_API_KEY=$(grep FIRECRAWL_API_KEY .env | cut -d= -f2)

Usage:
  python seo_audit.py https://example.com --limit 20

The page limit bounds the crawl cost; see the README for credit notes.
"""

import argparse
import csv
import os
import re
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from urllib.parse import urljoin, urlparse

DEFAULT_PAGE_LIMIT = 20
DEFAULT_MAX_DESCRIPTION_LENGTH = 160
DEFAULT_MIN_WORD_COUNT = 100
DEFAULT_MAX_LINK_CHECKS = 100

REPORT_MD = "seo_report.md"
REPORT_CSV = "seo_report.csv"


@dataclass
class AuditConfig:
    """Thresholds for the on-page checks."""

    max_description_length: int = DEFAULT_MAX_DESCRIPTION_LENGTH
    min_word_count: int = DEFAULT_MIN_WORD_COUNT


@dataclass
class PageResult:
    """Audit outcome for a single crawled page."""

    url: str
    title: str | None
    meta_description: str | None
    h1_count: int
    word_count: int
    issues: list[str] = field(default_factory=list)


def extract_headings(markdown: str) -> dict[str, list[str]]:
    """Pull ATX headings out of a markdown document, grouped by level.

    Only ``#``-style headings are recognised (setext headings are rare in
    Firecrawl markdown output). Fenced code blocks are skipped so example
    markdown inside ```` ``` ```` fences is not miscounted.
    """
    headings: dict[str, list[str]] = defaultdict(list)
    in_fence = False
    for line in (markdown or "").splitlines():
        stripped = line.strip()
        if stripped.startswith("```") or stripped.startswith("~~~"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        match = re.match(r"^(#{1,6})\s+(.+?)\s*#*\s*$", line)
        if match:
            headings[f"h{len(match.group(1))}"].append(match.group(2))
    return headings


def count_words(text: str) -> int:
    """Approximate word count of rendered text: strip markdown link/image
    syntax and code fences, then count word-like tokens."""
    if not text:
        return 0
    cleaned = re.sub(r"```.*?```", " ", text, flags=re.DOTALL)
    cleaned = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", cleaned)
    cleaned = re.sub(r"[#>*_`|~]", " ", cleaned)
    return len(re.findall(r"\w+", cleaned))


def audit_page(page: dict, config: AuditConfig) -> PageResult:
    """Run the on-page checks for one crawled page.

    ``page`` is a dict with keys: url, title, description, markdown.
    Pure function - no network access - so it can be unit-tested offline.
    """
    issues: list[str] = []

    title = (page.get("title") or "").strip() or None
    description = (page.get("description") or "").strip() or None
    markdown = page.get("markdown") or ""

    if title is None:
        issues.append("missing title")

    if description is None:
        issues.append("missing meta description")
    elif len(description) > config.max_description_length:
        issues.append(
            f"meta description too long ({len(description)} chars, "
            f"max {config.max_description_length})"
        )

    headings = extract_headings(markdown)
    h1_count = len(headings.get("h1", []))
    if h1_count == 0:
        issues.append("no H1 heading")
    elif h1_count > 1:
        issues.append(f"multiple H1 headings ({h1_count})")

    word_count = count_words(markdown)
    if word_count < config.min_word_count:
        issues.append(f"thin content ({word_count} words, min {config.min_word_count})")

    return PageResult(
        url=page.get("url", ""),
        title=title,
        meta_description=description,
        h1_count=h1_count,
        word_count=word_count,
        issues=issues,
    )


def flag_duplicate_titles(results: list[PageResult]) -> None:
    """Mark pages whose <title> is shared with at least one other page."""
    by_title: dict[str, list[PageResult]] = defaultdict(list)
    for result in results:
        if result.title:
            by_title[result.title.casefold()].append(result)

    for title, group in by_title.items():
        if len(group) < 2:
            continue
        for result in group:
            others = [r.url for r in group if r is not result]
            result.issues.append(
                f"duplicate title (also used by {len(others)} other page(s): "
                + ", ".join(others[:3])
                + (", ..." if len(others) > 3 else "")
                + ")"
            )


def normalize_url(url: str) -> str:
    """Match host and scheme case-insensitively and retain the query verbatim."""
    # urlparse().geturl() drops a trailing '?', which some servers distinguish.
    address, separator, query = url.partition("#")[0].partition("?")
    parsed = urlparse(address)
    normalized = parsed._replace(
        scheme=parsed.scheme.lower(), netloc=parsed.netloc.lower(), path=parsed.path.rstrip("/")
    ).geturl()
    return normalized + separator + query


def extract_internal_links(markdown: str, base_url: str, site_url: str | None = None) -> set[str]:
    """Absolute internal link URLs found in a markdown document.

    Relative links are resolved against ``base_url``; anchors, mailto:,
    tel:, javascript: and off-site links are dropped.
    """
    internal: set[str] = set()
    base_netloc = urlparse(site_url or base_url).netloc.lower()
    for target in re.findall(r"(?<!!)\[[^\]]*\]\(([^)\s]+)", markdown or ""):
        if target.startswith(("#", "mailto:", "tel:", "javascript:")):
            continue
        absolute = urljoin(base_url, target)
        _, separator, query = target.partition("#")[0].partition("?")
        if separator and not query:
            # urljoin may otherwise inherit a nonempty query from the base URL.
            absolute = absolute.partition("#")[0].partition("?")[0] + "?"
        parsed = urlparse(absolute)
        if parsed.scheme not in ("http", "https"):
            continue
        if parsed.netloc.lower() != base_netloc:
            continue
        internal.add(normalize_url(absolute))
    return internal


def collect_internal_links(
    results: list[PageResult], pages_by_url: dict[str, dict], base_url: str
) -> dict[str, list[str]]:
    """Map each internal link URL to the pages it was found on.

    Links to pages that were already crawled are skipped (their status is
    known from the crawl itself).
    """
    crawled = {normalize_url(r.url) for r in results}
    failed = {normalize_url(url) for url, page in pages_by_url.items()
              if page.get("status_code") not in (None, 200)}
    found_on: dict[str, list[str]] = defaultdict(list)
    for result in results:
        page = pages_by_url.get(result.url, {})
        for link in sorted(extract_internal_links(page.get("markdown", ""), result.url, base_url)):
            if link in crawled and link not in failed:
                continue
            if link not in found_on[result.url]:
                found_on[result.url].append(link)
    return found_on


def find_broken_links(
    found_on: dict[str, list[str]],
    check_status,
    max_checks: int = DEFAULT_MAX_LINK_CHECKS,
    known_statuses: dict[str, int] | None = None,
) -> list[dict]:
    """Check uncrawled internal links and return the broken ones.

    ``check_status(url)`` returns an HTTP status code (or raises). A link is
    reported as broken when the status is not 200 or the check errored;
    errors are marked with status ``"error"``. Known statuses are reused. At most ``max_checks`` additional scrapes run.
    """
    distinct = sorted({link for links in found_on.values() for link in links})
    broken: list[dict] = []
    if max_checks < 0:
        raise ValueError("max_checks must be non-negative")
    known = known_statuses or {}
    checked = 0
    for link in distinct:
        if link in known:
            status = known[link]
        elif checked < max_checks:
            checked += 1
            try:
                status = check_status(link)
            except Exception:
                status = "error"
        else:
            continue
        if status != 200:
            broken.append(
                {
                    "url": link,
                    "status": status,
                    "found_on": sorted(
                        page for page, links in found_on.items() if link in links
                    ),
                }
            )
    return broken


def build_reports(
    results: list[PageResult],
    broken_links: list[dict],
    base_url: str,
    config: AuditConfig,
) -> tuple[str, str]:
    """Render the markdown and CSV reports. Pure functions over the results."""
    issue_counts: dict[str, int] = defaultdict(int)
    for result in results:
        for issue in result.issues:
            issue_counts[issue.split(" (")[0]] += 1

    lines = [
        "# SEO Audit Report",
        "",
        f"- Site: {base_url}",
        f"- Pages crawled: {len(results)}",
        f"- Pages with issues: {sum(1 for r in results if r.issues)}",
        f"- Broken internal links: {len(broken_links)}",
        f"- Thresholds: max meta description {config.max_description_length} chars, "
        f"min word count {config.min_word_count}",
        "",
        "## Issues by type",
        "",
    ]
    if issue_counts:
        lines.append("| Issue | Pages affected |")
        lines.append("| --- | --- |")
        for issue, count in sorted(issue_counts.items(), key=lambda kv: -kv[1]):
            lines.append(f"| {issue} | {count} |")
    else:
        lines.append("No on-page issues found.")

    lines += ["", "## Pages with issues", ""]
    for result in results:
        if not result.issues:
            continue
        lines.append(f"### {result.url}")
        lines.append(f"- Title: {result.title or '(missing)'}")
        for issue in result.issues:
            lines.append(f"- {issue}")
        lines.append("")

    lines += ["## Broken internal links", ""]
    if broken_links:
        lines.append("| Link | Status | Found on |")
        lines.append("| --- | --- | --- |")
        for entry in broken_links:
            lines.append(
                f"| {entry['url']} | {entry['status']} | "
                + ", ".join(entry["found_on"])
                + " |"
            )
    else:
        lines.append("No broken internal links found among the checked links.")
    lines.append("")

    csv_rows = []
    for result in results:
        csv_rows.append(
            {
                "url": result.url,
                "title": result.title or "",
                "meta_description": result.meta_description or "",
                "h1_count": result.h1_count,
                "word_count": result.word_count,
                "issues": "; ".join(result.issues),
            }
        )
    return "\n".join(lines), csv_rows


def write_reports(output_dir: str, markdown_report: str, csv_rows: list[dict]) -> tuple[str, str]:
    md_path = os.path.join(output_dir, REPORT_MD)
    csv_path = os.path.join(output_dir, REPORT_CSV)
    with open(md_path, "w", encoding="utf-8") as handle:
        handle.write(markdown_report)
    fieldnames = [
        "url",
        "title",
        "meta_description",
        "h1_count",
        "word_count",
        "issues",
    ]
    with open(csv_path, "w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(csv_rows)
    return md_path, csv_path


def pages_from_crawl(job) -> list[dict]:
    """Convert Firecrawl crawl results (CrawlJob.data) into plain page dicts."""
    pages = []
    for doc in job.data or []:
        metadata = getattr(doc, "metadata", None)
        url = (
            getattr(doc, "url", None)
            or getattr(metadata, "url", None)
            or getattr(metadata, "source_url", None)
            or ""
        )
        if not url:
            continue
        pages.append(
            {
                "url": url,
                "status_code": getattr(metadata, "status_code", None),
                "title": getattr(doc, "title", None)
                or getattr(metadata, "title", None),
                "description": getattr(doc, "description", None)
                or getattr(metadata, "description", None),
                "markdown": getattr(doc, "markdown", None) or "",
            }
        )
    return pages


def main() -> int:
    parser = argparse.ArgumentParser(description="SEO audit report for a website")
    parser.add_argument("url", help="start URL to crawl, e.g. https://example.com")
    parser.add_argument(
        "--limit",
        type=int,
        default=DEFAULT_PAGE_LIMIT,
        help=f"max pages to crawl (default {DEFAULT_PAGE_LIMIT}); bounds crawl cost",
    )
    parser.add_argument(
        "--max-description-length",
        type=int,
        default=DEFAULT_MAX_DESCRIPTION_LENGTH,
        help="flag meta descriptions longer than this (default 160)",
    )
    parser.add_argument(
        "--min-words",
        type=int,
        default=DEFAULT_MIN_WORD_COUNT,
        help="flag pages with fewer words than this (default 100)",
    )
    parser.add_argument(
        "--max-link-checks",
        type=int,
        default=DEFAULT_MAX_LINK_CHECKS,
        help=f"max uncrawled internal links to verify (default {DEFAULT_MAX_LINK_CHECKS})",
    )
    parser.add_argument(
        "--output-dir",
        default=".",
        help="directory for seo_report.md / seo_report.csv (default: current directory)",
    )
    args = parser.parse_args()

    if args.limit < 1 or args.max_link_checks < 0:
        parser.error("--limit must be positive and --max-link-checks must be non-negative")
    api_key = os.environ.get("FIRECRAWL_API_KEY")
    if not api_key:
        print("Error: set the FIRECRAWL_API_KEY environment variable (see .env.example).")
        return 1

    config = AuditConfig(
        max_description_length=args.max_description_length,
        min_word_count=args.min_words,
    )
    from firecrawl import Firecrawl

    app = Firecrawl(api_key=api_key)

    print(f"Crawling {args.url} (limit {args.limit} pages)...")
    job = app.crawl(args.url, limit=args.limit, formats=["markdown"])
    pages = pages_from_crawl(job)
    if not pages:
        print("No pages returned by the crawl; nothing to audit.")
        return 1
    print(f"Crawled {len(pages)} pages.")

    results = [audit_page(page, config) for page in pages]
    flag_duplicate_titles(results)
    pages_by_url = {page["url"]: page for page in pages}

    print("Checking uncrawled internal links...")
    found_on = collect_internal_links(results, pages_by_url, args.url)

    def check_status(url: str) -> int | str:
        doc = app.scrape(url, formats=["markdown"])
        status = getattr(getattr(doc, "metadata", None), "status_code", None)
        return int(status) if status is not None else "error"

    known = {normalize_url(page["url"]): page["status_code"] for page in pages
             if page["status_code"] is not None}
    broken_links = find_broken_links(found_on, check_status, args.max_link_checks, known)

    markdown_report, csv_rows = build_reports(results, broken_links, args.url, config)
    os.makedirs(args.output_dir, exist_ok=True)
    md_path, csv_path = write_reports(args.output_dir, markdown_report, csv_rows)

    print()
    print(f"Pages crawled:        {len(results)}")
    print(f"Pages with issues:    {sum(1 for r in results if r.issues)}")
    issue_counts: dict[str, int] = defaultdict(int)
    for result in results:
        for issue in result.issues:
            issue_counts[issue.split(" (")[0]] += 1
    for issue, count in sorted(issue_counts.items(), key=lambda kv: -kv[1]):
        print(f"  {issue}: {count}")
    print(f"Broken internal links: {len(broken_links)}")
    for entry in broken_links:
        print(f"  {entry['status']} {entry['url']} (found on {', '.join(entry['found_on'])})")
    print(f"\nReports written to:\n  {md_path}\n  {csv_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
