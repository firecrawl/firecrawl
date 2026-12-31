"""Check a site's /llms.txt against URLs discovered via Firecrawl Map."""
import json, os, re, sys, urllib.request
from urllib.parse import urlparse, urlunparse

LINK_RE = re.compile(r"\[[^\]]*\]\((https?://[^)\s]+)\)")

def normalize(url: str) -> str:
    p = urlparse(url.strip())
    host = p.netloc.lower()
    if host.startswith("www."):
        host = host[4:]
    path = p.path.rstrip("/") or "/"
    return urlunparse(("https", host, path, "", "", ""))

def parse_llms(text: str):
    urls = [normalize(u) for u in LINK_RE.findall(text)]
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
    with urllib.request.urlopen(base.rstrip("/") + "/llms.txt", timeout=30) as r:
        return r.read().decode("utf-8", "replace")

def map_urls(base: str, limit: int = 1000):
    from firecrawl import FirecrawlApp  # pip install firecrawl-py
    app = FirecrawlApp(api_key=os.environ["FIRECRAWL_API_KEY"])
    result = app.map_url(base, limit=limit)
    links = getattr(result, "links", None) or result.get("links", [])
    return [getattr(x, "url", x) if not isinstance(x, dict) else x["url"] for x in links]

def main(argv=None):
    argv = argv or sys.argv[1:]
    if not argv:
        print("usage: checker.py <base-url> [--json] [--fail-on-diff]"); return 2
    base = argv[0]
    llms, dup = parse_llms(fetch_llms(base))
    report = diff(map_urls(base), llms, dup)
    if "--json" in argv:
        print(json.dumps(report, indent=2))
    else:
        for k, v in report.items():
            print(f"## {k} ({len(v)})")
            for u in v: print(f"- {u}")
    if "--fail-on-diff" in argv and any(report.values()):
        return 1
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
