#!/usr/bin/env python3
"""Start a Firecrawl crawl (or batch scrape) wired to receiver.py.

Usage:
    export FIRECRAWL_API_KEY=fc-...
    export WEBHOOK_URL=https://<your-public-tunnel-host>/webhook
    python start_crawl.py --url https://docs.firecrawl.dev
"""

from __future__ import annotations

import argparse
import ipaddress
import os
from typing import Dict, List, Optional
from urllib.parse import urlsplit


def build_webhook_config(
    url: str, metadata: Optional[Dict[str, str]] = None
) -> Dict[str, object]:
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


def _positive_int(raw: str) -> int:
    value = int(raw)
    if value < 1:
        raise argparse.ArgumentTypeError(f"must be a positive integer, got {value}")
    return value


def validate_webhook_url(url: str, *, allow_local: bool = False) -> str:
    """Validate that the webhook URL is reachable (and HTTPS) for hosted Firecrawl."""
    cleaned = (url or "").strip()
    if not cleaned:
        raise ValueError(
            "webhook URL is required (--webhook-url or WEBHOOK_URL). "
            "Use a public HTTPS tunnel (e.g. ngrok/cloudflared) for local runs."
        )
    parts = urlsplit(cleaned)
    scheme = parts.scheme.lower()
    if scheme not in {"http", "https"} or not parts.hostname:
        raise ValueError(f"invalid webhook URL: {url!r}")
    if not allow_local and scheme != "https":
        raise ValueError(
            f"webhook URL must use https:// for hosted Firecrawl, got {scheme!r}. "
            "Pass --allow-local-webhook only for local self-hosted testing."
        )

    host = parts.hostname.lower().rstrip(".")
    if not allow_local:
        if host == "localhost" or host.endswith(".localhost") or host.endswith(".local"):
            raise ValueError(
                f"webhook host {host!r} is not reachable from hosted Firecrawl. "
                "Use a public HTTPS URL or pass --allow-local-webhook for self-hosted testing."
            )
        try:
            ip = ipaddress.ip_address(host)
        except ValueError:
            ip = None
        if ip is not None:
            check_ip = ip.ipv4_mapped or ip if isinstance(ip, ipaddress.IPv6Address) else ip
            if (
                check_ip.is_private
                or check_ip.is_loopback
                or check_ip.is_link_local
                or check_ip.is_reserved
                or check_ip.is_unspecified
                or check_ip.is_multicast
            ):
                raise ValueError(
                    f"webhook IP {host!r} is private/loopback/non-public and blocked by hosted Firecrawl. "
                    "Use a public HTTPS URL or pass --allow-local-webhook for self-hosted testing."
                )
    return cleaned


def validate_job_args(mode: str, urls: List[str]) -> None:
    if not urls:
        raise ValueError("at least one --url is required")
    if mode == "crawl" and len(urls) > 1:
        raise ValueError(
            f"multiple --url values ({len(urls)}) are not supported in 'crawl' mode; "
            "use --mode batch_scrape or pass a single --url"
        )


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Start a Firecrawl job that delivers webhooks to receiver.py"
    )
    parser.add_argument(
        "--url",
        action="append",
        required=True,
        help="URL to crawl/scrape; repeat only with --mode batch_scrape",
    )
    parser.add_argument("--mode", choices=["crawl", "batch_scrape"], default="crawl")
    parser.add_argument(
        "--webhook-url",
        default=os.environ.get("WEBHOOK_URL", ""),
        help="Public HTTPS URL of receiver.py (or set WEBHOOK_URL)",
    )
    parser.add_argument(
        "--allow-local-webhook",
        action="store_true",
        help="Allow localhost/private webhook URLs (self-hosted ALLOW_LOCAL_WEBHOOKS=true only)",
    )
    parser.add_argument("--limit", type=_positive_int, default=5, help="Crawl page limit (positive integer)")
    parser.add_argument(
        "--metadata",
        action="append",
        default=[],
        metavar="KEY=VALUE",
        help="Metadata attached to every webhook payload (repeatable)",
    )
    args = parser.parse_args(argv)

    try:
        validate_job_args(args.mode, args.url)
        webhook_url = validate_webhook_url(
            args.webhook_url, allow_local=args.allow_local_webhook
        )
        metadata = parse_metadata(args.metadata)
    except ValueError as exc:
        parser.error(str(exc))

    from firecrawl import Firecrawl

    webhook = build_webhook_config(webhook_url, metadata)
    client = Firecrawl()

    if args.mode == "batch_scrape":
        response = client.start_batch_scrape(args.url, webhook=webhook)
    else:
        response = client.start_crawl(args.url[0], limit=args.limit, webhook=webhook)

    print(f"started {args.mode} job {response.id}")
    print(f"webhook deliveries go to {webhook_url}")
    print("keep receiver.py running until the terminal summary is printed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
