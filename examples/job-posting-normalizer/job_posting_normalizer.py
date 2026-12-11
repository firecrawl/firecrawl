"""Turn job postings from any applicant tracking system into one schema.

Greenhouse, Lever, Ashby and Workday all lay out a posting differently: pay sits in
a sidebar on one, in the body text on another, and behind a JavaScript-rendered page
on a third. This example scrapes each posting with Firecrawl's JSON format, using one
Pydantic schema, so every posting comes back with the same fields no matter which
board it came from.

Usage:
    pip install -r requirements.txt
    export FIRECRAWL_API_KEY=fc-...
    python job_posting_normalizer.py URL [URL ...] --out postings.jsonl
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from typing import Literal
from urllib.parse import urlparse

import requests
from firecrawl import (
    Firecrawl,
    FirecrawlError,
    PaymentRequiredError,
    RateLimitError,
    UnauthorizedError,
)
from firecrawl.v2.types import JsonFormat
from pydantic import BaseModel, Field, ValidationError


class Pay(BaseModel):
    min: float | None = Field(None, description="Lowest pay in the stated range")
    max: float | None = Field(None, description="Highest pay in the stated range")
    currency: str | None = Field(None, description="ISO currency code, e.g. USD")
    period: Literal["hour", "week", "month", "year"] | None = Field(
        None, description="What the pay amounts are per"
    )


class JobPosting(BaseModel):
    title: str = Field(description="Job title exactly as posted")
    company: str | None = Field(None, description="Hiring company")
    locations: list[str] = Field(
        default_factory=list,
        description="Every listed location, one city/region per item",
    )
    remote: Literal["remote", "hybrid", "onsite"] | None = Field(
        None, description="Work arrangement if the posting states one"
    )
    employment_type: str | None = Field(
        None, description="e.g. Full-time, Part-time, Internship, Contract"
    )
    pay: Pay | None = Field(
        None, description="Only if the posting states pay; never guess"
    )
    requirements: list[str] = Field(
        default_factory=list, description="Required qualifications, one per item"
    )
    nice_to_haves: list[str] = Field(
        default_factory=list,
        description="Preferred or bonus qualifications, one per item",
    )
    apply_url: str | None = Field(
        None, description="Direct link to the application form"
    )


PROMPT = (
    "Extract this job posting. Copy values from the page; leave a field empty when the "
    "page doesn't state it. Split requirements and nice-to-haves into separate lists."
)

ATS_HOSTS = {
    "greenhouse.io": "greenhouse",
    "lever.co": "lever",
    "ashbyhq.com": "ashby",
    "myworkdayjobs.com": "workday",
}


def detect_ats(url: str) -> str:
    """Name the applicant tracking system from the posting URL, or 'other'."""
    host = urlparse(url).hostname or ""
    for suffix, name in ATS_HOSTS.items():
        if host == suffix or host.endswith("." + suffix):
            return name
    return "other"


def normalize(app: Firecrawl, url: str) -> dict:
    """Scrape one posting and return it validated against JobPosting."""
    doc = app.scrape(
        url,
        formats=[JsonFormat(schema=JobPosting.model_json_schema(), prompt=PROMPT)],
        only_main_content=False,  # pay and location often sit in a sidebar
        wait_for=2000,  # Ashby and Workday render the posting with JavaScript
    )
    posting = JobPosting.model_validate(doc.json or {})
    return {"url": url, "ats": detect_ats(url), **posting.model_dump()}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("urls", nargs="+", help="Job posting URLs")
    parser.add_argument(
        "--out", default="postings.jsonl", help="JSON Lines output file"
    )
    args = parser.parse_args(argv)

    app = Firecrawl(api_key=os.environ["FIRECRAWL_API_KEY"])
    failures = 0
    with open(args.out, "w") as f:
        for url in args.urls:
            try:
                row = normalize(app, url)
            except (UnauthorizedError, PaymentRequiredError, RateLimitError):
                raise  # these would fail every URL, so stop
            except (
                FirecrawlError,
                requests.RequestException,  # timeouts and resets the SDK's retries didn't clear
                ValidationError,
            ) as exc:  # report one bad page, go on
                failures += 1
                print(f"FAILED {url}: {exc}", file=sys.stderr)
                continue
            f.write(json.dumps(row) + "\n")
            pay = row["pay"] or {}
            pay_text = (
                f"{pay.get('min')}-{pay.get('max')} {pay.get('currency') or ''}/{pay.get('period')}"
                if pay.get("min") or pay.get("max")
                else "pay not listed"
            )
            print(
                f"[{row['ats']}] {row['title']} | {', '.join(row['locations'])} | {pay_text}"
            )
    print(f"Wrote {len(args.urls) - failures} postings to {args.out}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
