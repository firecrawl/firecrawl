#!/usr/bin/env python3
"""Crawl a documentation site into a local Markdown knowledge base.

Unlike a map-then-scrape loop, this example uses Firecrawl's native
asynchronous crawl job (``start_crawl`` / ``get_crawl_status``). The job ID
is persisted to ``<output-dir>/.crawl-state.json`` immediately after the job
is created, so killing this process (Ctrl+C, a crash, a closed laptop)
during polling never loses work and never re-spends credits: re-running the
same command re-attaches to the same server-side job and only writes pages
whose content actually changed.

Output layout::

    knowledge-base/
      index.md            human-readable table of contents
      index-page.md       the crawled site root (kept apart from index.md)
      manifest.json       machine-readable page list (url, title, path, sha256)
      .crawl-state.json   resumable job state (safe to delete to start over)
      docs/guide.md       one Markdown file per crawled page, with frontmatter

Usage::

    export FIRECRAWL_API_KEY=fc-...
    python crawl_docs.py https://docs.example.com --limit 100
    # interrupted? just run the exact same command again to resume.
    python crawl_docs.py https://docs.example.com --limit 100
    # want a fresh crawl (spends new credits)?
    python crawl_docs.py https://docs.example.com --limit 100 --force-new
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import re
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterable, Optional
from urllib.parse import parse_qsl, quote, unquote, urlencode, urlsplit, urlunsplit

STATE_FILE = ".crawl-state.json"
MANIFEST_FILE = "manifest.json"
INDEX_FILE = "index.md"
TERMINAL_STATUSES = {"completed", "failed", "cancelled"}


class CrawlDocsError(RuntimeError):
    """A user-facing error: printed without a traceback, exit code 1."""


# ---------------------------------------------------------------------------
# Small helpers (pure functions -- these are what the unit tests exercise)
# ---------------------------------------------------------------------------


def canonicalize_url(url: str) -> str:
    """Normalize a URL so the same page is never stored twice.

    Lower-cases scheme/host, drops the fragment and default ports, sorts
    query parameters, and removes a trailing slash (except for the root).
    """
    try:
        parts = urlsplit(url.strip())
        hostname = parts.hostname
        port = parts.port  # raises ValueError for an out-of-range port
    except ValueError as exc:
        raise CrawlDocsError(f"Not a valid URL: {url!r} ({exc})") from exc
    if parts.scheme not in {"http", "https"} or not hostname:
        raise CrawlDocsError(f"Not an http(s) URL: {url!r}")
    host = f"[{hostname.lower()}]" if ":" in hostname else hostname.lower()  # IPv6
    if port and not ((parts.scheme == "https" and port == 443) or (parts.scheme == "http" and port == 80)):
        host = f"{host}:{port}"
    path = parts.path or "/"
    if len(path) > 1:
        path = path.rstrip("/")
    query = urlencode(sorted(parse_qsl(parts.query, keep_blank_values=True)))
    return urlunsplit((parts.scheme.lower(), host, path, query, ""))


_UNSAFE_SEGMENT = re.compile(r"[^A-Za-z0-9._-]+")


def _safe_segment(segment: str) -> str:
    segment = _UNSAFE_SEGMENT.sub("-", unquote(segment)).strip("-. ")
    return segment or "page"


def url_to_relpath(url: str) -> Path:
    """Map a page URL to a safe, hierarchy-preserving Markdown path.

    >>> url_to_relpath("https://docs.example.com/guide/install")
    PosixPath('guide/install.md')
    >>> url_to_relpath("https://docs.example.com/")
    PosixPath('index.md')
    """
    parts = urlsplit(canonicalize_url(url))
    segments = [_safe_segment(s) for s in parts.path.split("/") if s not in {"", ".", ".."}]
    if not segments:
        segments = ["index"]
    last = segments[-1]
    for suffix in (".html", ".htm", ".mdx", ".md"):
        if last.lower().endswith(suffix):
            last = last[: -len(suffix)] or "index"
            break
    if parts.query:
        digest = hashlib.sha1(parts.query.encode("utf-8")).hexdigest()[:8]
        last = f"{last}-{digest}"
    segments[-1] = f"{last}.md"
    return Path(*segments)


def _get(obj: Any, *names: str) -> Any:
    """Read the first present attribute/key -- SDK models and dicts alike."""
    for name in names:
        if isinstance(obj, dict):
            if obj.get(name) is not None:
                return obj[name]
        elif getattr(obj, name, None) is not None:
            return getattr(obj, name)
    return None


def _yaml_str(value: str) -> str:
    # JSON string syntax is valid YAML double-quoted scalar syntax.
    return json.dumps(value, ensure_ascii=False)


def render_page(url: str, title: str, markdown: str, crawled_at: str) -> str:
    frontmatter = "\n".join(
        [
            "---",
            f"title: {_yaml_str(title)}",
            f"source_url: {_yaml_str(url)}",
            f"crawled_at: {_yaml_str(crawled_at)}",
            "---",
            "",
            "",
        ]
    )
    return frontmatter + markdown.strip() + "\n"


def atomic_write_text(path: Path, text: str) -> None:
    """Write via a temp file + rename so a kill mid-write can't corrupt."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def load_dotenv(path: Path = Path(".env")) -> None:
    """Minimal .env loader (KEY=VALUE lines); real env vars always win."""
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip("'\""))


# ---------------------------------------------------------------------------
# Retry policy
# ---------------------------------------------------------------------------


def _status_code(exc: BaseException) -> Optional[int]:
    for attr in ("status_code", "status", "code"):
        value = getattr(exc, attr, None)
        if isinstance(value, int):
            return value
    return None


def is_retryable(exc: BaseException, *, idempotent: bool) -> bool:
    """Decide whether an API failure is worth retrying.

    Auth/validation errors (4xx other than 429) are never retried. For the
    non-idempotent ``start_crawl`` only a 429 is retried: a 5xx or a dropped
    connection may mean the job was already created server-side, and
    retrying would spend credits on a duplicate crawl. Polling is
    idempotent, so transient failures there are always retried.
    """
    code = _status_code(exc)
    if code is not None:
        if code == 429:
            return True
        return idempotent and code >= 500
    name = type(exc).__name__.lower()
    if "ratelimit" in name or "rate_limit" in name:
        return True
    return idempotent and any(tok in name for tok in ("timeout", "connection", "network"))


def call_with_retries(
    fn: Callable[[], Any],
    *,
    idempotent: bool,
    max_retries: int,
    sleep: Callable[[float], None] = time.sleep,
    description: str,
) -> Any:
    delay = 1.0
    for attempt in range(max_retries + 1):
        try:
            return fn()
        except Exception as exc:  # noqa: BLE001 - re-raised unless retryable
            if attempt >= max_retries or not is_retryable(exc, idempotent=idempotent):
                raise
            wait = delay + random.uniform(0, delay / 2)
            print(f"  {description} failed ({exc}); retrying in {wait:.1f}s", file=sys.stderr)
            sleep(wait)
            delay = min(delay * 2, 30.0)


# ---------------------------------------------------------------------------
# Knowledge-base writer
# ---------------------------------------------------------------------------


@dataclass
class PageRecord:
    url: str
    title: str
    path: str  # POSIX-style, relative to the output dir
    sha256: str  # hash of title + markdown (excludes the crawled_at stamp)
    bytes: int


@dataclass
class KnowledgeBase:
    output_dir: Path
    pages: dict[str, PageRecord] = field(default_factory=dict)  # canonical url -> record
    failures: dict[str, str] = field(default_factory=dict)  # url -> reason
    _claimed_paths: dict[str, str] = field(default_factory=dict)  # relpath -> url

    def _claim_path(self, url: str) -> Path:
        rel = url_to_relpath(url)
        if rel.as_posix() == INDEX_FILE:
            # Reserved for the generated table of contents; the site root
            # (and any literal /index page) lives next to it instead.
            rel = Path("index-page.md")
        candidate = rel
        attempt = 1
        while self._claimed_paths.get(candidate.as_posix()) not in (None, url):
            if attempt == 1:
                digest = hashlib.sha1(url.encode("utf-8")).hexdigest()[:8]
                candidate = rel.with_name(f"{rel.stem}-{digest}.md")
            else:
                candidate = rel.with_name(f"{rel.stem}-{digest}-{attempt}.md")
            attempt += 1
        self._claimed_paths[candidate.as_posix()] = url
        return candidate

    def add_document(self, doc: Any, crawled_at: str) -> bool:
        """Store one crawled document. Returns True if a file was written."""
        metadata = _get(doc, "metadata") or {}
        raw_url = _get(metadata, "source_url", "sourceURL", "url") or _get(doc, "url")
        markdown = _get(doc, "markdown") or ""
        if not raw_url:
            return False
        try:
            url = canonicalize_url(str(raw_url))
        except CrawlDocsError:
            self.failures[str(raw_url)] = "unparseable source URL"
            return False
        status = _get(metadata, "status_code", "statusCode")
        if isinstance(status, int) and status >= 400:
            self.failures[url] = f"HTTP {status}"
            return False
        if not markdown.strip():
            self.failures[url] = "empty markdown"
            return False
        title = str(_get(metadata, "title") or "").strip()
        if not title:
            heading = re.search(r"^#\s+(.+)$", markdown, flags=re.MULTILINE)
            title = heading.group(1).strip() if heading else url
        # Hash the content, not the rendered file: crawled_at changes on
        # every poll and must not make an unchanged page look new.
        digest = hashlib.sha256(f"{title}\n{markdown.strip()}".encode("utf-8")).hexdigest()
        existing = self.pages.get(url)
        if existing is not None and existing.sha256 == digest:
            return False  # already on disk from an earlier poll / run
        content = render_page(url, title, markdown, crawled_at)
        rel = Path(existing.path) if existing else self._claim_path(url)
        target = (self.output_dir / rel).resolve()
        if self.output_dir.resolve() not in target.parents:
            raise CrawlDocsError(f"Refusing to write outside output dir: {rel}")
        atomic_write_text(target, content)
        self.pages[url] = PageRecord(url, title, rel.as_posix(), digest, len(content.encode("utf-8")))
        self.failures.pop(url, None)
        return True

    def write_index_and_manifest(self, source_url: str, job_id: str) -> None:
        records = sorted(self.pages.values(), key=lambda r: r.path)
        lines = [f"# Knowledge base: {source_url}", "", f"{len(records)} page(s) crawled with Firecrawl.", ""]
        for record in records:
            lines.append(f"- [{record.title}]({quote(record.path)}) — {record.url}")
        if self.failures:
            lines += ["", "## Failed pages", ""]
            lines += [f"- {url} ({reason})" for url, reason in sorted(self.failures.items())]
        atomic_write_text(self.output_dir / INDEX_FILE, "\n".join(lines) + "\n")
        manifest = {
            "source_url": source_url,
            "crawl_job_id": job_id,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "page_count": len(records),
            "pages": [vars(r) for r in records],
            "failures": [{"url": u, "reason": r} for u, r in sorted(self.failures.items())],
        }
        atomic_write_text(self.output_dir / MANIFEST_FILE, json.dumps(manifest, indent=2) + "\n")


# ---------------------------------------------------------------------------
# Resumable crawl driver
# ---------------------------------------------------------------------------


def _options_fingerprint(args: argparse.Namespace) -> str:
    payload = json.dumps(
        {
            "url": args.url,
            "limit": args.limit,
            "max_depth": args.max_depth,
            "include_paths": sorted(args.include_paths),
            "exclude_paths": sorted(args.exclude_paths),
            "only_main_content": args.only_main_content,
        },
        sort_keys=True,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _load_state(output_dir: Path) -> Optional[dict[str, Any]]:
    state_path = output_dir / STATE_FILE
    if not state_path.is_file():
        return None
    try:
        return json.loads(state_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None  # a corrupt state file must not brick the example


def _save_state(output_dir: Path, state: dict[str, Any]) -> None:
    atomic_write_text(output_dir / STATE_FILE, json.dumps(state, indent=2) + "\n")


def _seed_from_manifest(kb: KnowledgeBase) -> None:
    """Remember pages from previous runs so unchanged ones aren't rewritten."""
    manifest_path = kb.output_dir / MANIFEST_FILE
    if not manifest_path.is_file():
        return
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return
    for page in manifest.get("pages", []):
        try:
            record = PageRecord(page["url"], page["title"], page["path"], page["sha256"], page["bytes"])
        except (KeyError, TypeError):
            continue
        if (kb.output_dir / record.path).is_file():
            kb.pages[record.url] = record
            kb._claimed_paths[record.path] = record.url


def run_crawl(
    args: argparse.Namespace,
    client: Any,
    *,
    sleep: Callable[[float], None] = time.sleep,
    now: Callable[[], float] = time.monotonic,
) -> int:
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    fingerprint = _options_fingerprint(args)
    state = None if args.force_new else _load_state(output_dir)

    if state and state.get("fingerprint") == fingerprint and state.get("job_id"):
        job_id = str(state["job_id"])
        print(f"Resuming crawl job {job_id} (no new credits will be spent).")
    else:
        if state and not args.force_new:
            raise CrawlDocsError(
                f"{output_dir / STATE_FILE} belongs to a different URL/options. "
                "Use a different --output-dir, or pass --force-new to start a new crawl."
            )
        kwargs: dict[str, Any] = {
            "limit": args.limit,
            "formats": ["markdown"],
            "only_main_content": args.only_main_content,
        }
        if args.max_depth is not None:
            kwargs["max_discovery_depth"] = args.max_depth
        if args.include_paths:
            kwargs["include_paths"] = args.include_paths
        if args.exclude_paths:
            kwargs["exclude_paths"] = args.exclude_paths
        response = call_with_retries(
            lambda: client.start_crawl(args.url, **kwargs),
            idempotent=False,
            max_retries=args.max_retries,
            sleep=sleep,
            description="start_crawl",
        )
        job_id = _get(response, "id", "job_id")
        if not job_id:
            raise CrawlDocsError(f"Firecrawl did not return a crawl job ID: {response!r}")
        job_id = str(job_id)
        # Persist immediately, before polling: from here on, any
        # interruption is resumable. (A kill in the tiny window between
        # the API creating the job and this write would orphan that job.)
        _save_state(
            output_dir,
            {
                "version": 1,
                "url": args.url,
                "job_id": job_id,
                "fingerprint": fingerprint,
                "started_at": datetime.now(timezone.utc).isoformat(),
            },
        )
        print(f"Started crawl job {job_id} for {args.url} (limit {args.limit}).")

    kb = KnowledgeBase(output_dir)
    if not args.force_new:
        # A fresh crawl must not inherit pages from the previous one.
        _seed_from_manifest(kb)
    deadline = now() + args.timeout
    status = "scraping"
    while True:
        try:
            job = call_with_retries(
                lambda: client.get_crawl_status(job_id),
                idempotent=True,
                max_retries=args.max_retries,
                sleep=sleep,
                description="get_crawl_status",
            )
        except Exception as exc:
            if _status_code(exc) == 404:
                raise CrawlDocsError(
                    f"Crawl job {job_id} no longer exists (results expire). "
                    "Re-run with --force-new to start a fresh crawl."
                ) from exc
            raise
        status = str(_get(job, "status") or "unknown")
        if status == "completed" and _get(job, "next", "next_url"):
            # The SDK auto-paginates, but a failed follow-up page can leave
            # a partial result that still looks completed. Never present
            # that as a finished knowledge base; the state file lets the
            # user resume and fetch the rest.
            raise CrawlDocsError(
                f"Crawl job {job_id} completed but its results could not be "
                "fully downloaded (pagination incomplete). Re-run the same "
                "command to resume and fetch the remaining pages."
            )
        crawled_at = datetime.now(timezone.utc).isoformat()
        written = sum(1 for doc in (_get(job, "data") or []) if kb.add_document(doc, crawled_at))
        completed, total = _get(job, "completed"), _get(job, "total")
        progress = f"{completed}/{total}" if completed is not None and total is not None else "?"
        print(f"  status={status} pages={progress} written={written} stored={len(kb.pages)}")
        kb.write_index_and_manifest(args.url, job_id)
        if status in TERMINAL_STATUSES:
            break
        if now() >= deadline:
            print(
                f"Timed out after {args.timeout}s; job {job_id} is still running "
                "server-side. Re-run the same command to resume.",
                file=sys.stderr,
            )
            return 2
        sleep(args.poll_interval)

    if status != "completed":
        raise CrawlDocsError(f"Crawl job {job_id} ended with status {status!r}.")
    _merge_crawl_errors(client, job_id, kb)
    kb.write_index_and_manifest(args.url, job_id)
    print(f"Done: {len(kb.pages)} page(s) in {output_dir}/, {len(kb.failures)} failure(s).")
    print(f"Index: {output_dir / INDEX_FILE}  Manifest: {output_dir / MANIFEST_FILE}")
    return 0


def _merge_crawl_errors(client: Any, job_id: str, kb: KnowledgeBase) -> None:
    """Best-effort: surface per-page errors reported by the API."""
    try:
        result = client.get_crawl_errors(job_id)
    except Exception:  # noqa: BLE001 - errors endpoint must not fail the run
        return
    for error in _get(result, "errors") or []:
        url = _get(error, "url")
        if url:
            kb.failures.setdefault(str(url), str(_get(error, "error") or "crawl error"))


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def parse_args(argv: Optional[Iterable[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("url", help="Documentation site to crawl, e.g. https://docs.example.com")
    parser.add_argument("--output-dir", default="knowledge-base", help="Where to write Markdown (default: %(default)s)")
    parser.add_argument("--limit", type=int, default=100, help="Max pages to crawl (default: %(default)s)")
    parser.add_argument("--max-depth", type=int, default=None, help="Max link-discovery depth")
    parser.add_argument("--include-path", dest="include_paths", action="append", default=[], metavar="REGEX")
    parser.add_argument("--exclude-path", dest="exclude_paths", action="append", default=[], metavar="REGEX")
    parser.add_argument("--only-main-content", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--poll-interval", type=float, default=5.0, help="Seconds between status polls")
    parser.add_argument("--timeout", type=float, default=1800.0, help="Give up polling after N seconds (job keeps running; re-run to resume)")
    parser.add_argument("--max-retries", type=int, default=5, help="Retries for transient API failures")
    parser.add_argument("--force-new", action="store_true", help="Ignore saved state and start a new crawl (spends credits)")
    parser.add_argument("--dry-run", action="store_true", help="Validate arguments and print the plan; no API call, no key needed")
    args = parser.parse_args(list(argv) if argv is not None else None)
    args.url = canonicalize_url(args.url)
    if args.limit < 1:
        parser.error("--limit must be >= 1")
    if args.poll_interval < 0 or args.timeout <= 0 or args.max_retries < 0:
        parser.error("--poll-interval/--max-retries must be >= 0 and --timeout > 0")
    return args


def build_client() -> Any:
    load_dotenv()
    api_key = (os.environ.get("FIRECRAWL_API_KEY") or "").strip()
    if not api_key:
        raise CrawlDocsError(
            "FIRECRAWL_API_KEY is not set. Get a key at https://firecrawl.dev, "
            "then `export FIRECRAWL_API_KEY=fc-...` or put it in a .env file."
        )
    try:
        from firecrawl import Firecrawl
    except ImportError as exc:
        raise CrawlDocsError("The firecrawl-py package is not installed: pip install -r requirements.txt") from exc
    return Firecrawl(api_key=api_key)


def main(argv: Optional[Iterable[str]] = None) -> int:
    try:
        args = parse_args(argv)
    except CrawlDocsError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    if args.dry_run:
        print(f"Would crawl {args.url} (limit {args.limit}) into {args.output_dir}/")
        print("Resume state: " + ("ignored (--force-new)" if args.force_new else f"{args.output_dir}/{STATE_FILE} if present"))
        return 0
    try:
        return run_crawl(args, build_client())
    except KeyboardInterrupt:
        print("\nInterrupted. The crawl keeps running server-side; re-run the same command to resume.", file=sys.stderr)
        return 130
    except CrawlDocsError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
