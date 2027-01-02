# Help-center FAQ pages to a validated Q&A JSONL dataset

This example turns a help center or FAQ site into a clean Q&A dataset with
Firecrawl. It maps the help-center URL, batch-scrapes the discovered pages with
a structured extraction schema, validates every question/answer pair, removes
duplicate questions and writes `qa_dataset.jsonl` plus a short validation
report.

The pipeline has four steps:

1. **Map** the help-center URL for page links (configurable page limit). Asset
   links such as images and PDFs are skipped.
2. **Batch scrape** those pages with a JSON schema asking for `pairs` of
   `question` and `answer`.
3. **Validate** every pair: non-empty text, minimum question and answer
   lengths, and the source page URL attached. Every pair keeps the page it came
   from for audit.
4. **Deduplicate** by a normalized question hash (case, whitespace and
   trailing punctuation ignored) and count what was kept, rejected and skipped
   as a duplicate.

No separate LLM API key is required: the pairs come from the pages through
Firecrawl's structured extraction.

## Setup

```bash
cd examples/faq_qa_dataset
pip install -r requirements.txt
export FIRECRAWL_API_KEY=fc-YOUR-KEY
```

## Use

```bash
# Live run against a help center
python faq_qa_dataset.py --url https://help.example.com --limit 10

# Offline run with the bundled sample pages: no API key, no credits
python faq_qa_dataset.py --mock
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--url` | required (unless `--mock`) | Help-center URL to map and scrape |
| `--limit` | `10` | Maximum pages to map and scrape |
| `--output` | `qa_dataset.jsonl` | Where to write the Q&A rows |
| `--report` | `validation_report.json` | Where to write the validation report |
| `--min-question-chars` | `8` | Shortest question to keep |
| `--min-answer-chars` | `20` | Shortest answer to keep |
| `--mock` | off | Use `sample_pages.json` instead of the Firecrawl API |

Exit codes: `0` the pipeline ran, `2` bad arguments, a missing API key or a
Firecrawl error.

Each output line is one JSON object:

```json
{"question": "How do I update my payment method?", "answer": "Open Settings > Billing, choose Update payment method, and save the new card.", "source_url": "https://example.com/help/billing"}
```

The validation report is JSON with the counts:

```json
{
  "duplicates": 3,
  "kept": 4,
  "pages_mapped": 3,
  "pages_scraped": 3,
  "pages_without_pairs": 0,
  "pairs_extracted": 9,
  "rejected": 2,
  "rejection_reasons": {
    "empty_answer": 1,
    "question_too_short": 1
  }
}
```

### Sample output

Running `python faq_qa_dataset.py --mock` prints:

```text
pages: 3 mapped, 3 scraped, 0 without Q&A pairs
pairs: 9 extracted, 4 kept, 2 rejected, 3 duplicates
rejections: empty_answer=1, question_too_short=1
wrote 4 rows to qa_dataset.jsonl
wrote report to validation_report.json
```

The mock run goes through the same Map, batch-scrape and validation path as a
live run, using the pages in `sample_pages.json`. It covers a duplicate
question on the same page, a case-insensitive duplicate across pages, a
question that is too short and an empty answer.

## Validation rules

A pair is rejected when:

- the question or answer is missing, not a string or empty after trimming;
- the question is shorter than `--min-question-chars` or the answer is shorter
  than `--min-answer-chars`;
- the page URL is missing or not `http(s)`.

A pair is a duplicate when a normalized question (lowercased, whitespace
collapsed, trailing `? . ! : ;` removed) has the same SHA-256 hash as an
earlier kept pair. The first occurrence wins and keeps its source URL.

Pages where extraction returned no `pairs` list are counted in
`pages_without_pairs`; they are not treated as errors.

## Tests

```bash
cd examples/faq_qa_dataset
python -m unittest -v test_faq_qa_dataset
```

The tests are offline: the Firecrawl client is faked and the mock mode reads
the bundled sample pages, so no key, no network and no credits are needed.

## Respecting site terms and robots

Use this on help centers you are allowed to access, respect the site's terms
of service and `robots.txt`, and keep `--limit` small. One Map call and one
batch scrape per run is usually enough; do not point it at a site you do not
own or have permission to use.

## Limitations

- Map only discovers pages it can reach publicly; pages behind a login or
  blocked by `robots.txt` will not appear.
- The structured extraction asks for `pairs` from page content. A page without
  a clear FAQ format may return none, and the schema is intentionally simple.
- Deduplication is exact after normalization, so paraphrased questions are
  kept as separate rows.
