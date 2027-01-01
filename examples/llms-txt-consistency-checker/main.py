"""Compare a site's llms.txt with documentation URLs discovered by Firecrawl Map."""

import argparse
import json
import os
import re
from collections import Counter
from collections.abc import Iterable
from dataclasses import asdict, dataclass
from pathlib import Path
from urllib.parse import quote, urljoin, urlsplit

import httpx
from markdown_it import MarkdownIt


def normalize_url(url: str) -> str | None:
    """Return a comparison key for an absolute web URL, never a fetch target."""
    if not url or any(c.isspace() for c in url) or "\\" in url:
        return None
    try:
        parts = urlsplit(url)
        host = parts.hostname
        port = parts.port
    except ValueError:
        return None
    if parts.scheme not in ("http", "https") or not host or parts.username is not None:
        return None

    host = host.removeprefix("www.")
    if not host or "%" in host:
        return None
    if ":" in host:  # IPv6 literals need brackets when rebuilding the URL.
        host = f"[{host}]"
    default_port = 80 if parts.scheme == "http" else 443
    if port is not None and port != default_port:
        host = f"{host}:{port}"
    # Match the Markdown parser's UTF-8 escaping without unescaping "%2F" into "/".
    path = quote(parts.path.rstrip("/") or "/", safe="/%:@!$&'()*+,;=")
    return f"https://{host}{path}"


def parse_llms_txt(text: str, base_url: str) -> list[str]:
    """Resolve Markdown links against the root file, keeping repeated links."""
    file_url = urljoin(base_url, "/llms.txt")
    urls = []
    for block in MarkdownIt("commonmark").parse(text):
        for token in block.children or []:
            if token.type != "link_open":
                continue
            href = token.attrGet("href")
            if not href or href.startswith(("#", "?")):
                continue
            try:
                url = urljoin(file_url, href)
                if urlsplit(url).scheme in ("http", "https"):
                    urls.append(url)
            except ValueError:
                continue  # Skip malformed links and keep parsing.
    return urls


@dataclass
class Report:
    map_count: int
    llms_txt_count: int
    missing_from_llms_txt: list[str]
    not_found_by_map: list[str]
    duplicates: dict[str, int]

    @property
    def has_diff(self) -> bool:
        return any((self.missing_from_llms_txt, self.not_found_by_map, self.duplicates))

    def markdown(self) -> str:
        lines = [
            "# llms.txt consistency check",
            "",
            "| Source | Unique URLs in scope |",
            "| --- | ---: |",
            f"| Map | {self.map_count} |",
            f"| llms.txt | {self.llms_txt_count} |",
        ]
        for title, urls in (
            ("Missing from llms.txt", self.missing_from_llms_txt),
            ("Not found by Map", self.not_found_by_map),
            ("Duplicates in llms.txt", self.duplicates),
        ):
            lines.extend(["", f"## {title} ({len(urls)})", ""])
            if not urls:
                lines.append("None.")
            for url in urls:
                suffix = f" ({urls[url]} occurrences)" if isinstance(urls, dict) else ""
                lines.append(f"- `{url}`{suffix}")
        return "\n".join(lines)


def compare_urls(
    map_urls: Iterable[str],
    llms_urls: Iterable[str],
    base_url: str,
    include_pattern: re.Pattern[str] | None = None,
) -> Report:
    """Count distinct page URLs and report every repeated llms.txt destination."""
    normalized_base = normalize_url(base_url)
    if normalized_base is None:
        raise ValueError("Expected an absolute HTTP(S) base URL")
    base = urlsplit(normalized_base)
    prefix = base.path.rstrip("/")

    def in_scope(urls: Iterable[str]) -> Iterable[str]:
        for url in urls:
            key = normalize_url(url)
            if key is None:
                continue
            parts = urlsplit(key)
            if parts.netloc != base.netloc or parts.path == "/llms.txt":
                continue
            if parts.path != prefix and not parts.path.startswith(prefix + "/"):
                continue
            if include_pattern is None or include_pattern.search(parts.path):
                yield key

    mapped = set(in_scope(map_urls))
    listed = Counter(in_scope(llms_urls))
    return Report(
        map_count=len(mapped),
        llms_txt_count=len(listed),
        missing_from_llms_txt=sorted(mapped - listed.keys()),
        not_found_by_map=sorted(listed.keys() - mapped),
        duplicates=dict(sorted((url, n) for url, n in listed.items() if n > 1)),
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_url", help="HTTP(S) site or documentation subtree to map")
    parser.add_argument(
        "--limit", type=int, default=1000, help="Map limit (default: 1000)"
    )
    parser.add_argument(
        "--include-pattern", help="Regex to search in paths on both sides"
    )
    parser.add_argument(
        "--format",
        choices=("markdown", "json"),
        default="markdown",
        help="Report format on stdout (default: markdown)",
    )
    parser.add_argument(
        "--json-out", type=Path, help="Also write the JSON report to a file"
    )
    parser.add_argument(
        "--fail-on-diff", action="store_true", help="Exit 1 on any finding"
    )
    args = parser.parse_args(argv)

    if not normalize_url(args.base_url):
        parser.error("base_url must be an absolute HTTP(S) URL without credentials")
    if not 1 <= args.limit <= 100_000:
        parser.error("--limit must be between 1 and 100000")
    try:
        pattern = re.compile(args.include_pattern) if args.include_pattern else None
    except re.error as exc:
        parser.error(f"invalid --include-pattern: {exc}")

    api_key = (os.getenv("FIRECRAWL_API_KEY") or "").strip()
    if not api_key:
        parser.error("set FIRECRAWL_API_KEY before running the checker")
    try:
        from firecrawl import Firecrawl
    except ImportError:
        parser.error("install the SDK with python -m pip install -r requirements.txt")

    # Check that the file is available before spending a Map request.
    try:
        response = httpx.get(
            urljoin(args.base_url, "/llms.txt"), timeout=15, follow_redirects=True
        )
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        parser.error(f"could not fetch /llms.txt (HTTP {exc.response.status_code})")
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        parser.error(f"could not fetch /llms.txt ({type(exc).__name__})")
    if "text/html" in response.headers.get("content-type", "").lower():
        parser.error("expected Markdown at /llms.txt but received HTML")
    listed_urls = parse_llms_txt(response.text, str(response.url))

    try:
        client = Firecrawl(api_key=api_key)
        result = client.map(
            args.base_url,
            limit=args.limit,
            include_subdomains=False,
            ignore_query_parameters=True,
        )
    except Exception as exc:
        # SDK errors may contain request details. Report only the type and status.
        status = getattr(exc, "status_code", None)
        detail = f"HTTP {status}" if status else type(exc).__name__
        parser.error(f"Firecrawl Map failed ({detail})")

    report = compare_urls(
        (link.url for link in result.links), listed_urls, args.base_url, pattern
    )
    payload = json.dumps(asdict(report), indent=2)
    if args.json_out:
        try:
            args.json_out.write_text(payload + "\n", encoding="utf-8")
        except OSError as exc:
            parser.error(f"could not write JSON report: {exc}")
    print(payload if args.format == "json" else report.markdown())
    return 1 if args.fail_on_diff and report.has_diff else 0


if __name__ == "__main__":
    raise SystemExit(main())
