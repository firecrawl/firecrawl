#!/usr/bin/env python3
"""Turn help-center FAQ pages into a validated Q&A JSONL dataset with Firecrawl.

The script maps a help-center URL, batch-scrapes the discovered pages with a
structured extraction schema, validates every question/answer pair, drops
duplicate questions and writes ``qa_dataset.jsonl`` plus a JSON validation
report.

Usage:
    export FIRECRAWL_API_KEY=fc-...
    python faq_qa_dataset.py --url https://help.example.com --limit 10

Pass ``--mock`` to run the same pipeline against the bundled sample pages with
no API key and no credits.

Run ``python faq_qa_dataset.py --help`` for the flags, and see README.md for
the validation rules, example output and the robots/terms note.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Mapping, Optional, Sequence, Tuple
from urllib.parse import urlsplit

FAQ_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "properties": {
        "pairs": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "question": {"type": "string"},
                    "answer": {"type": "string"},
                },
                "required": ["question", "answer"],
            },
        }
    },
    "required": ["pairs"],
}

DEFAULT_LIMIT = 10
DEFAULT_MIN_QUESTION_CHARS = 8
DEFAULT_MIN_ANSWER_CHARS = 20
DEFAULT_OUTPUT = "qa_dataset.jsonl"
DEFAULT_REPORT = "validation_report.json"
DEFAULT_MOCK_FILE = Path(__file__).with_name("sample_pages.json")
ASSET_EXTENSIONS = {
    ".7z",
    ".avi",
    ".avif",
    ".bmp",
    ".css",
    ".csv",
    ".doc",
    ".docx",
    ".eot",
    ".gif",
    ".gz",
    ".ico",
    ".jpeg",
    ".jpg",
    ".js",
    ".json",
    ".mjs",
    ".mov",
    ".mp3",
    ".mp4",
    ".pdf",
    ".png",
    ".ppt",
    ".pptx",
    ".rar",
    ".rss",
    ".svg",
    ".tar",
    ".tif",
    ".tiff",
    ".ttf",
    ".txt",
    ".wav",
    ".webm",
    ".webp",
    ".woff",
    ".woff2",
    ".xls",
    ".xlsx",
    ".xml",
    ".zip",
}


class PipelineError(Exception):
    """The example cannot map, scrape or write its output."""


@dataclass(frozen=True)
class QAPair:
    """One validated question and answer, tied to the page it came from."""

    question: str
    answer: str
    source_url: str


class _MockResult:
    def __init__(self, **attributes: Any) -> None:
        self.__dict__.update(attributes)


class MockClient:
    """Stand in for the Firecrawl SDK using the bundled sample pages.

    Map, batch scrape and the document shape match the SDK closely enough that
    the whole pipeline runs unchanged without an API key or credits.
    """

    def __init__(self, sample_path: Path = DEFAULT_MOCK_FILE) -> None:
        try:
            payload = json.loads(sample_path.read_text(encoding="utf-8"))
        except FileNotFoundError as exc:
            raise PipelineError(f"mock fixture not found: {sample_path}") from exc
        except json.JSONDecodeError as exc:
            raise PipelineError(f"{sample_path} is not valid JSON: {exc}") from exc
        if not isinstance(payload, Mapping):
            raise PipelineError(f"{sample_path} must hold a JSON object")

        self.base_url = str(payload.get("url") or "")
        self.links = [str(link) for link in payload.get("links") or []]
        pages = payload.get("pages") or {}
        if not isinstance(pages, Mapping):
            raise PipelineError(f"{sample_path} pages must be an object")
        self.pages = {str(url): data for url, data in pages.items()}

    def map(self, url: str, **kwargs: Any) -> Any:
        limit = kwargs.get("limit")
        links = self.links[:limit] if isinstance(limit, int) and limit > 0 else self.links
        return _MockResult(links=[_MockResult(url=link) for link in links])

    def batch_scrape(self, urls: Sequence[str], **kwargs: Any) -> Any:
        data = [
            _MockResult(url=url, json=self.pages[url])
            for url in urls
            if url in self.pages
        ]
        return _MockResult(status="completed", data=data, completed=len(data), total=len(urls))


def clean_text(value: Any) -> Optional[str]:
    """Collapse whitespace in a string value; return None for anything else."""
    if not isinstance(value, str):
        return None
    return re.sub(r"\s+", " ", value).strip()


def normalize_question(question: str) -> str:
    """The key two questions must share to count as the same question."""
    text = re.sub(r"\s+", " ", question).strip().casefold()
    return text.rstrip(" ?.!:;")


def question_hash(question: str) -> str:
    """SHA-256 of the normalized question."""
    return hashlib.sha256(normalize_question(question).encode("utf-8")).hexdigest()


def is_page_url(url: str) -> bool:
    """Whether a mapped URL is an http(s) page rather than a downloadable asset."""
    try:
        parts = urlsplit(url.strip())
    except ValueError:
        return False
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return False
    name = parts.path.rsplit("/", 1)[-1].lower()
    if "." in name:
        suffix = "." + name.rsplit(".", 1)[1]
        if suffix in ASSET_EXTENSIONS:
            return False
    return True


def _link_url(item: Any) -> Optional[str]:
    if isinstance(item, str):
        return item
    if isinstance(item, Mapping):
        value = item.get("url")
    else:
        value = getattr(item, "url", None)
    return value if isinstance(value, str) else None


def _document_field(document: Any, name: str) -> Any:
    if isinstance(document, Mapping):
        return document.get(name)
    return getattr(document, name, None)


def discover_urls(client: Any, base_url: str, limit: int) -> List[str]:
    """Map the help center and return at most ``limit`` unique page URLs."""
    if limit <= 0:
        raise PipelineError("the page limit must be positive")
    if client is None:
        raise PipelineError("no Firecrawl client was provided")
    result = client.map(base_url, limit=limit, sitemap="include")
    links = result.get("links") if isinstance(result, Mapping) else getattr(result, "links", None)
    if links is None:
        raise PipelineError("Map returned no links")

    urls: List[str] = []
    seen = set()
    for item in links:
        raw = _link_url(item)
        if raw is None:
            continue
        url = raw.strip()
        if not is_page_url(url):
            continue
        key = url.rstrip("/")
        if key in seen:
            continue
        seen.add(key)
        urls.append(url)
        if len(urls) >= limit:
            break
    return urls


def scrape_faq_pages(client: Any, urls: Sequence[str]) -> List[Tuple[str, Any]]:
    """Batch-scrape the URLs with the Q&A extraction schema."""
    if not urls:
        return []
    result = client.batch_scrape(
        list(urls),
        formats=[{"type": "json", "schema": FAQ_SCHEMA}],
        only_main_content=True,
    )
    status = result.get("status") if isinstance(result, Mapping) else getattr(result, "status", "completed")
    if status in ("failed", "cancelled"):
        raise PipelineError(f"batch scrape {status}")
    documents = result.get("data") if isinstance(result, Mapping) else getattr(result, "data", None)
    if documents is None and isinstance(result, list):
        documents = result
    if not isinstance(documents, list):
        raise PipelineError("batch scrape returned no documents")

    pages: List[Tuple[str, Any]] = []
    for document in documents:
        url = clean_text(_document_field(document, "url")) or ""
        pages.append((url, _document_field(document, "json")))
    return pages


def extract_pairs(payload: Any) -> Optional[List[Any]]:
    """Read the question/answer list from one page's structured extraction."""
    if isinstance(payload, list):
        return payload
    if isinstance(payload, Mapping):
        pairs = payload.get("pairs")
        if isinstance(pairs, list):
            return pairs
    return None


def validate_pair(
    raw: Any,
    source_url: str,
    min_question_chars: int = DEFAULT_MIN_QUESTION_CHARS,
    min_answer_chars: int = DEFAULT_MIN_ANSWER_CHARS,
) -> Tuple[Optional[QAPair], Optional[str]]:
    """Validate one extracted pair and attach its source page URL."""
    if not isinstance(raw, Mapping):
        return None, "not_an_object"
    question = clean_text(raw.get("question"))
    answer = clean_text(raw.get("answer"))
    url = clean_text(source_url) or ""
    if not question:
        return None, "empty_question"
    if not answer:
        return None, "empty_answer"
    if len(question) < min_question_chars:
        return None, "question_too_short"
    if len(answer) < min_answer_chars:
        return None, "answer_too_short"
    if not url.startswith(("http://", "https://")):
        return None, "missing_source_url"
    return QAPair(question=question, answer=answer, source_url=url), None


def build_dataset(
    pages: Sequence[Tuple[str, Any]],
    min_question_chars: int = DEFAULT_MIN_QUESTION_CHARS,
    min_answer_chars: int = DEFAULT_MIN_ANSWER_CHARS,
) -> Tuple[List[Dict[str, str]], Dict[str, Any]]:
    """Validate, deduplicate and collect the Q&A rows plus their report."""
    rows: List[Dict[str, str]] = []
    reasons: Dict[str, int] = {}
    seen = set()
    report: Dict[str, Any] = {
        "pages_scraped": 0,
        "pages_without_pairs": 0,
        "pairs_extracted": 0,
        "kept": 0,
        "rejected": 0,
        "duplicates": 0,
        "rejection_reasons": reasons,
    }

    for source_url, payload in pages:
        report["pages_scraped"] += 1
        items = extract_pairs(payload)
        if items is None:
            report["pages_without_pairs"] += 1
            continue
        for raw in items:
            report["pairs_extracted"] += 1
            pair, reason = validate_pair(
                raw,
                source_url,
                min_question_chars=min_question_chars,
                min_answer_chars=min_answer_chars,
            )
            if pair is None:
                report["rejected"] += 1
                reasons[reason] = reasons.get(reason, 0) + 1
                continue
            key = question_hash(pair.question)
            if key in seen:
                report["duplicates"] += 1
                continue
            seen.add(key)
            rows.append(
                {
                    "question": pair.question,
                    "answer": pair.answer,
                    "source_url": pair.source_url,
                }
            )
            report["kept"] += 1

    report["rejection_reasons"] = dict(sorted(reasons.items()))
    return rows, report


def write_outputs(
    rows: Sequence[Mapping[str, Any]],
    report: Mapping[str, Any],
    output_path: Path,
    report_path: Path,
) -> None:
    """Write the JSONL dataset and the validation report."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def print_summary(
    report: Mapping[str, Any],
    output_path: Path,
    report_path: Path,
    out: Callable[[str], None] = print,
) -> None:
    out(
        f"pages: {report.get('pages_mapped', 0)} mapped, "
        f"{report['pages_scraped']} scraped, "
        f"{report['pages_without_pairs']} without Q&A pairs"
    )
    out(
        f"pairs: {report['pairs_extracted']} extracted, "
        f"{report['kept']} kept, {report['rejected']} rejected, "
        f"{report['duplicates']} duplicates"
    )
    reasons = report.get("rejection_reasons") or {}
    if reasons:
        out("rejections: " + ", ".join(f"{name}={count}" for name, count in reasons.items()))
    out(f"wrote {report['kept']} rows to {output_path}")
    out(f"wrote report to {report_path}")


def build_client() -> Any:
    """Create the Firecrawl client, with a clear message when the SDK is missing."""
    api_key = os.environ.get("FIRECRAWL_API_KEY")
    if not api_key or not api_key.strip():
        raise PipelineError("set FIRECRAWL_API_KEY, or pass --mock to use the bundled sample pages")
    try:
        from firecrawl import Firecrawl
    except ImportError as exc:  # pragma: no cover - depends on the environment
        raise PipelineError(
            "the Firecrawl Python SDK is not installed: pip install firecrawl-py"
        ) from exc
    return Firecrawl(api_key=api_key)


def run_pipeline(
    client: Any,
    base_url: str,
    limit: int,
    output_path: Path,
    report_path: Path,
    min_question_chars: int = DEFAULT_MIN_QUESTION_CHARS,
    min_answer_chars: int = DEFAULT_MIN_ANSWER_CHARS,
    out: Callable[[str], None] = print,
) -> int:
    """Map, scrape, validate and write the dataset."""
    urls = discover_urls(client, base_url, limit=limit)
    pages = scrape_faq_pages(client, urls)
    rows, report = build_dataset(
        pages,
        min_question_chars=min_question_chars,
        min_answer_chars=min_answer_chars,
    )
    report["pages_mapped"] = len(urls)
    write_outputs(rows, report, output_path, report_path)
    print_summary(report, output_path, report_path, out=out)
    return 0


def parse_args(argv: Optional[Sequence[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Turn help-center FAQ pages into a validated Q&A JSONL dataset."
    )
    parser.add_argument("--url", help="help-center URL to map (required unless --mock)")
    parser.add_argument("--limit", type=int, default=DEFAULT_LIMIT, help="maximum pages to map and scrape")
    parser.add_argument("--output", default=DEFAULT_OUTPUT, help="Q&A JSONL file to write")
    parser.add_argument("--report", default=DEFAULT_REPORT, help="validation report JSON file to write")
    parser.add_argument(
        "--min-question-chars",
        type=int,
        default=DEFAULT_MIN_QUESTION_CHARS,
        help="shortest question to keep",
    )
    parser.add_argument(
        "--min-answer-chars",
        type=int,
        default=DEFAULT_MIN_ANSWER_CHARS,
        help="shortest answer to keep",
    )
    parser.add_argument(
        "--mock",
        action="store_true",
        help="use the bundled sample pages; no API key or credits needed",
    )
    return parser.parse_args(argv)


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = parse_args(argv)
    try:
        if args.limit <= 0:
            raise PipelineError("--limit must be positive")
        if args.min_question_chars < 0 or args.min_answer_chars < 0:
            raise PipelineError("minimum lengths cannot be negative")
        if args.mock:
            client = MockClient()
            base_url = args.url or client.base_url
        else:
            if not args.url:
                raise PipelineError("--url is required unless --mock is set")
            base_url = args.url
            client = build_client()
        return run_pipeline(
            client,
            base_url,
            args.limit,
            Path(args.output),
            Path(args.report),
            min_question_chars=args.min_question_chars,
            min_answer_chars=args.min_answer_chars,
        )
    except PipelineError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
