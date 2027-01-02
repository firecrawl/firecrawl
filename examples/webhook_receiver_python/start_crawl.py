#!/usr/bin/env python3
"""Start a Firecrawl crawl (or batch scrape) wired to the example receiver.

Usage:
    export FIRECRAWL_API_KEY=fc-...
    python start_crawl.py --url https://docs.firecrawl.dev \
        --webhook-url https://<your-tunnel-host>/webhook
"""

from __future__ import annotations

import argparse
import ipaddress
import os
import urllib.parse
from typing import Dict, List, Optional

REQUEST_TIMEOUT_SECONDS = 10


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


def _is_private_host(host: str) -> bool:
    lowered = host.lower().rstrip(".")
    if lowered in ("localhost",) or lowered.endswith(".localhost"):
        return True
    if lowered.endswith(".local") or lowered.endswith(".internal"):
        return True
    try:
        address = ipaddress.ip_address(lowered)
    except ValueError:
        # Single-label hostnames are only resolvable on a local network.
        return "." not in lowered
    return not address.is_global


def validate_webhook_url(url: str, *, allow_private: bool = False) -> str:
    """Ensure the webhook URL is reachable from Firecrawl.

    Hosted Firecrawl delivers webhooks from the public internet over HTTPS, so
    localhost/private targets silently fail. Pass ``allow_private=True`` only
    for self-hosted Firecrawl with ``ALLOW_LOCAL_WEBHOOKS=true``.
    """
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("webhook URL must use http or https")
    host = parsed.hostname
    if not host:
        raise ValueError("webhook URL must include a host")
    if not allow_private:
        if parsed.scheme != "https":
            raise ValueError(
                "webhook URL must use https (hosted Firecrawl requires a public "
                "tunnel URL; use --allow-private-webhook for local/self-hosted runs)"
            )
        if _is_private_host(host):
            raise ValueError(
                f"webhook host {host!r} is local/private and is not reachable from "
                "hosted Firecrawl (use --allow-private-webhook for local/self-hosted runs)"
            )
    return url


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
        default=os.environ.get("WEBHOOK_URL"),
        help="Public HTTPS URL of the receiver, e.g. your tunnel URL "
        "(or set WEBHOOK_URL)",
    )
    parser.add_argument(
        "--allow-private-webhook",
        action="store_true",
        help="Allow an http/localhost/private webhook target (self-hosted "
        "Firecrawl with ALLOW_LOCAL_WEBHOOKS=true only)",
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

    if not args.webhook_url:
        parser.error(
            "--webhook-url (or WEBHOOK_URL) is required; pass your public tunnel URL"
        )
    if args.mode == "crawl" and len(args.url) > 1:
        parser.error(
            "crawl mode accepts a single --url; use --mode batch_scrape for multiple URLs"
        )
    try:
        webhook_url = validate_webhook_url(
            args.webhook_url, allow_private=args.allow_private_webhook
        )
        metadata = parse_metadata(args.metadata)
    except ValueError as exc:
        parser.error(str(exc))

    webhook = build_webhook_config(webhook_url, metadata)

    from firecrawl import Firecrawl

    client = Firecrawl(timeout=REQUEST_TIMEOUT_SECONDS)

    if args.mode == "batch_scrape":
        response = client.start_batch_scrape(args.url, webhook=webhook)
        job_id = response.id
    else:
        response = client.start_crawl(
            args.url[0], limit=args.limit, webhook=webhook
        )
        job_id = response.id

    print(f"started {args.mode} job {job_id}")
    print(f"webhook deliveries go to {webhook_url}")
    print(
        "keep receiver.py running until the terminal summary is printed."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
