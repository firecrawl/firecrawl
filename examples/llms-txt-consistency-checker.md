# Review llms.txt changes in CI

Use the [Python consistency checker](llms-txt-consistency-checker/README.md)
to review documentation coverage after a deployment. Follow the setup
instructions first. Supply `FIRECRAWL_API_KEY` through your CI secret store
and set `DOCS_URL` to the public documentation base URL.

Run this Bash step from `examples/llms-txt-consistency-checker/`. It prints the
Markdown summary in the job log and keeps the checker's exit code, including
when the CI shell stops on errors.

```bash
status=0
python main.py "$DOCS_URL" --limit 1000 --json-out report.json \
  --fail-on-diff > report.md || status=$?
cat report.md
exit "$status"
```

Configure the job to collect `report.md` and `report.json` even on failure.
Exit code `2` means the check could not complete. Read stderr before using
any artifacts. For exit code `1`, review the findings in this order.

1. **Missing from llms.txt** — Decide which newly discovered pages belong in
   the site's curated index.
2. **Not found by Map** — Check the Map limit, path scope and destination
   before retiring a potentially stale link.
3. **Duplicates** — Inspect the original entries. Query strings and fragments
   may explain why two links refer to the same normalized URL.
