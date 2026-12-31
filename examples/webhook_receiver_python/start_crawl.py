#!/usr/bin/env python3
"""Start a Firecrawl crawl (or batch scrape) wired to the example receiver.

Usage:
    export FIRECRAWL_API_KEY=fc-...
    python start_crawl.py --url https://docs.firecrawl.dev \
        --webhook-url https://<your-tunnel-host>/webhook
"""

from __future__ import annotations

import argparse
import os
from typing import Dict, List, Optional

from firecrawl import Firecrawl


def build_webhook_config(
    url: str, metadata: Optional[Dict[str, str]] = None
) -> Dict[str, object]:
    """Webhook config accepted by both ``start_crawl`` and ``start_batch_scrape``."""
    config: Dict[str, object] = {
        "url": url,
        "events": ["started", "page", "completed"],
    }
    if metadata:
        config["metadata"] = metadata
    return config


def parse_metadata(pairs: List[str]) -> Dict[str, str]:
    metadata: Dict[str, str] = {}
    for pair in pairs:
        if "=" not in pair:
            raise ValueError(f"metadata must be KEY=VALUE, got {pair!r}")
        key, value = pair.split("=", 1)
        metadata[key.strip()] = value
    return metadata


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Start a Firecrawl job that delivers webhooks to receiver.py"
    )
    parser.add_argument(
        "--url",
        action="append",
        required=True,
        help="URL to crawl/scrape; repeat with --mode batch_scrape for multiple URLs",
    )
    parser.add_argument(
        "--mode", choices=["crawl", "batch_scrape"], default="crawl"
    )
    parser.add_argument(
        "--webhook-url",
        default=os.environ.get("WEBHOOK_URL", "http://localhost:8000/webhook"),
        help="Public URL of the receiver (use a tunnel for local runs)",
    )
    parser.add_argument("--limit", type=int, default=5, help="Crawl page limit")
    parser.add_argument(
        "--metadata",
        action="append",
        default=[],
        metavar="KEY=VALUE",
        help="Metadata attached to every webhook payload (repeatable)",
    )
    args = parser.parse_args(argv)

    webhook = build_webhook_config(
        args.webhook_url, parse_metadata(args.metadata)
    )
    client = Firecrawl()

    if args.mode == "batch_scrape":
        response = client.start_batch_scrape(args.url, webhook=webhook)
        job_id = response.id
    else:
        response = client.start_crawl(
            args.url[0], limit=args.limit, webhook=webhook
        )
        job_id = response.id

    print(f"started {args.mode} job {job_id}")
    print(f"webhook deliveries go to {args.webhook_url}")
    print(
        "keep receiver.py running until the terminal summary is printed."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
