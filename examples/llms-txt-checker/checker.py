"""Check a site's /llms.txt against URLs discovered via Firecrawl Map."""
import json, os, re, sys, urllib.request
from urllib.parse import urljoin, urlparse, urlunparse

# Markdown link with optional title: [text](dest), [text](<dest> "title"), [text](/relative)
LINK_RE = re.compile(r"\[[^\]]*\]\(\s*(?:<([^>\s]+)>|([^\s)]+))(?:\s+(?:\"[^\"]*\"|'[^']*'|\([^)]*\)))?\s*\)")

def normalize(url: str) -> str:
    p = urlparse(url.strip())
    host = p.netloc.lower()
    if host.startswith("www."):
        host = host[4:]
    path = p.path.rstrip("/") or "/"
    return urlunparse(("https", host, path, "", "", ""))

def parse_llms(text: str, base: str = None):
    raw = [a or b for a, b in LINK_RE.findall(text)]
    urls = []
    for u in raw:
        if u.startswith("#") or u.startswith("mailto:"):
            continue
        if base:
            u = urljoin(base.rstrip("/") + "/", u)
        if urlparse(u).scheme not in ("http", "https"):
            continue
        urls.append(normalize(u))
    seen, dup = set(), []
    for u in urls:
        if u in seen and u not in dup:
            dup.append(u)
        seen.add(u)
    return seen, dup

def diff(map_urls, llms_urls, duplicates):
    m = {normalize(u) for u in map_urls}
    return {
        "missing_from_llms": sorted(m - llms_urls),
        "stale_in_llms": sorted(llms_urls - m),
        "duplicates": sorted(duplicates),
    }

def fetch_llms(base: str) -> str:
    p = urlparse(base)
    path = p.path.rstrip("/") + "/llms.txt"
    url = urlunparse((p.scheme, p.netloc, path, "", "", ""))
    with urllib.request.urlopen(url, timeout=30) as r:
        return r.read().decode("utf-8", "replace")

def map_urls(base: str, limit: int = 1000):
    from firecrawl import FirecrawlApp  # pip install firecrawl-py
    app = FirecrawlApp(api_key=os.environ["FIRECRAWL_API_KEY"])
    result = app.map_url(base, limit=limit)
    links = getattr(result, "links", None)
    if links is None and isinstance(result, dict):
        links = result.get("links", [])
    links = links or []
    return [getattr(x, "url", x) if not isinstance(x, dict) else x["url"] for x in links]

def main(argv=None):
    if argv is None:
        argv = sys.argv[1:]
    if not argv:
        print("usage: checker.py <base-url> [--json] [--fail-on-diff] [--limit N]"); return 2
    base = argv[0]
    limit = 1000
    if "--limit" in argv:
        i = argv.index("--limit")
        try:
            limit = int(argv[i + 1])
        except (IndexError, ValueError):
            print("--limit needs an integer"); return 2
    llms, dup = parse_llms(fetch_llms(base), base)
    mapped = map_urls(base, limit=limit)
    report = diff(mapped, llms, dup)
    if len(mapped) >= limit:
        report["warning"] = [f"Map result hit the {limit}-link limit and may be partial; rerun with a higher --limit."]
    if "--json" in argv:
        print(json.dumps(report, indent=2))
    else:
        for k, v in report.items():
            print(f"## {k} ({len(v)})")
            for u in v: print(f"- {u}")
    if "--fail-on-diff" in argv and any(report[k] for k in ("missing_from_llms", "stale_in_llms", "duplicates")):
        return 1
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
