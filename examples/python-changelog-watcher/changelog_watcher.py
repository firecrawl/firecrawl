#!/usr/bin/env python3
"""Changelog watcher: scrape releases pages with Firecrawl, diff, digest.

Watch one or more public changelog / releases pages. Each run scrapes every
URL to Markdown with the Firecrawl Python SDK, splits the Markdown into
heading sections, compares per-section content hashes against the saved
snapshot, and writes a digest containing only what is new, changed or
removed. The snapshot is replaced atomically, and only after every URL was
scraped successfully -- a failed run leaves the old snapshot untouched, so
the next run still reports the changes you missed.

Exit codes (cron-friendly): 0 = no changes, 10 = changes found,
1 = error (snapshot not updated).

Offline mode: `--markdown-file page.md` runs the whole diff pipeline on a
local Markdown file instead of scraping, which is how the tests exercise
it and how you can try it without spending credits.

    pip install firecrawl-py
    export FIRECRAWL_API_KEY=fc-...
    python3 changelog_watcher.py https://example.com/changelog
    python3 changelog_watcher.py URL1 URL2 --snapshot snap.json --digest digest.md
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import tempfile
from pathlib import Path

EXIT_OK, EXIT_ERROR, EXIT_CHANGED = 0, 1, 10
HEADING_RE = re.compile(r"(?m)^(#{1,3})\s+(.+?)\s*$")
# Volatile bits that change on every scrape without meaning a release
# changed: tracking query params and "last updated" style timestamps.
TRACKING_PARAM_RE = re.compile(r"([?&])(utm_[^=&]+|ref|source)=[^&\s)]+&?")
TIMESTAMP_RE = re.compile(
    r"(?i)\b(last updated|updated at|generated at)[:\s].{0,40}$", re.M)


class WatcherError(Exception):
    pass


def normalize(body: str) -> str:
    """Canonical form for hashing, so cosmetic churn is not a 'change'."""
    text = TRACKING_PARAM_RE.sub(r"\1", body)
    text = TIMESTAMP_RE.sub("", text)
    lines = [re.sub(r"\s+", " ", line).strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line)


def split_sections(markdown: str) -> dict[str, str]:
    """Split Markdown into {heading: body}. Duplicate headings are kept
    apart by suffixing later occurrences, in document order."""
    parts = HEADING_RE.split(markdown)
    sections: dict[str, str] = {}
    seen: dict[str, int] = {}
    for i in range(1, len(parts), 3):
        title = parts[i + 1].strip()
        body = parts[i + 2].strip() if i + 2 < len(parts) else ""
        seen[title] = seen.get(title, 0) + 1
        key = title if seen[title] == 1 else f"{title} ({seen[title]})"
        sections[key] = body
    if not sections and markdown.strip():
        sections["(whole page)"] = markdown.strip()
    return sections


def section_hashes(markdown: str) -> dict[str, str]:
    return {title: hashlib.sha256(normalize(body).encode()).hexdigest()
            for title, body in split_sections(markdown).items()}


def diff(old: dict[str, str], markdown: str) -> dict[str, list[str]]:
    """Classify sections of `markdown` against an old hash snapshot."""
    new = section_hashes(markdown)
    return {
        "added": [t for t in new if t not in old],
        "changed": [t for t in new if t in old and old[t] != new[t]],
        "removed": [t for t in old if t not in new],
    }


def render_digest(results: dict[str, dict]) -> str:
    """results: {source: {"markdown": str, "diff": diff-dict}}"""
    out = ["# Changelog digest", ""]
    any_change = False
    for source, result in results.items():
        d = result["diff"]
        if not (d["added"] or d["changed"] or d["removed"]):
            continue
        any_change = True
        sections = split_sections(result["markdown"])
        out += [f"## Source: {source}", ""]
        for label in ("added", "changed"):
            for title in d[label]:
                out += [f"### [{label}] {title}", "", sections[title], ""]
        for title in d["removed"]:
            out += [f"### [removed] {title}", "",
                    "_This section disappeared from the page._", ""]
    if not any_change:
        out += ["No changes since the last snapshot.", ""]
    return "\n".join(out)


def load_snapshot(path: Path) -> dict[str, dict[str, str]]:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise WatcherError(f"could not read snapshot {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise WatcherError(f"snapshot {path} is not a JSON object")
    return data


def save_snapshot(path: Path, snapshot: dict) -> None:
    """Write via a temp file in the same directory + os.replace, so a
    crash mid-write can never leave a half-written snapshot behind."""
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(snapshot, fh, indent=2, sort_keys=True)
                fh.write("\n")
            os.replace(tmp, path)
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise
    except OSError as exc:
        raise WatcherError(f"could not write snapshot {path}: {exc}") from exc


def scrape_markdown(url: str, client=None) -> str:
    """Scrape one URL to Markdown. `client` is injectable for tests;
    supports both the current SDK (`Firecrawl.scrape`) and the older
    `FirecrawlApp.scrape_url` shape, dict or object responses."""
    if client is None:
        api_key = os.environ.get("FIRECRAWL_API_KEY")
        if not api_key:
            raise WatcherError(
                "FIRECRAWL_API_KEY is not set (or use --markdown-file offline)")
        try:
            from firecrawl import Firecrawl
            client = Firecrawl(api_key=api_key)
        except ImportError:
            try:
                from firecrawl import FirecrawlApp
                client = FirecrawlApp(api_key=api_key)
            except ImportError as exc:
                raise WatcherError(
                    "firecrawl-py is not installed: pip install firecrawl-py"
                ) from exc
    try:
        if hasattr(client, "scrape"):
            result = client.scrape(url, formats=["markdown"])
        else:
            result = client.scrape_url(url, formats=["markdown"])
    except Exception as exc:  # SDK raises its own error types
        raise WatcherError(f"scrape failed for {url}: {exc}") from exc
    markdown = (result.get("markdown") if isinstance(result, dict)
                else getattr(result, "markdown", None))
    if not markdown:
        raise WatcherError(f"no markdown returned for {url}")
    return markdown


def run(sources: dict[str, str], snapshot_path: Path,
        digest_path: Path | None, dry_run: bool = False) -> int:
    """sources: {label: markdown}. Returns an EXIT_* code."""
    old_snapshot = load_snapshot(snapshot_path)
    results, new_snapshot = {}, {}
    for label, markdown in sources.items():
        results[label] = {"markdown": markdown,
                          "diff": diff(old_snapshot.get(label, {}), markdown)}
        new_snapshot[label] = section_hashes(markdown)
    digest = render_digest(results)
    changed = any(r["diff"]["added"] or r["diff"]["changed"]
                  or r["diff"]["removed"] for r in results.values())
    if digest_path is not None:
        try:
            digest_path.parent.mkdir(parents=True, exist_ok=True)
            digest_path.write_text(digest, encoding="utf-8")
        except OSError as exc:
            raise WatcherError(f"could not write digest {digest_path}: {exc}") from exc
    else:
        print(digest)
    if not dry_run:
        save_snapshot(snapshot_path, new_snapshot)
    summary = "; ".join(
        f"{label}: +{len(r['diff']['added'])} ~{len(r['diff']['changed'])}"
        f" -{len(r['diff']['removed'])}" for label, r in results.items())
    print(f"changelog-watcher: {summary}"
          f"{' (dry run, snapshot kept)' if dry_run else ''}", file=sys.stderr)
    return EXIT_CHANGED if changed else EXIT_OK


def main(argv: list[str] | None = None, client=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("urls", nargs="*", help="changelog / releases page URLs")
    ap.add_argument("--markdown-file", action="append", default=[],
                    help="offline: diff a local Markdown file instead of "
                         "scraping (repeatable, no API key or credits)")
    ap.add_argument("--snapshot", default="snapshot.json",
                    help="snapshot JSON path (default: snapshot.json)")
    ap.add_argument("--digest", default="digest.md",
                    help="digest output path, or '-' for stdout")
    ap.add_argument("--dry-run", action="store_true",
                    help="report changes without updating the snapshot")
    args = ap.parse_args(argv)
    if not args.urls and not args.markdown_file:
        ap.error("give at least one URL or --markdown-file")
    try:
        sources: dict[str, str] = {}
        for name in args.markdown_file:
            path = Path(name)
            if not path.is_file():
                raise WatcherError(f"markdown file not found: {path}")
            sources[str(path)] = path.read_text(encoding="utf-8")
        for url in args.urls:
            sources[url] = scrape_markdown(url, client=client)
        return run(sources, Path(args.snapshot),
                   None if args.digest == "-" else Path(args.digest),
                   dry_run=args.dry_run)
    except WatcherError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_ERROR


if __name__ == "__main__":
    sys.exit(main())
