# /llms.txt consistency checker

`/llms.txt` is how a documentation site tells an assistant which pages matter. It
goes stale the moment someone adds a page and forgets the file, or moves a page
and leaves the old link behind. This example compares a site's `/llms.txt`
against the URLs Firecrawl Map actually finds, and reports both directions.

It reports three things:

1. **Missing from `/llms.txt`**: pages Map reached that the file never mentions.
2. **Listed but not found by Map**: entries pointing at pages Map cannot reach,
   which usually means the page moved or was deleted.
3. **Listed more than once**: the same page linked twice, often with and without
   a trailing slash.

Output is a Markdown summary for a human, or JSON for a script, and the exit code
can fail a CI job so a stale file cannot ship.

## Setup

```bash
cd examples/llms_txt_checker
pip install -r requirements.txt
export FIRECRAWL_API_KEY=fc-YOUR-KEY
```

## Use

```bash
# Markdown summary on stdout
python llms_txt_checker.py --base-url https://docs.example.com

# JSON, written to a file
python llms_txt_checker.py --base-url https://docs.example.com --format json --out report.json

# Only the guides section, and fail the build when anything is inconsistent
python llms_txt_checker.py --base-url https://docs.example.com \
  --include-path /guides --fail-on any
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--base-url` | required | Site root; the file is read from `<scheme>://<host>/llms.txt` |
| `--llms-url` | `<base-url>/llms.txt` | Read the file from somewhere else |
| `--limit` | `5000` | Maximum URLs to ask Map for |
| `--include-path` | all | Only report URLs under this path prefix; repeatable |
| `--format` | `md` | `md` or `json` |
| `--out` | stdout | Write the report to a file |
| `--fail-on` | `none` | `missing`, `stale`, `any`: exit 1 when that category is non-empty |
| `--timeout` | `30` | Seconds to wait for the file |

Exit codes: `0` consistent (or the chosen category is empty), `1` inconsistent
per `--fail-on`, `2` the check could not run.

### In CI

```yaml
- name: Check /llms.txt
  env:
    FIRECRAWL_API_KEY: ${{ secrets.FIRECRAWL_API_KEY }}
  run: python examples/llms_txt_checker/llms_txt_checker.py --base-url https://docs.example.com --fail-on any
```

## Sample output

```markdown
# /llms.txt check for https://docs.example.com

Map returned 214 URL(s); `https://docs.example.com/llms.txt` lists 209 entr(y/ies).

## Missing from /llms.txt (6)

- https://docs.example.com/changelog
- https://docs.example.com/guides/webhooks
...

## Listed but not found by Map (0)

None: every listed URL is still reachable by Map.

## Listed more than once (1)

- https://docs.example.com/api (lines 12, 40)
```

## How two links are decided to be the same page

Map and `/llms.txt` rarely spell a URL the same way, so both sides are reduced to
a key before comparing. The key drops the scheme (`http` and `https` compare
equal), a leading `www.`, the query string, the fragment, a default port and a
trailing slash. The path keeps its case, because servers can be case-sensitive
about it. The report prints each URL as its own side spelled it, so you can find
it in the file.

## Tests

```bash
cd examples/llms_txt_checker
python -m unittest -v test_llms_txt_checker
```

The tests are offline: the Map client and the file fetch are both fakes, so no
key, no network and no credits are needed. They cover URL normalisation, parsing
(including fenced code blocks, link titles and duplicates), the three diff
categories, the HTTP outcomes (missing file, error status, oversized body) and
the CLI's output formats and exit codes.

## Limitations

- Map returns what it can reach, so a page behind a login, a paywall or `robots.txt`
  will look missing even when `/llms.txt` lists it correctly. Read the
  "listed but not found" section with that in mind.
- `--include-path` filters both sides of the report after the Map call, so it
  does not reduce the credits that call spends. Lower `--limit` to spend less.
- `/llms.txt` is a convention, not a standard: some sites publish it at another
  path (use `--llms-url`) and some publish `llms-full.txt` instead.
- One Map call per run, no crawling: this checks whether the file matches the
  site, it does not read the pages.
- Respect the site's terms and `robots.txt`, and keep runs infrequent: this
  fetches one small text file and makes one API call.
