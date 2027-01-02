#!/usr/bin/env python3
"""
Example: Extract web tables to tidy CSV with type inference (firecrawl-py only).

Scrapes one or more pages to Markdown with Firecrawl, parses every
GitHub-flavored Markdown table on each page (no CSS/XPath selectors),
normalizes the tables, infers a type per column, and writes one tidy CSV
per table plus a manifest.json describing everything it produced.

Dependencies: firecrawl-py and the Python standard library only.

Usage:
    export FIRECRAWL_API_KEY=fc-...            # or put it in .env
    python table_extractor.py https://example.com/pricing
    python table_extractor.py --urls-file urls.txt --out-dir output
    python table_extractor.py                  # reads ./urls.txt if present

Outputs (in --out-dir, default ./output):
    <url-slug>_table_<n>.csv   one tidy CSV per table found
    manifest.json              source URL, table index, row/column counts,
                               inferred column types, scrape timestamp

Tests (offline, no API key needed):
    python -m unittest discover -s tests -v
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
from urllib.parse import urlparse

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

DEFAULT_URLS_FILE = "urls.txt"
DEFAULT_OUT_DIR = "output"

# Characters treated as currency noise during type inference.
CURRENCY_CHARS = set("$€£¥₹₩₽¢₺")

_BOOL_TRUE = {"true", "yes"}
_BOOL_FALSE = {"false", "no"}

# A GFM delimiter row cell looks like: ---, :---, ---:, :---:
_DELIM_CELL_RE = re.compile(r"^\s*:?-{3,}:?\s*$|^\s*:?-+:?\s*$")


# ---------------------------------------------------------------------------
# Markdown table parsing
# ---------------------------------------------------------------------------


def split_row(line: str) -> list[str]:
    """Split one Markdown table row into trimmed cells.

    Handles rows with or without leading/trailing pipes and escaped pipes
    (``\\|``) inside cells.
    """
    stripped = line.strip()
    if stripped.startswith("|"):
        stripped = stripped[1:]
    cells, cell = [], []
    i = 0
    while i < len(stripped):
        char = stripped[i]
        if char == "\\" and i + 1 < len(stripped) and stripped[i + 1] in "\\|":
            i += 1
            cell.append(stripped[i])
        elif char == "|":
            cells.append("".join(cell).strip())
            cell = []
        else:
            cell.append(char)
        i += 1
    if cell or not stripped.endswith("|"):
        cells.append("".join(cell).strip())
    return cells


def _is_delimiter_row(line: str) -> bool:
    if "|" not in line and "-" not in line:
        return False
    cells = split_row(line)
    if not cells:
        return False
    return all(_DELIM_CELL_RE.match(cell) for cell in cells)


def parse_markdown_tables(markdown: str) -> list[list[list[str]]]:
    """Find every GitHub-flavored Markdown table in *markdown*.

    A table is a header row followed by a delimiter row (``|---|---|``)
    and zero or more body rows. Tables end at a blank line or a non-row
    line. Returns a list of tables; each table is a list of rows and each
    row a list of cell strings (already trimmed, escapes resolved).
    """
    # Keep blank boundaries so examples cannot merge with real tables.
    lines = []
    fence = ""
    for line in markdown.splitlines():
        match = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)$", line)
        if fence:
            if match and match[1].startswith(fence) and not match[2].strip():
                fence = ""
            lines.append("")
        elif match:
            fence = match[1]
            lines.append("")
        else:
            lines.append(line)
    tables: list[list[list[str]]] = []
    i = 0
    n = len(lines)
    while i < n - 1:
        line = lines[i]
        nxt = lines[i + 1]
        if "|" in line and _is_delimiter_row(nxt):
            header = split_row(line)
            if len(header) != len(split_row(nxt)):
                i += 1
                continue
            body: list[list[str]] = []
            j = i + 2
            while j < n:
                row_line = lines[j]
                if not row_line.strip():
                    break
                if "|" not in row_line:
                    break
                if _is_delimiter_row(row_line):
                    # A second delimiter row: not a body row; stop here.
                    break
                body.append(split_row(row_line))
                j += 1
            tables.append([header] + body)
            i = j
        else:
            i += 1
    return tables


# ---------------------------------------------------------------------------
# Table normalization
# ---------------------------------------------------------------------------


@dataclass
class Table:
    """A normalized Markdown table."""

    headers: list[str] = field(default_factory=list)
    rows: list[list[str]] = field(default_factory=list)


def normalize_tables(raw_tables: list[list[list[str]]]) -> list[Table]:
    """Normalize parsed tables.

    For each table:
      * pads ragged rows/columns to a rectangular shape,
      * trims whitespace (already done during parsing),
      * renames empty headers positionally (``column_3``) and de-duplicates
        repeated headers (``price``, ``price_2``, ...),
      * drops fully-empty rows (all cells empty) and fully-empty columns
        (header and every data cell empty).

    Tables that end up with no header or no columns are skipped.
    """
    result: list[Table] = []
    for raw in raw_tables:
        if not raw:
            continue
        header = [cell.strip() for cell in raw[0]]
        body = [[cell.strip() for cell in row] for row in raw[1:]]

        width = max([len(header)] + [len(row) for row in body]) if body else len(header)
        if width == 0:
            continue
        header += [""] * (width - len(header))
        body = [row + [""] * (width - len(row)) for row in body]

        # Drop fully-empty rows.
        body = [row for row in body if any(cell for cell in row)]

        # Drop fully-empty columns (empty header AND empty in every row).
        keep = [
            idx
            for idx in range(width)
            if header[idx].strip() or any(row[idx].strip() for row in body)
        ]
        header = [header[idx] for idx in keep]
        body = [[row[idx] for idx in keep] for row in body]
        if not header:
            continue

        headers = _unique_headers(header)
        result.append(Table(headers=headers, rows=body))
    return result


def _unique_headers(headers: list[str]) -> list[str]:
    """Rename empty/duplicate headers so every name is unique and non-empty."""
    used: dict[str, int] = {}
    out: list[str] = []
    for idx, header in enumerate(headers):
        base = header.strip() or f"column_{idx + 1}"
        if base not in used:
            used[base] = 1
            out.append(base)
            continue
        candidate = f"{base}_{used[base] + 1}"
        while candidate in used:
            used[base] += 1
            candidate = f"{base}_{used[base] + 1}"
        used[base] += 1
        used[candidate] = 1
        out.append(candidate)
    return out


# ---------------------------------------------------------------------------
# Type inference
# ---------------------------------------------------------------------------


def _clean_numeric(value: str) -> str:
    """Strip currency symbols, thousands separators and spaces; detect signs.

    ``"$1,234"`` -> ``"1234"``, ``"(500)"`` -> ``"-500"``, ``"12.5%"`` -> ``"12.5"``.
    Returns the cleaned string (a trailing ``%`` is *not* kept).
    """
    text = value.strip()
    negative = text.startswith("(") and text.endswith(")")
    if negative:
        text = text[1:-1]
    text = "".join(ch for ch in text if ch not in CURRENCY_CHARS)
    text = text.replace(",", "").replace(" ", "").replace("\u00a0", "")
    if text.endswith("%"):
        text = text[:-1]
    if negative:
        text = "-" + text
    return text


def _matches_integer(value: str) -> bool:
    cleaned = _clean_numeric(value)
    return re.fullmatch(r"[+-]?\d+", cleaned) is not None


def _matches_float(value: str) -> bool:
    cleaned = _clean_numeric(value)
    if not cleaned:
        return False
    try:
        float(cleaned)
        return True
    except ValueError:
        return False


def _matches_boolean(value: str) -> bool:
    return value.strip().lower() in _BOOL_TRUE | _BOOL_FALSE


def _matches_iso_date(value: str) -> bool:
    text = value.strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        try:
            date.fromisoformat(text)
            return True
        except ValueError:
            return False
    if "T" in text and re.fullmatch(
        r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?", text
    ):
        try:
            datetime.fromisoformat(text.replace("Z", "+00:00"))
            return True
        except ValueError:
            return False
    return False


def infer_column_type(values: list[str]) -> str:
    """Infer a single type for a column from its non-header cell values.

    Recognizes (in priority order): ``boolean``, ``integer``, ``float``,
    ``iso_date`` and falls back to ``string``. Values may include currency
    symbols, thousands separators and a trailing ``%``. An all-empty
    column is reported as ``string``.
    """
    non_empty = [v for v in values if v.strip()]
    if not non_empty:
        return "string"
    for predicate, type_name in (
        (_matches_boolean, "boolean"),
        (_matches_integer, "integer"),
        (_matches_float, "float"),
        (_matches_iso_date, "iso_date"),
    ):
        if all(predicate(v) for v in non_empty):
            return type_name
    return "string"


def infer_schema(headers: list[str], rows: list[list[str]]) -> dict[str, str]:
    """Return a mapping of normalized column name -> inferred type."""
    schema: dict[str, str] = {}
    for idx, header in enumerate(headers):
        values = [row[idx] if idx < len(row) else "" for row in rows]
        schema[header] = infer_column_type(values)
    return schema


# ---------------------------------------------------------------------------
# Output writing
# ---------------------------------------------------------------------------


def url_slug(url: str) -> str:
    """Filesystem-safe slug for a URL, used to name output CSVs."""
    parsed = urlparse(url)
    label = re.sub(r"[^\w.-]+", "_", (parsed.hostname or "") + "_" + (parsed.path.strip("/") or "index"))
    digest = hashlib.sha256(url.encode()).hexdigest()[:16]
    return f"{label.strip('_')[:72] or 'page'}_{digest}"


def spreadsheet_cell(value: str) -> str:
    """Keep ordinary signed numbers numeric and quote formula-like cells."""
    text = value.lstrip()
    if text.startswith(("=", "+", "-", "@")) and not re.fullmatch(r"[+-]\d+(?:\.\d+)?", text):
        return "'" + value
    return value


def write_table_csv(path: str, table: Table) -> list[str]:
    """Write a CSV and return the actual, unique names used for its columns."""
    headers = _unique_headers([spreadsheet_cell(name) for name in table.headers])
    with open(path, "w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(headers)
        for row in table.rows:
            writer.writerow(map(spreadsheet_cell, row))
    return headers


def process_urls(
    urls: list[str],
    scrape_fn,
    out_dir: str,
) -> dict:
    """Scrape every URL, extract tables, write CSVs + manifest.json.

    *scrape_fn(url) -> markdown string* is injected so the whole pipeline
    can be exercised offline in tests; the CLI passes a real Firecrawl call.
    A failure on one URL is recorded and does not stop the others.

    Returns the manifest dict (also written to ``out_dir/manifest.json``).
    """
    os.makedirs(out_dir, exist_ok=True)
    manifest: dict = {"generated_at": _utc_now_iso(), "out_dir": out_dir, "tables": [], "errors": []}

    for url in dict.fromkeys(urls):
        try:
            markdown = scrape_fn(url)
            scraped_at = _utc_now_iso()
        except Exception as exc:  # one bad page must not kill the run
            manifest["errors"].append({"url": url, "error": str(exc)})
            continue

        raw_tables = parse_markdown_tables(markdown or "")
        tables = normalize_tables(raw_tables)
        if not tables:
            manifest["errors"].append(
                {"url": url, "error": "no Markdown tables found on page"}
            )
            continue

        slug = url_slug(url)
        for idx, table in enumerate(tables):
            csv_name = f"{slug}_table_{idx + 1}.csv"
            csv_path = os.path.join(out_dir, csv_name)
            headers = write_table_csv(csv_path, table)
            manifest["tables"].append(
                {
                    "url": url,
                    "table_index": idx + 1,
                    "csv_file": csv_name,
                    "row_count": len(table.rows),
                    "column_count": len(table.headers),
                    "headers": headers,
                    "column_types": infer_schema(headers, table.rows),
                    "scraped_at": scraped_at,
                }
            )

    manifest_path = os.path.join(out_dir, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2, ensure_ascii=False)
    return manifest


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def print_summary(manifest: dict) -> None:
    """Print a human-readable summary table of what was produced."""
    print("\nSummary")
    print("=" * 78)
    header = f"{'URL':<32} {'TABLE':<7} {'ROWS':>5} {'COLS':>5}  CSV"
    print(header)
    print("-" * 78)
    for entry in manifest["tables"]:
        url = entry["url"] if len(entry["url"]) <= 32 else entry["url"][:29] + "..."
        print(
            f"{url:<32} {entry['table_index']:<7} {entry['row_count']:>5} "
            f"{entry['column_count']:>5}  {entry['csv_file']}"
        )
        types = ", ".join(f"{k}:{v}" for k, v in entry["column_types"].items())
        print(f"{'':<44}types: {types}")
    for err in manifest["errors"]:
        print(f"{'!':<32} {err['url']}: {err['error']}")
    print("-" * 78)
    print(
        f"{len(manifest['tables'])} table(s) written to {manifest['out_dir']}"
        f" (manifest: manifest.json)"
    )


# ---------------------------------------------------------------------------
# Firecrawl integration and CLI
# ---------------------------------------------------------------------------


def extract_markdown(result) -> str:
    """Pull the Markdown text out of a Firecrawl scrape result.

    Supports both current SDK ``Document`` objects (``result.markdown``)
    and plain dicts (``{"markdown": ...}``, possibly nested under ``data``)
    so the example keeps working across SDK versions and in tests.
    """
    if isinstance(result, dict):
        if result.get("markdown"):
            return result["markdown"]
        data = result.get("data")
        if isinstance(data, dict) and data.get("markdown"):
            return data["markdown"]
        return ""
    markdown = getattr(result, "markdown", None)
    return markdown or ""


def load_dotenv(path: str = ".env") -> None:
    """Minimal .env loader (stdlib only): sets FIRECRAWL_API_KEY if present."""
    if not os.path.isfile(path):
        return
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            key = key.strip()
            value = value.strip().strip("'\"")
            if key and key not in os.environ:
                os.environ[key] = value


def read_urls_file(path: str) -> list[str]:
    """Read URLs from a file, skipping blank lines and # comments."""
    urls: list[str] = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = re.split(r"(?:^|\s+)#", line, maxsplit=1)[0].strip()
            if line:
                urls.append(line)
    return urls


def build_scrape_fn(api_key: str):
    """Create a scrape function backed by the firecrawl-py SDK.

    Uses the current SDK entry point::

        from firecrawl import Firecrawl
        app = Firecrawl(api_key=...)
        doc = app.scrape(url, formats=["markdown"])

    The import is deferred so this module (and its tests) can be used
    without firecrawl-py installed.
    """
    from firecrawl import Firecrawl  # deferred import: keep tests key-free

    app = Firecrawl(api_key=api_key)

    def scrape(url: str) -> str:
        return extract_markdown(app.scrape(url, formats=["markdown"]))

    return scrape


def collect_urls(argv_urls: list[str], urls_file: str | None) -> list[str]:
    if argv_urls:
        return argv_urls
    path = urls_file or DEFAULT_URLS_FILE
    if os.path.isfile(path):
        urls = read_urls_file(path)
        if not urls:
            raise SystemExit(f"error: {path} has no active URLs")
        return urls
    raise SystemExit(
        "error: no URLs given. Pass URLs as arguments, use --urls-file, "
        f"or create a {DEFAULT_URLS_FILE} file."
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Extract Markdown tables from web pages into tidy CSVs "
        "using Firecrawl."
    )
    parser.add_argument("urls", nargs="*", help="one or more page URLs to scrape")
    parser.add_argument(
        "--urls-file",
        help=f"file with one URL per line (default: ./{DEFAULT_URLS_FILE})",
    )
    parser.add_argument(
        "--out-dir", default=DEFAULT_OUT_DIR, help="directory for CSV + manifest output"
    )
    parser.add_argument(
        "--api-key",
        default=os.environ.get("FIRECRAWL_API_KEY"),
        help="Firecrawl API key (default: $FIRECRAWL_API_KEY or ./.env)",
    )
    args = parser.parse_args(argv)

    try:
        urls = collect_urls(args.urls, args.urls_file)
    except SystemExit as exc:
        print(exc, file=sys.stderr)
        return 2

    load_dotenv()
    api_key = args.api_key or os.environ.get("FIRECRAWL_API_KEY")
    if not api_key:
        print(
            "error: FIRECRAWL_API_KEY is not set. Export it or add it to .env "
            "(see .env.example).",
            file=sys.stderr,
        )
        return 2

    scrape_fn = build_scrape_fn(api_key)
    manifest = process_urls(urls, scrape_fn, args.out_dir)
    print_summary(manifest)
    return 0 if manifest["tables"] or not manifest["errors"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
