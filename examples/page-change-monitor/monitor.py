#!/usr/bin/env python3
"""Monitor a web page for changes with Firecrawl and print unified diffs.

The script scrapes a public page to Markdown, compares it with the previous
snapshot, and prints a unified diff of the changed lines. Snapshots are kept
on disk so a later run (or a scheduled job) can compare against the last one.

Examples:
    python monitor.py --url https://example.com --once
    python monitor.py --url https://example.com --interval 3600
"""

from __future__ import annotations

import argparse
import difflib
import hashlib
import json
import logging
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
from firecrawl import Firecrawl

logger = logging.getLogger("page-change-monitor")


# --------------------------------------------------------------------------- #
# helpers
# --------------------------------------------------------------------------- #
def utc_stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def load_state(state_dir: Path) -> dict:
    state_path = state_dir / "state.json"
    if not state_path.exists():
        return {}
    try:
        return json.loads(state_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        logger.warning("Could not read %s (%s); starting fresh", state_path, exc)
        return {}


def save_state(state_dir: Path, state: dict) -> None:
    state_path = state_dir / "state.json"
    state_path.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")


def normalize(text: str, ignore_whitespace: bool) -> str:
    if not ignore_whitespace:
        return text
    return "\n".join(line.rstrip() for line in text.splitlines())


# --------------------------------------------------------------------------- #
# Firecrawl
# --------------------------------------------------------------------------- #
def scrape_markdown(
    client: Firecrawl,
    url: str,
    *,
    max_retries: int,
    retry_delay: float,
) -> str:
    """Scrape ``url`` to Markdown, retrying transient failures with backoff."""
    attempt = 0
    while True:
        try:
            doc = client.scrape(url, formats=["markdown"])
            markdown = getattr(doc, "markdown", None)
            if markdown is None and isinstance(doc, dict):
                markdown = doc.get("markdown")
            if not markdown:
                raise RuntimeError("Firecrawl returned an empty Markdown document")
            return markdown
        except Exception as exc:  # noqa: BLE001 - SDK raises several error types
            attempt += 1
            if attempt > max_retries:
                raise
            delay = retry_delay * (2 ** (attempt - 1))
            status = getattr(exc, "status_code", None)
            if status == 429:
                logger.warning("Rate limited (HTTP 429); retrying in %.1fs", delay)
            else:
                logger.warning("Scrape failed (%s); retrying in %.1fs", exc, delay)
            time.sleep(delay)


# --------------------------------------------------------------------------- #
# diff
# --------------------------------------------------------------------------- #
def build_diff(previous: str, current: str, url: str) -> str:
    diff = difflib.unified_diff(
        previous.splitlines(),
        current.splitlines(),
        fromfile=f"{url} (previous)",
        tofile=f"{url} (current)",
        lineterm="",
    )
    return "\n".join(diff)


# --------------------------------------------------------------------------- #
# one check
# --------------------------------------------------------------------------- #
def check_once(
    client: Firecrawl,
    url: str,
    state_dir: Path,
    *,
    max_retries: int,
    retry_delay: float,
    ignore_whitespace: bool,
) -> bool:
    """Scrape the page and print a diff if it changed.

    Returns True when the page changed, False when it is unchanged.
    """
    markdown = scrape_markdown(client, url, max_retries=max_retries, retry_delay=retry_delay)
    comparison = normalize(markdown, ignore_whitespace)
    digest = sha256(comparison)

    state = load_state(state_dir)
    previous_digest = state.get("digest")
    latest_path = state_dir / "latest.md"

    if previous_digest == digest:
        logger.info("No changes for %s (checked %s)", url, state.get("checked_at"))
        state["checked_at"] = utc_stamp()
        save_state(state_dir, state)
        return False

    if previous_digest and latest_path.exists():
        previous = latest_path.read_text(encoding="utf-8")
        diff = build_diff(normalize(previous, ignore_whitespace), comparison, url)
        if diff:
            print(diff)
        else:
            logger.info("Normalized content is unchanged for %s", url)
    else:
        logger.info("First snapshot for %s - no diff to show", url)

    history_dir = state_dir / "history"
    history_dir.mkdir(parents=True, exist_ok=True)
    stamp = utc_stamp()
    (history_dir / f"{stamp}.md").write_text(markdown, encoding="utf-8")
    latest_path.write_text(markdown, encoding="utf-8")
    state.update(
        url=url,
        digest=digest,
        checked_at=stamp,
        snapshot=stamp,
        length=len(markdown),
    )
    save_state(state_dir, state)
    return True


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #
def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Monitor a web page for changes and print a unified diff. Requires FIRECRAWL_API_KEY.",
    )
    parser.add_argument("--url", required=True, help="Public page URL to monitor")
    parser.add_argument(
        "--once",
        action="store_true",
        help="Run a single check and exit (equivalent to --interval 0)",
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=0,
        help="Seconds between checks (0 = run once; intended for cron or a scheduler)",
    )
    parser.add_argument(
        "--state-dir",
        type=Path,
        default=Path(".monitor"),
        help="Directory for snapshots, history and state (default: .monitor)",
    )
    parser.add_argument("--max-retries", type=int, default=3, help="Retries per scrape (default: 3)")
    parser.add_argument(
        "--retry-delay",
        type=float,
        default=2.0,
        help="Base delay in seconds for exponential backoff (default: 2.0)",
    )
    parser.add_argument(
        "--ignore-whitespace",
        action="store_true",
        help="Ignore trailing whitespace when comparing snapshots",
    )
    return parser.parse_args()


def main() -> int:
    load_dotenv()
    args = parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    api_key = os.getenv("FIRECRAWL_API_KEY")
    if not api_key:
        logger.error("FIRECRAWL_API_KEY is not set. Copy .env.example to .env and add your key.")
        return 2

    client = Firecrawl(api_key=api_key)
    args.state_dir.mkdir(parents=True, exist_ok=True)
    if args.once:
        args.interval = 0

    try:
        while True:
            try:
                check_once(
                    client,
                    args.url,
                    args.state_dir,
                    max_retries=args.max_retries,
                    retry_delay=args.retry_delay,
                    ignore_whitespace=args.ignore_whitespace,
                )
            except Exception as exc:  # noqa: BLE001
                logger.error("Check failed for %s: %s", args.url, exc)
                if args.interval <= 0:
                    return 1
            if args.interval <= 0:
                return 0
            time.sleep(args.interval)
    except KeyboardInterrupt:
        logger.info("Stopped")
        return 0


if __name__ == "__main__":
    sys.exit(main())
