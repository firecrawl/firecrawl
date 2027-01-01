#!/usr/bin/env python3
"""Extract web tables into tidy CSV files using Firecrawl.

Scrapes one or more URLs to Markdown with Firecrawl, parses every
GitHub-flavored Markdown table on each page, normalizes it, infers a
type per column, and writes one tidy CSV per table plus a
``manifest.json`` describing every table found.

Only the Python standard library and ``firecrawl-py`` are used. The
Firecrawl import is lazy, so the parsing / typing / writing helpers in
this module can be unit-tested offline with no API key and without the
package installed.

Usage:
    export FIRECRAWL_API_KEY="fc-..."
    python table_extractor.py https://example.com/pricing
    python table_extractor.py --urls-file urls.txt --out-dir out
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import sys
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Optional, Sequence
from urllib.parse import urlparse

# ---------------------------------------------------------------------------
# Data model
# ---------------------------------------------------------------------------


@dataclass
class Table:
    """A normalized table: unique headers plus rows of raw string cells."""

    headers: list[str]
    rows: list[list[str]] = field(default_factory=list)

    @property
    def column_count(self) -> int:
        return len(self.headers)

    @property
    def row_count(self) -> int:
        return len(self.rows)


# ---------------------------------------------------------------------------
# Markdown table parsing
# ---------------------------------------------------------------------------

# A GFM delimiter row cell looks like ---, :---, ---: or :---:
_DELIMITER_CELL = re.compile(r"^:?-{1,}:?$")


def _split_row(line: str) -> list[str]:
    """Split one Markdown table row into trimmed cells.

    Handles optional leading/trailing pipes and escaped pipes (``\\|``)
    inside cells, which are unescaped in the returned values.
    """
    text = line.strip()
    if text.startswith("|"):
        text = text[1:]
    if text.endswith("|") and not text.endswith("\\|"):
        text = text[:-1]
    cells: list[str] = []
    current: list[str] = []
    i = 0
    while i < len(text):
        ch = text[i]
        if ch == "\\" and i + 1 < len(text) and text[i + 1] == "|":
            current.append("|")
            i += 2
            continue
        if ch == "|":
            cells.append("".join(current).strip())
            current = []
            i += 1
            continue
        current.append(ch)
        i += 1
    cells.append("".join(current).strip())
    return cells


def _is_delimiter_row(line: str) -> bool:
    if "|" not in line and "-" not in line:
        return False
    cells = _split_row(line)
    return bool(cells) and all(_DELIMITER_CELL.match(c) for c in cells)


def parse_markdown_tables(markdown: str) -> list[Table]:
    """Parse every GFM table in *markdown* into normalized Tables.

    A table is a header row, a delimiter row (``|---|---|``), then zero
    or more body rows. Parsing stops at the first line that is not part
    of the table. Tables inside fenced code blocks are ignored.
    """
    lines = markdown.splitlines()
    tables: list[Table] = []
    i = 0
    # Track the opening fence character/length: a ``` line inside a
    # ~~~ block (or vice versa) is content, not a closing fence, and a
    # longer opening fence needs an at-least-as-long closing fence.
    fence_char: Optional[str] = None
    fence_len = 0
    while i < len(lines):
        line = lines[i]
        fence = re.match(r"^\s*(`{3,}|~{3,})(.*)$", line)
        if fence:
            marker, rest = fence.group(1), fence.group(2)
            if fence_char is None:
                fence_char, fence_len = marker[0], len(marker)
                i += 1
                continue
            if (
                marker[0] == fence_char
                and len(marker) >= fence_len
                and not rest.strip()
            ):
                fence_char, fence_len = None, 0
                i += 1
                continue
        if (
            fence_char is None
            and "|" in line
            and i + 1 < len(lines)
            and _is_delimiter_row(lines[i + 1])
        ):
            header = _split_row(line)
            delimiter = _split_row(lines[i + 1])
            rows: list[list[str]] = []
            j = i + 2
            while j < len(lines) and "|" in lines[j] and lines[j].strip():
                rows.append(_split_row(lines[j]))
                j += 1
            # GFM requires the delimiter row to have the same number of
            # cells as the header; be lenient and widen to the widest
            # row seen so extra cells are preserved, never truncated.
            width = max(
                [len(header), len(delimiter)] + [len(r) for r in rows]
            )
            tables.append(
                normalize_table(
                    _pad(header, width), [_pad(r, width) for r in rows]
                )
            )
            i = j
            continue
        i += 1
    return tables


def _pad(cells: list[str], width: int) -> list[str]:
    """Pad *cells* with empty strings to *width* (never truncates)."""
    if len(cells) >= width:
        return list(cells)
    return cells + [""] * (width - len(cells))


# ---------------------------------------------------------------------------
# Normalization
# ---------------------------------------------------------------------------


def normalize_headers(headers: Sequence[str]) -> list[str]:
    """Make headers unique and non-empty.

    Repeated names get ``_2``, ``_3`` ... suffixes (``price``,
    ``price_2``); empty names become ``column_<n>`` using their
    1-based position.
    """
    seen: dict[str, int] = {}
    result: list[str] = []
    for index, raw in enumerate(headers, start=1):
        name = raw.strip() or f"column_{index}"
        count = seen.get(name, 0) + 1
        seen[name] = count
        if count > 1:
            candidate = f"{name}_{count}"
            # Avoid colliding with a literal header of the same name.
            while candidate in seen:
                count += 1
                seen[name] = count
                candidate = f"{name}_{count}"
            seen[candidate] = 1
            name = candidate
        result.append(name)
    return result


def normalize_table(headers: Sequence[str], rows: Iterable[Sequence[str]]) -> Table:
    """Normalize raw header/row cells into a tidy Table.

    - trims whitespace in every cell
    - pads ragged rows; rows wider than the header widen the table
      (extra cells are preserved under generated ``column_<n>``
      headers, never truncated)
    - drops fully-empty rows
    - drops fully-empty columns (header and every cell empty); a
      degenerate all-empty table keeps its original shape instead
    - de-duplicates / renames headers via :func:`normalize_headers`
    """
    materialized = [list(row) for row in rows]
    width = max([len(headers)] + [len(r) for r in materialized])
    raw_headers = _pad([h.strip() for h in headers], width)
    body: list[list[str]] = []
    for row in materialized:
        cells = _pad([c.strip() for c in row], width)
        if any(cells):
            body.append(cells)

    keep = [
        col
        for col in range(width)
        if raw_headers[col] or any(row[col] for row in body)
    ]
    if not keep:  # Degenerate all-empty table; keep the original shape.
        keep = list(range(width))
    new_headers = normalize_headers([raw_headers[c] for c in keep])
    new_rows = [[row[c] for c in keep] for row in body]
    return Table(headers=new_headers, rows=new_rows)


# ---------------------------------------------------------------------------
# Type inference
# ---------------------------------------------------------------------------

_CURRENCY_SYMBOLS = "$€£¥₹"
_BOOL_VALUES = {"true": True, "false": False, "yes": True, "no": False}
_INT_RE = re.compile(r"^[+-]?\d+$")
_FLOAT_RE = re.compile(r"^[+-]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?$")
# Thousands separators: 1,234 or 1,234,567.89 (comma groups of three).
_THOUSANDS_RE = re.compile(r"^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$")


def _clean_numeric(text: str) -> Optional[str]:
    """Strip currency symbols / percent sign / thousands separators.

    Returns the cleaned numeric string, or None if *text* does not look
    numeric at all. Percent values keep their face value (``12.5%`` ->
    ``12.5``); see README for the rationale.
    """
    value = text.strip()
    if not value:
        return None
    # Accounting-style negatives: (1,234) means -1234.
    negative = False
    if value.startswith("(") and value.endswith(")"):
        negative = True
        value = value[1:-1].strip()
    if value.endswith("%"):
        value = value[:-1].strip()
    # Sign may sit before or after the currency marker: -$5, $-5,
    # -USD 5, USD -5. Peel it off, strip markers, then re-apply.
    sign = ""
    if value and value[0] in "+-":
        sign, value = value[0], value[1:].strip()
    # Currency symbol or code at either end, e.g. $1,234 / 1.234 € / USD 9
    value = value.strip(_CURRENCY_SYMBOLS).strip()
    value = re.sub(r"^(?:USD|EUR|GBP|JPY|IDR|Rp)\s*", "", value, flags=re.I)
    value = re.sub(r"\s*(?:USD|EUR|GBP|JPY|IDR)$", "", value, flags=re.I)
    value = value.strip(_CURRENCY_SYMBOLS).strip()
    if not sign and value and value[0] in "+-":
        sign, value = value[0], value[1:].strip()
    if _THOUSANDS_RE.match(value):
        value = value.replace(",", "")
    if negative:
        sign = "-"
    return sign + value


def classify_value(text: str) -> str:
    """Classify a single cell: integer/float/boolean/date/string/empty."""
    value = text.strip()
    if not value:
        return "empty"
    if value.lower() in _BOOL_VALUES:
        return "boolean"
    # ISO dates (and datetimes) only; ambiguous formats stay strings.
    try:
        date.fromisoformat(value)
        return "date"
    except ValueError:
        pass
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
        if "T" in value or " " in value:
            return "date"
    except ValueError:
        pass
    cleaned = _clean_numeric(value)
    if cleaned is not None:
        # A percent is a float even when whole: 50% -> 50.0, so a
        # percent column never mixes int/float output.
        if value.rstrip(")").endswith("%") and (
            _INT_RE.match(cleaned) or _FLOAT_RE.match(cleaned)
        ):
            return "float"
        if _INT_RE.match(cleaned):
            return "integer"
        if _FLOAT_RE.match(cleaned) and any(c in cleaned for c in ".eE"):
            return "float"
    return "string"


def infer_column_type(values: Iterable[str]) -> str:
    """Infer one type for a column from its cell values.

    Empty cells are ignored. Integers mixed with floats widen to float;
    any other mixture (or no values at all) falls back to string.
    """
    kinds = {classify_value(v) for v in values} - {"empty"}
    if not kinds:
        return "string"
    if kinds == {"integer"}:
        return "integer"
    if kinds <= {"integer", "float"}:
        return "float"
    if len(kinds) == 1:
        return kinds.pop()
    return "string"


def infer_types(table: Table) -> dict[str, str]:
    """Return ``{header: inferred_type}`` for every column."""
    return {
        header: infer_column_type(row[col] for row in table.rows)
        for col, header in enumerate(table.headers)
    }


def convert_value(text: str, kind: str) -> Any:
    """Convert a cell to its inferred Python value for CSV output.

    Values that do not parse under *kind* are returned unchanged, so no
    data is ever lost.
    """
    value = text.strip()
    if not value:
        return ""
    try:
        if kind == "integer":
            cleaned = _clean_numeric(value)
            return int(cleaned) if cleaned is not None else value
        if kind == "float":
            cleaned = _clean_numeric(value)
            return float(cleaned) if cleaned is not None else value
        if kind == "boolean":
            return _BOOL_VALUES[value.lower()]
        if kind == "date":
            try:
                return date.fromisoformat(value).isoformat()
            except ValueError:
                return datetime.fromisoformat(
                    value.replace("Z", "+00:00")
                ).isoformat()
    except (ValueError, KeyError):
        return value
    return value


# ---------------------------------------------------------------------------
# Output writing
# ---------------------------------------------------------------------------


def slugify_url(url: str) -> str:
    """Turn a URL into a filesystem-friendly slug.

    URLs that differ only by query string (or fragment) get a short,
    stable hash suffix so their CSVs cannot overwrite each other;
    plain URLs keep the readable slug. Over-long slugs are truncated
    with the same hash suffix to avoid truncation collisions.
    """
    parsed = urlparse(url)
    base = f"{parsed.netloc}{parsed.path}".strip("/")
    slug = re.sub(r"[^A-Za-z0-9]+", "-", base).strip("-").lower() or "page"
    if parsed.query or parsed.fragment or len(slug) > 80:
        digest = hashlib.sha256(url.encode("utf-8")).hexdigest()[:8]
        slug = f"{slug[:71].rstrip('-')}-{digest}"
    return slug


def _escape_csv_cell(value: Any) -> Any:
    """Neutralize spreadsheet formula injection in string cells.

    A scraped string starting with ``=``, ``+``, ``-`` or ``@`` can be
    evaluated as a formula when the CSV is opened in a spreadsheet, so
    prefix it with an apostrophe (the spreadsheet "treat as text"
    marker). Genuinely numeric values have already been converted to
    int/float by :func:`convert_value`, so negative numbers are
    unaffected.
    """
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@"):
        return "'" + value
    return value


def write_table_csv(table: Table, types: dict[str, str], path: Path) -> None:
    """Write one table as tidy CSV with type-converted values."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow([_escape_csv_cell(h) for h in table.headers])
        for row in table.rows:
            writer.writerow(
                [
                    _escape_csv_cell(convert_value(cell, types[header]))
                    for header, cell in zip(table.headers, row)
                ]
            )


# ---------------------------------------------------------------------------
# Firecrawl access (lazy import; injectable for tests)
# ---------------------------------------------------------------------------


def _extract_markdown(result: Any) -> str:
    """Pull Markdown out of a Firecrawl response of any SDK generation.

    Current SDK (firecrawl-py v4): ``client.scrape(...)`` returns a
    Document object with a ``.markdown`` attribute. Older SDKs returned
    a dict with a ``"markdown"`` key (sometimes nested under ``"data"``).
    """
    if result is None:
        return ""
    markdown = getattr(result, "markdown", None)
    if isinstance(markdown, str):
        return markdown
    if isinstance(result, dict):
        if isinstance(result.get("markdown"), str):
            return result["markdown"]
        data = result.get("data")
        if isinstance(data, dict) and isinstance(data.get("markdown"), str):
            return data["markdown"]
        if data is not None:
            return _extract_markdown(data)
    return ""


def make_scraper(api_key: str):
    """Build a ``scrape(url) -> markdown`` callable backed by Firecrawl.

    Supports both the current client (``Firecrawl.scrape``) and the
    legacy one (``FirecrawlApp.scrape_url``) so the example keeps
    working across SDK versions.
    """
    try:
        from firecrawl import Firecrawl  # type: ignore
    except ImportError:  # pragma: no cover - depends on installed SDK
        Firecrawl = None  # type: ignore
    if Firecrawl is not None:
        client = Firecrawl(api_key=api_key)

        def scrape(url: str) -> str:
            return _extract_markdown(client.scrape(url, formats=["markdown"]))

        return scrape

    try:
        from firecrawl import FirecrawlApp  # type: ignore
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError(
            "firecrawl-py is not installed. Run: pip install firecrawl-py"
        ) from exc
    app = FirecrawlApp(api_key=api_key)

    def scrape_legacy(url: str) -> str:
        # Older SDKs reject a formats= keyword (TypeError on every
        # scrape) and return Markdown by default, so call it bare.
        return _extract_markdown(app.scrape_url(url))

    return scrape_legacy


# ---------------------------------------------------------------------------
# Pipeline
# ---------------------------------------------------------------------------


@dataclass
class UrlResult:
    url: str
    ok: bool
    tables: int = 0
    rows: int = 0
    error: Optional[str] = None


def process_urls(
    urls: Sequence[str],
    scrape,
    out_dir: Path,
    *,
    now: Optional[datetime] = None,
) -> tuple[list[UrlResult], dict[str, Any]]:
    """Scrape each URL, write CSVs + manifest, never raise per-URL.

    *scrape* is any callable ``url -> markdown str``; injecting a fake
    keeps this fully testable offline. Returns per-URL results and the
    manifest dict that was written to ``out_dir/manifest.json``.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    timestamp = (now or datetime.now(timezone.utc)).isoformat()
    results: list[UrlResult] = []
    manifest_tables: list[dict[str, Any]] = []
    manifest_errors: list[dict[str, str]] = []
    used_filenames: set[str] = set()

    for url in urls:
        try:
            markdown = scrape(url)
        except Exception as exc:  # one bad page must not kill the run
            results.append(UrlResult(url=url, ok=False, error=str(exc)))
            manifest_errors.append({"url": url, "error": str(exc)})
            continue
        tables = parse_markdown_tables(markdown or "")
        slug = slugify_url(url)
        total_rows = 0
        for index, table in enumerate(tables, start=1):
            types = infer_types(table)
            filename = f"{slug}-table-{index}.csv"
            # Same URL twice (or any residual slug collision) must not
            # overwrite an earlier CSV in this run.
            suffix = 2
            while filename in used_filenames:
                filename = f"{slug}-table-{index}-{suffix}.csv"
                suffix += 1
            used_filenames.add(filename)
            write_table_csv(table, types, out_dir / filename)
            total_rows += table.row_count
            manifest_tables.append(
                {
                    "source_url": url,
                    "table_index": index,
                    "file": filename,
                    "row_count": table.row_count,
                    "column_count": table.column_count,
                    "columns": [
                        {"name": h, "type": types[h]} for h in table.headers
                    ],
                    "scraped_at": timestamp,
                }
            )
        results.append(
            UrlResult(url=url, ok=True, tables=len(tables), rows=total_rows)
        )

    manifest = {
        "generated_at": timestamp,
        "tables": manifest_tables,
        "errors": manifest_errors,
    }
    (out_dir / "manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
    )
    return results, manifest


def print_summary(results: Sequence[UrlResult], out_dir: Path) -> None:
    """Print a small summary table of the run."""
    print(f"{'URL':<60} {'Status':<8} {'Tables':>6} {'Rows':>6}")
    print("-" * 84)
    for result in results:
        status = "ok" if result.ok else "FAILED"
        url = result.url if len(result.url) <= 60 else result.url[:57] + "..."
        print(f"{url:<60} {status:<8} {result.tables:>6} {result.rows:>6}")
        if result.error:
            print(f"  error: {result.error}")
    print(f"\nOutput written to {out_dir}/ (see manifest.json)")


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def read_urls_file(path: Path) -> list[str]:
    """Read URLs from a text file, ignoring blanks and # comments."""
    urls = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            urls.append(line)
    return urls


def load_dotenv(path: Path = Path(".env")) -> None:
    """Minimal .env loader (KEY=value lines); existing env wins."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip("'\""))


def main(argv: Optional[Sequence[str]] = None, scrape=None) -> int:
    parser = argparse.ArgumentParser(
        description="Extract web tables to tidy CSV + manifest.json via Firecrawl."
    )
    parser.add_argument("urls", nargs="*", help="URLs to scrape")
    parser.add_argument(
        "--urls-file",
        type=Path,
        help="Text file with one URL per line (e.g. urls.txt)",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path("out"),
        help="Output directory (default: out)",
    )
    args = parser.parse_args(argv)

    urls = list(args.urls)
    if args.urls_file:
        urls.extend(read_urls_file(args.urls_file))
    if not urls:
        parser.error("give at least one URL or --urls-file")

    if scrape is None:
        load_dotenv()
        api_key = os.environ.get("FIRECRAWL_API_KEY", "")
        if not api_key:
            print(
                "FIRECRAWL_API_KEY is not set. Copy .env.example to .env "
                "and add your key, or export it in your shell.",
                file=sys.stderr,
            )
            return 2
        scrape = make_scraper(api_key)

    results, _manifest = process_urls(urls, scrape, args.out_dir)
    print_summary(results, args.out_dir)
    return 0 if any(r.ok for r in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
