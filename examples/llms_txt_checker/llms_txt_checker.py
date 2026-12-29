"""Check a documentation site's /llms.txt against the URLs Firecrawl Map finds.

Point it at a docs site and it reports three things: pages Map can reach that
/llms.txt never mentions, entries /llms.txt lists that Map cannot find (usually
stale after a page moved), and URLs /llms.txt lists more than once.

The output is a Markdown summary for humans and JSON for scripts, and the exit
code can be wired into CI so a stale /llms.txt fails the build.

    python llms_txt_checker.py --base-url https://docs.example.com --fail-on any
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Tuple
from urllib.parse import urlsplit

DEFAULT_MAP_LIMIT = 5000
DEFAULT_TIMEOUT_SECONDS = 30
MAX_LLMS_TXT_BYTES = 8 * 1024 * 1024

EXIT_OK = 0
EXIT_INCONSISTENT = 1
EXIT_ERROR = 2

# [Title](https://example.com/page) with an optional title after the target, in
# any of the three delimiters Markdown allows. The leading (?<!!) keeps image
# syntax (![alt](src)) out: an image is an asset, not a page.
_MARKDOWN_LINK = re.compile(
    r"(?<!!)\[(?P<title>[^\]]*)\]\((?P<url>[^)\s]+)"
    r"(?:\s+(?:\"[^\"]*\"|'[^']*'|\([^()]*\)))?\)"
)
# A bare URL, not preceded by "(" or "]" so Markdown targets are not counted twice.
_BARE_URL = re.compile(r"(?<![\](])https?://[^\s)>\]\"']+")


class CheckError(Exception):
    """The check could not run at all."""


class MissingDocument(Exception):
    """The site does not serve the document (404 or 410)."""


def normalize_url(url: str) -> Optional[str]:
    """Return the key two links must share to count as the same page.

    Scheme, a leading "www.", the query string, the fragment, default ports and
    a trailing slash are all dropped, because none of them changes which page a
    documentation link points at. The path keeps its case: servers can be
    case-sensitive about it.
    """
    text = url.strip()
    if not text:
        return None
    if text.startswith("//"):
        text = "https:" + text
    try:
        parts = urlsplit(text)
        port = parts.port
    except ValueError:
        return None
    host = (parts.hostname or "").lower()
    if not host:
        return None
    if host.startswith("www."):
        host = host[4:]
    scheme = parts.scheme.lower()
    if port is not None and not (
        (scheme == "http" and port == 80)
        or (scheme in ("https", "") and port == 443)
    ):
        host = "{}:{}".format(host, port)
    path = parts.path or "/"
    if len(path) > 1:
        path = path.rstrip("/") or "/"
    return host + path


@dataclass(frozen=True)
class Link:
    """One URL as it appears in /llms.txt."""

    url: str
    key: str
    line: int
    title: Optional[str] = None


@dataclass
class Report:
    """What the check found."""

    base_url: str
    llms_url: str
    llms_found: bool
    map_checked: int
    llms_entries: int
    missing_from_llms: List[str]
    not_in_map: List[Dict[str, Any]]
    duplicates: List[Dict[str, Any]]

    @property
    def consistent(self) -> bool:
        return (
            self.llms_found
            and not self.missing_from_llms
            and not self.not_in_map
            and not self.duplicates
        )

    def to_dict(self) -> Dict[str, Any]:
        return {
            "base_url": self.base_url,
            "llms_url": self.llms_url,
            "llms_found": self.llms_found,
            "consistent": self.consistent,
            "map_urls": self.map_checked,
            "llms_entries": self.llms_entries,
            "missing_from_llms": list(self.missing_from_llms),
            "not_in_map": list(self.not_in_map),
            "duplicates": list(self.duplicates),
        }

    def to_markdown(self) -> str:
        lines = ["# /llms.txt check for {}".format(self.base_url), ""]
        if not self.llms_found:
            lines.append(
                "No `{}` was found, so every URL Map discovered is unlisted.".format(
                    self.llms_url
                )
            )
            lines.append("")
        lines.append(
            "Map returned {} URL(s); `{}` lists {} entr(y/ies).".format(
                self.map_checked, self.llms_url, self.llms_entries
            )
        )
        lines.append("")
        lines.append(
            "## Missing from /llms.txt ({})".format(len(self.missing_from_llms))
        )
        lines.append("")
        if self.missing_from_llms:
            lines.extend("- {}".format(url) for url in self.missing_from_llms)
        else:
            lines.append("None: every page Map found is listed.")
        lines.append("")
        lines.append("## Listed but not found by Map ({})".format(len(self.not_in_map)))
        lines.append("")
        if self.not_in_map:
            lines.extend(
                "- {} (line {})".format(entry["url"], entry["line"])
                for entry in self.not_in_map
            )
        else:
            lines.append("None: every listed URL is still reachable by Map.")
        lines.append("")
        lines.append("## Listed more than once ({})".format(len(self.duplicates)))
        lines.append("")
        if self.duplicates:
            lines.extend(
                "- {} (lines {})".format(
                    entry["url"], ", ".join(str(line) for line in entry["lines"])
                )
                for entry in self.duplicates
            )
        else:
            lines.append("None.")
        lines.append("")
        return "\n".join(lines)


def parse_llms_txt(text: str) -> List[Link]:
    """Extract the links an llms.txt file lists, with their line numbers."""
    links: List[Link] = []
    in_fence = False
    for number, line in enumerate(text.splitlines(), start=1):
        stripped = line.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        # Blank out the Markdown targets so the bare-URL pass below does not
        # report the same link twice, while keeping every offset intact.
        masked = _MARKDOWN_LINK.sub(
            lambda match: " " * (match.end() - match.start()), line
        )
        for match in _MARKDOWN_LINK.finditer(line):
            url = match.group("url").strip()
            key = normalize_url(url)
            if key is None:
                continue
            title = match.group("title").strip() or None
            links.append(Link(url=url, key=key, line=number, title=title))
        for match in _BARE_URL.finditer(masked):
            # Sentence punctuation right after a URL is not part of it.
            url = match.group(0).rstrip(".,;:!?'\"")
            key = normalize_url(url)
            if key is None:
                continue
            links.append(Link(url=url, key=key, line=number))
    return links


def build_report(
    base_url: str,
    llms_url: str,
    map_urls: Sequence[str],
    llms_links: Sequence[Link],
    llms_found: bool = True,
) -> Report:
    """Compare the two sets and describe the differences."""
    map_by_key: Dict[str, str] = {}
    for url in map_urls:
        key = normalize_url(url)
        if key is None or key in map_by_key:
            continue
        map_by_key[key] = url

    llms_by_key: Dict[str, List[Link]] = {}
    for link in llms_links:
        llms_by_key.setdefault(link.key, []).append(link)

    missing = [
        map_by_key[key] for key in sorted(map_by_key) if key not in llms_by_key
    ]
    not_in_map = [
        {"url": entries[0].url, "line": entries[0].line}
        for key, entries in sorted(llms_by_key.items())
        if key not in map_by_key
    ]
    duplicates = [
        {"url": entries[0].url, "lines": [entry.line for entry in entries]}
        for key, entries in sorted(llms_by_key.items())
        if len(entries) > 1
    ]

    return Report(
        base_url=base_url,
        llms_url=llms_url,
        llms_found=llms_found,
        map_checked=len(map_by_key),
        llms_entries=len(llms_links),
        missing_from_llms=missing,
        not_in_map=not_in_map,
        duplicates=duplicates,
    )


def default_llms_url(base_url: str) -> str:
    parts = urlsplit(base_url if "//" in base_url else "https://" + base_url)
    if not parts.hostname:
        raise CheckError("{} is not a URL".format(base_url))
    return "{}://{}/llms.txt".format(parts.scheme or "https", parts.netloc)


def http_fetch(url: str, timeout: float = DEFAULT_TIMEOUT_SECONDS) -> str:
    """Fetch a text document, refusing to read an unreasonable amount of it."""
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "firecrawl-llms-txt-checker/1.0",
            "Accept": "text/plain, text/markdown;q=0.9, */*;q=0.5",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read(MAX_LLMS_TXT_BYTES + 1)
            if len(raw) > MAX_LLMS_TXT_BYTES:
                raise CheckError(
                    "{} is larger than the {} byte limit".format(
                        url, MAX_LLMS_TXT_BYTES
                    )
                )
            charset = response.headers.get_content_charset() or "utf-8"
            return raw.decode(charset, errors="replace")
    except urllib.error.HTTPError as error:
        if error.code in (404, 410):
            raise MissingDocument(url) from error
        raise CheckError("{} answered HTTP {}".format(url, error.code)) from error
    except urllib.error.URLError as error:
        raise CheckError("{} could not be fetched: {}".format(url, error.reason)) from error
    except OSError as error:
        # A socket timeout or a dropped connection is an OSError, not a
        # URLError, and must become a reportable error rather than a traceback.
        raise CheckError("{} could not be fetched: {}".format(url, error)) from error


def _path_matches(url: str, prefix: str) -> bool:
    wanted = prefix if prefix.startswith("/") else "/" + prefix
    try:
        path = urlsplit(url).path or "/"
    except ValueError:
        return False
    return path == wanted or path.startswith(wanted.rstrip("/") + "/")


def discover_map_urls(
    base_url: str,
    client: Any,
    limit: int = DEFAULT_MAP_LIMIT,
    include_paths: Sequence[str] = (),
) -> List[str]:
    """Ask Firecrawl Map for the site's URLs and keep the requested paths.

    Map has no include-pattern option, so the prefixes are applied here, after
    the call: they narrow what is reported, not what is billed.
    """
    if client is None:
        raise CheckError("no Firecrawl client was provided")
    try:
        result = client.map(base_url, limit=limit, sitemap="include")
    except Exception as error:  # the SDK raises its own error types
        raise CheckError("Map failed for {}: {}".format(base_url, error)) from error

    links = getattr(result, "links", None)
    if links is None and isinstance(result, dict):
        links = result.get("links")

    urls: List[str] = []
    for entry in links or []:
        if isinstance(entry, str):
            url: Optional[str] = entry
        elif isinstance(entry, dict):
            url = entry.get("url")
        else:
            url = getattr(entry, "url", None)
        if isinstance(url, str) and url.strip():
            urls.append(url.strip())

    if include_paths:
        urls = [
            url for url in urls if any(_path_matches(url, prefix) for prefix in include_paths)
        ]
    return urls


def run_check(
    base_url: str,
    client: Any,
    llms_url: Optional[str] = None,
    limit: int = DEFAULT_MAP_LIMIT,
    include_paths: Sequence[str] = (),
    fetcher: Callable[[str, float], str] = http_fetch,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> Report:
    """Run both halves of the check and compare them."""
    target = llms_url or default_llms_url(base_url)
    map_urls = discover_map_urls(base_url, client, limit=limit, include_paths=include_paths)
    try:
        text = fetcher(target, timeout)
    except MissingDocument:
        return build_report(
            base_url=base_url,
            llms_url=target,
            map_urls=map_urls,
            llms_links=[],
            llms_found=False,
        )
    links = parse_llms_txt(text)
    if include_paths:
        # The same prefixes have to narrow both sides, or an entry outside the
        # selection would be reported as stale for no reason.
        links = [
            link
            for link in links
            if any(_path_matches(link.url, prefix) for prefix in include_paths)
        ]
    return build_report(
        base_url=base_url,
        llms_url=target,
        map_urls=map_urls,
        llms_links=links,
    )


def _sdk_client() -> Any:
    api_key = os.environ.get("FIRECRAWL_API_KEY")
    if not api_key:
        raise CheckError(
            "set FIRECRAWL_API_KEY so the example can call Map"
        )
    try:
        from firecrawl import Firecrawl  # imported here so tests need no SDK
    except ImportError as error:
        raise CheckError(
            "the Firecrawl Python SDK is not installed: pip install firecrawl-py"
        ) from error
    return Firecrawl(api_key=api_key)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Check a site's /llms.txt against the URLs Firecrawl Map discovers."
    )
    parser.add_argument("--base-url", required=True, help="Docs site root, e.g. https://docs.example.com")
    parser.add_argument("--llms-url", default=None, help="Defaults to <base-url>/llms.txt")
    parser.add_argument(
        "--limit",
        type=int,
        default=DEFAULT_MAP_LIMIT,
        help="Maximum URLs to ask Map for (default: %(default)s)",
    )
    parser.add_argument(
        "--include-path",
        action="append",
        default=[],
        metavar="PREFIX",
        help="Only report URLs under this path prefix; repeatable",
    )
    parser.add_argument(
        "--format",
        choices=("md", "json"),
        default="md",
        help="Output format (default: %(default)s)",
    )
    parser.add_argument("--out", default=None, help="Write the report here instead of stdout")
    parser.add_argument(
        "--fail-on",
        choices=("none", "missing", "stale", "any"),
        default="none",
        help="Exit 1 when this category is non-empty (default: %(default)s)",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_TIMEOUT_SECONDS,
        help="Seconds to wait for /llms.txt (default: %(default)s)",
    )
    return parser


def _should_fail(report: Report, fail_on: str) -> bool:
    if fail_on == "none":
        return False
    if fail_on == "missing":
        return bool(report.missing_from_llms) or not report.llms_found
    if fail_on == "stale":
        return bool(report.not_in_map)
    return not report.consistent


def main(
    argv: Optional[Sequence[str]] = None,
    client: Any = None,
    fetcher: Callable[[str, float], str] = http_fetch,
) -> int:
    args = build_parser().parse_args(argv)
    try:
        if client is None:
            client = _sdk_client()
        report = run_check(
            base_url=args.base_url,
            client=client,
            llms_url=args.llms_url,
            limit=args.limit,
            include_paths=args.include_path,
            fetcher=fetcher,
            timeout=args.timeout,
        )
    except CheckError as error:
        print("error: {}".format(error), file=sys.stderr)
        return EXIT_ERROR

    output = report.to_dict() if args.format == "json" else report.to_markdown()
    if args.format == "json":
        output = json.dumps(output, indent=2, sort_keys=True)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as handle:
            handle.write(output.rstrip("\n") + "\n")
    else:
        print(output)
    return EXIT_INCONSISTENT if _should_fail(report, args.fail_on) else EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
