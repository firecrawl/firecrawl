# Check llms.txt against Firecrawl Map

Find documentation pages missing from `/llms.txt`, listed pages that Map
didn't find, and links repeated under different spellings. The checker reads
the site's root file and calls Map once. It never requests the individual
pages in the report.

## Setup

Use Python 3.11 or later. From the repository root, run the following in Bash.

```bash
cd examples/llms-txt-consistency-checker
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
```

For a live check, set `FIRECRAWL_API_KEY` in your environment. This Bash prompt
keeps the value out of shell history.

```bash
read -rs -p 'Firecrawl API key> ' FIRECRAWL_API_KEY
echo
export FIRECRAWL_API_KEY
```

## Usage

Replace `https://docs.example.org` with a site you have permission to check.
Run these examples separately.

```bash
# Print a Markdown summary for the whole documentation site.
python main.py https://docs.example.org

# Map a subtree and compare only the guide and API sections. Print JSON.
python main.py https://docs.example.org/docs/ --limit 500 \
  --include-pattern '^/docs/(guides|api)(/|$)' --format json

# Produce both reports from one Map call and fail CI on any difference.
python main.py https://docs.example.org --json-out report.json --fail-on-diff > report.md
```

- The base URL sets the host and path for both inputs. A base of `/docs/`
  includes `/docs` and its descendants, excluding `/docs-old`. The file is
  always fetched from `/llms.txt` at the site root.
- `--limit` sets the maximum number of Map results before local filtering.
  It defaults to 1,000 and accepts values from 1 to 100,000.
- `--include-pattern` applies a Python regular expression to each normalized
  path, including its leading slash. Omit it to keep every path in scope.
- `--format` selects `markdown` (default) or `json` on stdout.
  `--json-out PATH` also writes JSON to a file, replacing any existing content.

| Exit code | Meaning |
| --- | --- |
| 0 | Check completed. With `--fail-on-diff`, all three categories are empty. |
| 1 | `--fail-on-diff` was set and at least one category has findings. |
| 2 | Invalid options, missing key, failed fetch or Map call, or file write error. See stderr. |

See [Review llms.txt changes in CI](../llms-txt-consistency-checker.md) for a
workflow that preserves reports on failure.

## Sample output

In the [offline fixture](test_main.py), Map discovers `/docs/api` and
`/docs/start`. The file lists `/docs/old` once and `/docs/start` twice.
Counts in the summary represent distinct normalized URLs. The number next to
a duplicate is its total number of occurrences.

```markdown
# llms.txt consistency check

| Source | Unique URLs in scope |
| --- | ---: |
| Map | 2 |
| llms.txt | 2 |

## Missing from llms.txt (1)

- `https://docs.example.org/docs/api`

## Not found by Map (1)

- `https://docs.example.org/docs/old`

## Duplicates in llms.txt (1)

- `https://docs.example.org/docs/start` (2 occurrences)
```

The same run produces this JSON.

```json
{
  "map_count": 2,
  "llms_txt_count": 2,
  "missing_from_llms_txt": [
    "https://docs.example.org/docs/api"
  ],
  "not_found_by_map": [
    "https://docs.example.org/docs/old"
  ],
  "duplicates": {
    "https://docs.example.org/docs/start": 2
  }
}
```

## Comparison rules and limitations

- The parser reads CommonMark inline links, reference links and angle-bracket
  autolinks. Relative destinations resolve against `/llms.txt`. Images, code
  examples, raw HTML anchors, bare text URLs and non-web schemes are ignored.
- Comparison treats HTTP and HTTPS, a leading `www.`, default ports and
  trailing slashes as equivalent. It drops queries and fragments, lowercases
  hosts and preserves path case. These rules can merge pages when query
  parameters select different versions or languages.
- Reports use normalized HTTPS URLs. Requests use the supplied base URL.
  Other hosts, nonmatching ports and `/llms.txt` itself are excluded.
- A missing Map result is a **potentially stale** entry. Limits, site
  visibility and incomplete discovery can hide valid pages. Check the
  destination before removing a link. A curated file can also omit pages
  intentionally.
- An HTTP error or a `text/html` response for `/llms.txt` stops the check
  before Map. A readable file with no matching links counts as an empty list.
  Check the two counts if a filter returns no results.

Respect the site's terms, `robots.txt` and rate limits, including Firecrawl's
API limits. The example doesn't enforce site policies. Use a narrow scope and
avoid frequent reruns or immediate retries after a rate-limit response.

## Offline tests

After installing the dependencies, run this from the example directory.
The tests mock both network calls and require no live API key.

```bash
python -m unittest -v test_main
```
