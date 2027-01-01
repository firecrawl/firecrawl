"""Watch a releases page for changelog changes and emit a Markdown digest.

The script scrapes a releases or changelog page to Markdown with the Firecrawl
Python SDK, splits the document into version sections, compares each section's
hash against a saved snapshot, and writes `digest.md` containing only the
sections that changed, appeared, or disappeared since the previous run.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

DEFAULT_SNAPSHOT_PATH = Path("snapshot.json")
DEFAULT_DIGEST_PATH = Path("digest.md")
SNAPSHOT_FORMAT_VERSION = 1

HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
VERSION_RE = re.compile(r"\b(?:v)?(\d+(?:\.\d+)+(?:[-+][0-9A-Za-z.-]+)?)\b")


class ChangelogWatcherError(RuntimeError):
    """Raised for scrape, snapshot, or parsing failures."""


@dataclass
class Section:
    version: str
    title: str
    body: str
    hash: str


@dataclass
class SnapshotEntry:
    version: str
    title: str
    hash: str


@dataclass
class ChangeSet:
    url: str
    new: List[Section] = field(default_factory=list)
    changed: List[Section] = field(default_factory=list)
    unchanged: List[Section] = field(default_factory=list)
    removed: List[SnapshotEntry] = field(default_factory=list)

    @property
    def has_changes(self) -> bool:
        return bool(self.new or self.changed or self.removed)


def _normalize_markdown(text: str) -> str:
    lines = [line.rstrip() for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    return "\n".join(lines).strip()


def _normalize_version(version: str) -> str:
    return version.strip().lower().lstrip("v")


def _section_hash(title: str, body: str) -> str:
    payload = f"{_normalize_markdown(title)}\n\n{_normalize_markdown(body)}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def split_sections(markdown: str) -> List[Section]:
    """Split Markdown into version sections keyed by the version in each heading."""
    if not markdown or not markdown.strip():
        raise ChangelogWatcherError("Scraped page returned no Markdown content")

    sections: List[Section] = []
    title: Optional[str] = None
    version: Optional[str] = None
    body_lines: List[str] = []
    seen_versions: Dict[str, int] = {}

    def flush() -> None:
        nonlocal title, version, body_lines
        if title is None or version is None:
            return
        body = "\n".join(body_lines).strip("\n")
        unique_version = version
        count = seen_versions.get(version, 0) + 1
        seen_versions[version] = count
        if count > 1:
            unique_version = f"{version}-{count}"
        sections.append(
            Section(
                version=unique_version,
                title=title,
                body=body,
                hash=_section_hash(title, body),
            )
        )
        title = None
        version = None
        body_lines = []

    for line in markdown.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        heading = HEADING_RE.match(line)
        if heading:
            heading_text = heading.group(2).strip()
            version_match = VERSION_RE.search(heading_text)
            if version_match:
                flush()
                title = heading_text
                version = _normalize_version(version_match.group(1))
                continue
        if title is not None:
            body_lines.append(line)

    flush()

    if not sections:
        raise ChangelogWatcherError(
            "No version sections found in the scraped page (expected headings such as '## v1.2.3')"
        )
    return sections


def load_snapshot(path: Path) -> Dict[str, SnapshotEntry]:
    """Load the previous snapshot, returning an empty map when none exists yet."""
    if not path.exists():
        return {}

    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ChangelogWatcherError(f"Could not read snapshot {path}: {exc}") from exc

    sections = data.get("sections") if isinstance(data, dict) else None
    if not isinstance(sections, dict):
        raise ChangelogWatcherError(f"Snapshot {path} is malformed: missing 'sections' object")

    entries: Dict[str, SnapshotEntry] = {}
    for version, entry in sections.items():
        if not isinstance(entry, dict) or not isinstance(entry.get("hash"), str):
            raise ChangelogWatcherError(
                f"Snapshot {path} is malformed: section '{version}' has no hash"
            )
        entries[version] = SnapshotEntry(
            version=version,
            title=str(entry.get("title") or version),
            hash=entry["hash"],
        )
    return entries


def save_snapshot(path: Path, url: str, sections: List[Section]) -> None:
    payload = {
        "snapshot_version": SNAPSHOT_FORMAT_VERSION,
        "url": url,
        "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "sections": {
            section.version: {"title": section.title, "hash": section.hash}
            for section in sections
        },
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_name(f"{path.name}.tmp")
    try:
        tmp_path.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        os.replace(tmp_path, path)
    except OSError as exc:
        raise ChangelogWatcherError(f"Could not write snapshot {path}: {exc}") from exc


def diff_sections(
    url: str,
    sections: List[Section],
    snapshot: Dict[str, SnapshotEntry],
) -> ChangeSet:
    changes = ChangeSet(url=url)
    current_versions = set()

    for section in sections:
        current_versions.add(section.version)
        previous = snapshot.get(section.version)
        if previous is None:
            changes.new.append(section)
        elif previous.hash != section.hash:
            changes.changed.append(section)
        else:
            changes.unchanged.append(section)

    for version, entry in snapshot.items():
        if version not in current_versions:
            changes.removed.append(entry)

    changes.removed.sort(key=lambda entry: entry.version)
    return changes


def render_digest(changes: ChangeSet, generated_at: Optional[str] = None) -> str:
    timestamp = generated_at or datetime.now(timezone.utc).isoformat(timespec="seconds")
    lines = [
        "# Changelog digest",
        "",
        f"- Source: {changes.url}",
        f"- Generated: {timestamp}",
        f"- Summary: {len(changes.new)} new, {len(changes.changed)} changed, {len(changes.removed)} removed",
        "",
    ]

    if not changes.has_changes:
        lines.extend(["No changes since the previous snapshot.", ""])
        return "\n".join(lines).rstrip() + "\n"

    for section in changes.new:
        lines.extend(
            [
                f"## {section.title}",
                "",
                "*New release*",
                "",
                section.body or "_No content in this section._",
                "",
            ]
        )

    for section in changes.changed:
        lines.extend(
            [
                f"## {section.title}",
                "",
                "*Updated release*",
                "",
                section.body or "_No content in this section._",
                "",
            ]
        )

    if changes.removed:
        lines.extend(["## Removed releases", ""])
        lines.extend(f"- {entry.title}" for entry in changes.removed)
        lines.append("")

    return "\n".join(lines).rstrip() + "\n"


def scrape_markdown(
    url: str,
    api_key: Optional[str] = None,
    client: Any = None,
) -> str:
    """Scrape `url` to Markdown, using `client` when supplied (for offline use)."""
    if client is None:
        key = api_key or os.environ.get("FIRECRAWL_API_KEY")
        if not key:
            raise ChangelogWatcherError(
                "Missing Firecrawl API key. Set FIRECRAWL_API_KEY or pass --api-key."
            )
        try:
            from firecrawl import Firecrawl
        except ImportError as exc:
            raise ChangelogWatcherError(
                "firecrawl-py is not installed. Run: pip install -r requirements.txt"
            ) from exc
        client = Firecrawl(api_key=key)

    try:
        document = client.scrape(url, formats=["markdown"])
    except Exception as exc:
        raise ChangelogWatcherError(f"Failed to scrape {url}: {exc}") from exc

    markdown = getattr(document, "markdown", None)
    if not isinstance(markdown, str) or not markdown.strip():
        raise ChangelogWatcherError(f"Scrape of {url} returned no Markdown content")
    return markdown


def run_watcher(
    url: str,
    snapshot_path: Path,
    digest_path: Path,
    api_key: Optional[str] = None,
    client: Any = None,
    generated_at: Optional[str] = None,
) -> ChangeSet:
    markdown = scrape_markdown(url, api_key=api_key, client=client)
    sections = split_sections(markdown)
    snapshot = load_snapshot(snapshot_path)
    changes = diff_sections(url, sections, snapshot)
    digest = render_digest(changes, generated_at=generated_at)

    try:
        digest_path.parent.mkdir(parents=True, exist_ok=True)
        digest_path.write_text(digest, encoding="utf-8")
    except OSError as exc:
        raise ChangelogWatcherError(f"Could not write digest {digest_path}: {exc}") from exc

    save_snapshot(snapshot_path, url, sections)
    return changes


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Scrape a releases page, diff it against a snapshot of section hashes, "
            "and write digest.md with changed sections only."
        )
    )
    parser.add_argument("url", help="Releases or changelog page URL to scrape")
    parser.add_argument(
        "--snapshot",
        type=Path,
        default=DEFAULT_SNAPSHOT_PATH,
        help="Path to the snapshot file (default: snapshot.json)",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_DIGEST_PATH,
        help="Path to the Markdown digest to write (default: digest.md)",
    )
    parser.add_argument(
        "--api-key",
        default=None,
        help="Firecrawl API key (defaults to FIRECRAWL_API_KEY)",
    )
    return parser


def main(argv: Optional[Iterable[str]] = None) -> int:
    args = build_parser().parse_args(list(argv) if argv is not None else None)
    try:
        changes = run_watcher(
            args.url,
            args.snapshot,
            args.output,
            api_key=args.api_key,
        )
    except ChangelogWatcherError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    print(
        f"Wrote {args.output}: "
        f"{len(changes.new)} new, {len(changes.changed)} changed, {len(changes.removed)} removed"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
