# Job posting normalizer

Scrape job postings from Greenhouse, Lever, Ashby, Workday, or any careers page into
one schema: title, company, locations, work arrangement, employment type, pay,
requirements, nice-to-haves, and apply link.

Every applicant tracking system lays a posting out differently. Instead of writing a
parser per board, this example passes one Pydantic schema to Firecrawl's
[JSON format](https://docs.firecrawl.dev/features/llm-extract) and validates what
comes back, so the output has the same shape for every board.

## Run it

Needs Python 3.10+ and a [Firecrawl API key](https://www.firecrawl.dev/app/api-keys).

```bash
pip install -r requirements.txt
export FIRECRAWL_API_KEY=fc-...
python job_posting_normalizer.py \
  https://job-boards.greenhouse.io/<company>/jobs/<id> \
  https://jobs.lever.co/<company>/<id> \
  https://jobs.ashbyhq.com/<company>/<id> \
  --out postings.jsonl
```

Each line of `postings.jsonl` is one posting:

```json
{"url": "...", "ats": "greenhouse", "title": "...", "company": "...",
 "locations": ["..."], "remote": "hybrid", "employment_type": "Internship",
 "pay": {"min": 18, "max": 22, "currency": "USD", "period": "hour"},
 "requirements": ["..."], "nice_to_haves": ["..."], "apply_url": "..."}
```

## Notes

- The prompt asks the model to leave `pay` and other missing fields empty unless the
  posting states them, rather than guess. The output isn't checked against the page;
  Pydantic only rejects output that doesn't fit the schema.
- `only_main_content=False` keeps sidebars, where many boards put pay and location.
- `wait_for=2000` gives JavaScript-rendered boards (Ashby, Workday) time to load.
- One bad page doesn't stop the run: it's reported on stderr and the script exits
  non-zero at the end.
