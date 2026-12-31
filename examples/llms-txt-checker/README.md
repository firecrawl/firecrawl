# llms.txt consistency checker

Checks whether a documentation site's `/llms.txt` matches the URLs Firecrawl Map discovers.

## Setup
```bash
pip install firecrawl-py
export FIRECRAWL_API_KEY=...
```

## Usage
```bash
python checker.py https://docs.example.com
python checker.py https://docs.example.com --json --fail-on-diff
```

Reports URLs missing from llms.txt, stale URLs in llms.txt, and duplicates.
Respect the target site's terms/robots and rate limits.
