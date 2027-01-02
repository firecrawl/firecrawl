# Firecrawl Python SDK

[English](README.md) | বাংলা

Firecrawl হলো আপনার agent-দের আরও স্মার্ট করে তোলার জ্ঞান-অবকাঠামো। Agent-দের ওয়েবের সঙ্গে জুড়ে দেয়, Alexandria-র সঙ্গেও: বাকি সবকিছুর জন্য আমাদের লাইব্রেরি ওটা। ওয়েবে agent সার্চ করতে পারে, যেকোনো পেজ পড়তে পারে, সেটার ওপর কাজও করতে পারে। Alexandria-তে কোম্পানির ফাইলিং, আদালতের রেকর্ড, গবেষণাপত্রের মতো জিনিসের জন্য data provider-দের call করে, উত্তরটা আসে সরাসরি মূল উৎস থেকেই। Account একটাই, key-ও একটাই, আর আগে থেকে যেসব টুল ব্যবহার করছেন সেগুলোতেই চলে।

এটি Python SDK। এই SDK দিয়ে ওয়েবে সার্চ, scrape, parse, crawl, map আর interact করা যায়, Agent ও Monitor job চালানো যায়, আর বাকি সবকিছুর লাইব্রেরি Firecrawl Alexandria-কে call-ও করা যায় (নিচে [Alexandria](#alexandria) দেখুন)।

## ইনস্টলেশন

pip দিয়েই ইনস্টল করা যাবে:

```bash 
pip install firecrawl
```

## ব্যবহার

1. [firecrawl.dev](https://firecrawl.dev) থেকে একটি API key নিন।
2. key-টা `FIRECRAWL_API_KEY` environment variable হিসেবে set করুন, নাহলে `Firecrawl` class-এ parameter হিসেবে পাঠিয়ে দিন।

SDK-টা দেখতে এমন:

```python 
from firecrawl import Firecrawl
from firecrawl.types import ScrapeOptions

firecrawl = Firecrawl(api_key="fc-YOUR_API_KEY")

# Scrape a website (v2):
data = firecrawl.scrape(
  'https://firecrawl.dev', 
  formats=['markdown', 'html']
)
print(data)

# Crawl a website (v2 waiter):
crawl_status = firecrawl.crawl(
  'https://firecrawl.dev', 
  limit=100, 
  scrape_options=ScrapeOptions(formats=['markdown', 'html'])
)
print(crawl_status)
```

### Request origin

প্রতিটি request-এর সঙ্গে একটা `origin` tag যায়, যাতে বোঝা যায় client-টা কোনটা। client-এর default ঠিক করতে `origin` argument-টা পাঠান। যেসব method নিজে থেকে `origin` argument নেয়, যেমন `interact`, সেখানে call অনুযায়ী এই মান বদলেও দেওয়া যায়।

```python
firecrawl = Firecrawl(api_key="fc-YOUR_API_KEY", origin="python-sdk.my-wrapper@1.0.0")
```

Default tag হলো `python-sdk@<version>`। client যদি কোনো ইনস্টল করা package-এর ভেতরের code থেকে তৈরি হয় (মানে wrapper library), তাহলে default বদলে হয় `python-sdk.<package>@<version>`, যেমন `python-sdk.some-agent@<version>`। Application code, REPL আর notebook-এ plain default-টাই থাকে। এই শনাক্তকরণ client তৈরির সময় একবারই হয়, আর পাঠানো হয় শুধু ইনস্টল করা distribution-এর নামটা, lowercase করে slug হিসেবে sanitize করা অবস্থায়। সবসময় plain default চাইলে `FIRECRAWL_DISABLE_CALLER_ORIGIN=1` set করে রাখুন।

### একটি URL scrape করা

একটা URL scrape করতে `scrape`-ই যথেষ্ট। URL-টা parameter হিসেবে নিয়ে এটি যেসব format চেয়েছেন সেগুলোসহ document return করে।

```python 
# Scrape a website (v2):
scrape_result = firecrawl.scrape('https://firecrawl.dev', formats=['markdown', 'html'])
print(scrape_result)
```

### Video extraction

YouTube আর TikTok-সহ যেসব video URL support করে, সেগুলোতে `video` format ব্যবহার করুন। return করা `video` field-এ extract করা video file-এর signed URL থাকে।

```python
doc = firecrawl.scrape('https://www.youtube.com/watch?v=dQw4w9WgXcQ', formats=['video'])
print(doc.video)
```

### Product extraction

Product page থেকে structured product data (title, price, availability, variants) deterministic ভাবে টেনে আনতে `product` format আছে। LLM-ভিত্তিক `json` format-এর deterministic বিকল্প এটাই।

```python
doc = firecrawl.scrape('https://firecrawl.dev', formats=['product'])
print(doc.product)
```

### Menu extraction

Menu page-এর জন্য `menu` format: merchant, sections, items, prices আর availability-সহ structured menu data deterministic ভাবে পাওয়া যায়। এটাও LLM-ভিত্তিক `json` format-এর deterministic বিকল্প।

```python
doc = firecrawl.scrape('https://example.com/restaurant/menu', formats=['menu'])
print(doc.menu)
```

### আপলোড করা ফাইল parse করা

লোকাল bytes/file (`html`, `pdf`, `docx` ইত্যাদি) multipart form data হিসেবে upload করে parsed document পেতে `parse` ব্যবহার করুন। তবে change tracking বা browser-only option (actions, wait_for, location, mobile, screenshot, branding, audio, video) `parse`-এ চলবে না।

```python
from firecrawl import Firecrawl
from firecrawl.v2.types import ParseOptions

firecrawl = Firecrawl(api_key="fc-YOUR_API_KEY")

doc = firecrawl.parse(
  b"<!DOCTYPE html><html><body><h1>Python Parse</h1></body></html>",
  filename="upload.html",
  content_type="text/html",
  options=ParseOptions(formats=["markdown"]),
)

print(doc.markdown)
```

`parse` কোন কোন file format নেয়, তা `get_parse_formats` call করলেই জানা যাবে (`AsyncFirecrawl`-এও আছে)। প্রতিটি entry-তে `format`, `kind` (`"document"` বা `"image"`), `extensions`, `mime_types` আর `available` থাকে; deployment-এ কোনো format disable থাকলে `available` হবে `False`।

```python
for f in firecrawl.get_parse_formats():
  print(f.format, f.kind, f.extensions, f.mime_types, f.available)
```

### একটি ওয়েবসাইট crawl করা

ওয়েবসাইট crawl করতে `crawl` method-টাই মূল। শুরুর URL-এর সঙ্গে চাইলে বাড়তি parameter-ও দেওয়া যায়; depth, limit, format থেকে শুরু করে আরও অনেক কিছু নিজের মতো ঠিক করে নিতে পারবেন।

```python 
crawl_status = firecrawl.crawl(
  'https://firecrawl.dev', 
  limit=100, 
  scrape_options=ScrapeOptions(formats=['markdown', 'html']),
  poll_interval=30
)
print(crawl_status)
```

ফলাফল হিসেবে আসে একটা `CrawlJob`, যাতে job-এর `id` আর API-র পাঠানো যেকোনো `warning` থাকে। তাই crawl শেষ হয়ে গেলেও job-টা পরে কাজে লাগানো যায়, যেমন `get_crawl_errors(crawl_status.id)` call করে। `timeout`-এর মধ্যে crawl শেষ না হলে SDK `CrawlJobTimeoutError` raise করে। এটি `TimeoutError`-এর subclass, সঙ্গে `job_id` attribute-ও আছে, ফলে পরে job-টার অবস্থা দেখা বা cancel করা দুটোই সম্ভব।

```python
from firecrawl import CrawlJobTimeoutError

try:
  crawl_status = firecrawl.crawl('https://firecrawl.dev', limit=100, timeout=120)
except CrawlJobTimeoutError as e:
  firecrawl.cancel_crawl(e.job_id)
```

`AsyncFirecrawl`-এ `crawl()`-এর জন্য অপেক্ষা থামানো যায় `Task.cancel()`, `asyncio.timeout` বা `asyncio.wait_for` দিয়ে। crawl-এর job id ততক্ষণে তৈরি হয়ে গেলে SDK সেটার জন্য best-effort cancel পাঠিয়ে দেয়। কিন্তু `start_crawl` id return করার আগেই cancellation এলে SDK কোনো cancel পাঠায় না, crawl চলতেই থাকতে পারে। `Task.cancel()` দিয়ে থামালে exception হবে `asyncio.CancelledError`; `asyncio.timeout` আর `asyncio.wait_for`-এর ক্ষেত্রে `TimeoutError`। অপেক্ষা থামানোর পরও crawl চালু রাখতে চাইলে `start_crawl` আর `wait_crawl` জুটি ব্যবহার করুন।

### Async crawl

<Tip>Async operation খুঁজছেন? নিচে [Async Class](#async-class) section-টা দেখুন।</Tip>

crawl-কে async ভাবে queue-তে ফেলতে `start_crawl`। এটি crawl-এর `ID` return করে, সেটা দিয়েই পরে job-টার status check করা যায়।

```python 
crawl_job = firecrawl.start_crawl(
  'https://firecrawl.dev', 
  limit=100, 
  scrape_options=ScrapeOptions(formats=['markdown', 'html']),
)
print(crawl_job)
```

### Crawl-এর status দেখা

Crawl job-এর status জানতে `get_crawl_status`-এ job ID-টা পাঠান, বর্তমান status return আসবে।

```python 
crawl_status = firecrawl.get_crawl_status("<crawl_id>")
print(crawl_status)
```

### Manual pagination (v2)

আরও data বাকি থাকলে crawl আর batch scrape-এর status response-এ `next` URL থাকতে পারে। SDK নিজে থেকেই auto-paginate করে, তবে page ধরে ধরে নিজে এগোতে চাইলে auto-pagination বন্ধ করে opaque `next` URL-টা (ভেতরের গঠন না বুঝে, হুবহু যেমন আছে তেমনই) SDK-কে ফেরত পাঠান।

```python
from firecrawl.v2.types import PaginationConfig

# Crawl: fetch one page at a time
crawl_job = firecrawl.start_crawl("https://firecrawl.dev", limit=100)
status = firecrawl.get_crawl_status(
  crawl_job.id,
  pagination_config=PaginationConfig(auto_paginate=False),
)
if status.next:
  page2 = firecrawl.get_crawl_status_page(status.next)

# Batch scrape: fetch one page at a time
batch_job = firecrawl.start_batch_scrape(["https://firecrawl.dev"])
status = firecrawl.get_batch_scrape_status(
  batch_job.id,
  pagination_config=PaginationConfig(auto_paginate=False),
)
if status.next:
  page2 = firecrawl.get_batch_scrape_status_page(status.next)
```

### Crawl বাতিল করা

Async crawl job cancel করতে `cancel_crawl`-এ job ID-টা দিন; cancel-এর status return আসবে। crawl আগেই শেষ হয়ে গিয়ে থাকলে return হবে `False`।

```python 
cancel_crawl = firecrawl.cancel_crawl(id)
print(cancel_crawl)
```

### ওয়েবসাইট map করা

কোনো ওয়েবসাইটের URL-এর তালিকা বানাতে `map` ব্যবহার করুন। sitemap ব্যবহার হবে কিনা, subdomain ধরা হবে কিনা, এসব option দিয়ে mapping-টা নিজের মতো সাজানো যায়।

```python 
# Map a website (v2):
map_result = firecrawl.map('https://firecrawl.dev')
print(map_result)
```

### সার্চ

ওয়েব সার্চের জন্য `search`, চাইলে একই call-এ result-গুলো scrape-ও করে নেওয়া যায়।

```python
# Search the web (v2):
results = firecrawl.search("what is retrieval augmented generation?", limit=5)
for result in results.web or []:
    print(result.url, "-", result.title)

# Scrape every result as part of the search:
results = firecrawl.search(
    "firecrawl changelog",
    limit=3,
    scrape_options={"formats": ["markdown"]},
)
```

Result আসে উৎস অনুযায়ী ভাগ হয়ে: `.web`, `.news` আর `.images`। Developer আর gov category-র result থাকে `.web`-এর ভেতরেই।

সার্চটা নির্দিষ্ট ধরনের site-এর মধ্যে আটকে রাখতে `categories` দিন:

```python
results = firecrawl.search("nanopore basecalling accuracy", categories=["research"])
```

> **`categories=["research"]` একটা ওয়েবসাইট filter, paper index নয়।** সাধারণ ওয়েব সার্চটাকে এটি মোটামুটি 14টা academic domain-এর (arxiv.org, pubmed.ncbi.nlm.nih.gov, nature.com, biorxiv.org, ...) মধ্যে সীমাবদ্ধ রাখে, আর return করে ওয়েব page-এর result-ই। Paper নিজে সার্চ করতে হলে নিচের `search_papers` দেখুন।

### ডেভেলপার সার্চ

Public repository, GitHub issue, merge হওয়া pull request, README আর code documentation, সবই এখানে সার্চ করা যায়। research index-এর GitHub সার্চের জায়গায় এটাই এসেছে; ওই সার্চটা 2026-11-03-এর পর সরিয়ে দেওয়া হয়েছে।

আলাদা developer index-টা, তার পুরো filter আর response contract-সহ, পেতে `developer_search` ব্যবহার করুন। সাধারণ `search(categories=["developer"])` description হিসেবে শুধু প্রথম passage-টাই দেয়, এই filter-গুলোও নেয় না।

```python
evidence = firecrawl.developer_search(
    "configure retry backoff",
    repos=["firecrawl/firecrawl"],
    types=["issue", "pull_request", "readme"],
    passages=3,
    language="TypeScript",
    license="MIT",
)

for result in evidence.results:
    # Result kind is the id prefix; the API intentionally omits a type field.
    print(result.id, result.license)
    for passage in result.passages:
        print(passage.text, passage.citation_url)
print(evidence.repos)  # indexed-status echoes for requested repos
```

`developer_search`-এ `sources`, `topic`, `min_stars`, `max_stars`, `archived`, `fork` আর `skills="only"`-ও চলে। `repos` আর `sources` দুটোই দিলে GitHub-ভিত্তিক আর documentation result OR করে মিলিয়ে দেওয়া হয়।

### সরকারি সার্চ

`gov_search` দিয়ে Firecrawl Government Index সার্চ করা যায়: মার্কিন যুক্তরাষ্ট্রের federal, state ও local সরকারি উৎসের আইন আর বিধিবিধানের মূল উপাদান, যার মধ্যে statute, regulation, code, আদালতের মতামত আর অন্যান্য সরকারি প্রকাশনা আছে। Result-এর আকার সাধারণ web result-এর মতোই। সাধারণ `search("food labeling requirements", categories=["gov"])` index-এর result `.web`-এর ভেতরে দেয়; `developer`-এর মতোই `gov` category অন্য category-র সঙ্গে মেশানো যায় না।

```python
law = firecrawl.gov_search("food labeling requirements", k=5)

for result in law.data.web:
    print(result.position, result.title, result.url)

# State supreme court opinions that cite a federal statute:
cases = firecrawl.gov_search(
    "qualified immunity",
    court_type="state-supreme",
    cites="42 U.S.C. § 1983",
)
```

Filter সবই optional, আর AND দিয়ে যুক্ত হয়: `jurisdiction` (federal-এর জন্য `"us"`, অথবা `"us-"`-এর সঙ্গে দুই অক্ষরের state বা territory code, যেমন `"us-ca"`), `court` (CourtListener-এর court id, যেমন `"scotus"` বা `"ca9"`), `court_type`, `cites` (একটা লিখিত citation বা citation id, যেমন `"us:usc:42:1983"`) আর `domain` (একটা site, যেমন `"irs.gov"`)। Filter শুধু সেসব page-ই রাখে যেগুলোকে index label করেছে, তাই filter করা সার্চে প্রাসঙ্গিক page বাদ পড়তেই পারে, আর result না পাওয়া মানেই যে কিছু নেই তা নয়। court label সবচেয়ে সম্পূর্ণ federal court আর case-law collection-এর ক্ষেত্রে।

### গবেষণা / paper সার্চ

`search_papers` দিয়ে Firecrawl-এর research paper index সার্চ করুন: প্রায় 43M paper abstract, যার মোটামুটি 90% biomedical আর life science নিয়ে (PubMed, bioRxiv, medRxiv), সঙ্গে physics, mathematics আর computer science-এর জন্য arXiv।

```python
# Search the paper index (semantic search over abstracts):
papers = firecrawl.search_papers(
    "CRISPR base editing off-target effects in primary human T cells",
    k=10,
)
for paper in papers["results"]:
    print(paper["primaryId"], "-", paper["title"])

# Inspect one paper's metadata (accepts pmid:, pmcid:, doi: or arxiv: ids):
paper = firecrawl.inspect_paper("pmid:<id>")

# Read the passages inside a paper that answer a specific question:
passages = firecrawl.read_paper(
    "pmid:<id>",
    "what was the primary endpoint and the reported hazard ratio?",
    k=4,
)

# Expand along the citation graph, re-ranked for your stated intent:
related = firecrawl.related_papers(
    "pmid:<id>",
    intent="replication attempts in larger cohorts",
    k=20,
)

# Look up a protein's UniProt location, function and GO terms. Cited papers
# come back as pmid: ids that inspect_paper accepts. Print `notice` with the
# results. It is UniProt's CC BY 4.0 credit.
protein = firecrawl.lookup_protein("RPUSD3", organism="9606")
if protein["match"] == "found":
    print(protein["protein"]["subcellularLocation"][0]["text"])
print(protein["notice"])
```

> **Response key-গুলো camelCase।** SDK-র বাকি অংশের থেকে আলাদা, research method-গুলো raw JSON body-টাই `dict` হিসেবে return করে; typed model-এ parse-ও হয় না, snake_case-এ বদলানোও হয় না। তাই `paperId`, `primaryId`, `createdDate`, `articleRank`, `poolSize` জাতীয় key-ই দেখবেন।

ওপরের প্রতিটি method `AsyncFirecrawl`-এও একই নামে পাবেন।

### Scrape-এর সঙ্গে যুক্ত interactive browsing (v2)

Replay করা browser context-এ interact চালিয়ে যেতে scrape job ID-টা লাগবে:

```python
doc = firecrawl.scrape(
  "https://example.com",
  actions=[{"type": "click", "selector": "a[href='/pricing']"}],
)

scrape_job_id = doc.metadata_typed.scrape_id
if not scrape_job_id:
  raise RuntimeError("Missing scrape job id")

run = firecrawl.interact(
  scrape_job_id,
  code="print(await page.url())",
  language="python",
  timeout=60,
)
print(run.stdout)

firecrawl.stop_interaction(scrape_job_id)
```

{/* ### Extracting Structured Data from Websites

  To extract structured data from websites, use the `extract` method. It takes the URLs to extract data from, a prompt, and a schema as arguments. The schema is a Pydantic model that defines the structure of the extracted data.

  <ExtractPythonShort /> */}

### WebSocket দিয়ে ওয়েবসাইট crawl করা

WebSocket দিয়ে crawl করতে চাইলে `crawl_url_and_watch` method আছে। শুরুর URL-এর সঙ্গে optional parameter-ও নেয় এটি। `params` argument দিয়ে crawl job-এর বাড়তি option ঠিক করা যায়, যেমন সর্বোচ্চ কতগুলো page crawl হবে, কোন domain চলবে, output format কী হবে।

```python 
# inside an async function...
nest_asyncio.apply()

# Define event handlers
def on_document(detail):
    print("DOC", detail)

def on_error(detail):
    print("ERR", detail['error'])

def on_done(detail):
    print("DONE", detail['status'])

    # Function to start the crawl and watch process
async def start_crawl_and_watch():
    # Initiate the crawl job and get the watcher
    watcher = app.crawl_url_and_watch('firecrawl.dev', exclude_paths=['blog/*'], limit=5)

    # Add event listeners
    watcher.add_event_listener("document", on_document)
    watcher.add_event_listener("error", on_error)
    watcher.add_event_listener("done", on_done)

    # Start the watcher
    await watcher.connect()

# Run the event loop
await start_crawl_and_watch()
```

## Error handling

API error-গুলো SDK নিজেই সামলায় আর মানানসই exception raise করে, বিস্তারিত error message-সহ।

## Async Class

Async কাজের জন্য `AsyncFirecrawl` class। method-গুলো `Firecrawl`-এর মতোই, শুধু `await` করতে হয়।

```python 
from firecrawl import AsyncFirecrawl

firecrawl = AsyncFirecrawl(api_key="YOUR_API_KEY")

# Async Scrape (v2)
async def example_scrape():
  scrape_result = await firecrawl.scrape(url="https://example.com")
  print(scrape_result)

# Async Parse (v2)
async def example_parse():
  parse_result = await firecrawl.parse(
    b"<!DOCTYPE html><html><body><h1>Async Parse</h1></body></html>",
    filename="upload.html",
    content_type="text/html",
  )
  print(parse_result)

# Async Crawl (v2)
async def example_crawl():
  crawl_result = await firecrawl.crawl(url="https://example.com")
  print(crawl_result)
```

## v1-এর সঙ্গে সামঞ্জস্য

Legacy code path-এর জন্য v1 এখনও আছে `firecrawl.v1`-এর নিচে, আগের মূল method নামগুলোসহ।

```python
from firecrawl import Firecrawl

firecrawl = Firecrawl(api_key="YOUR_API_KEY")

# v1 methods (feature‑frozen)
doc_v1 = firecrawl.v1.scrape_url('https://firecrawl.dev', formats=['markdown', 'html'])
crawl_v1 = firecrawl.v1.crawl_url('https://firecrawl.dev', limit=100)
map_v1 = firecrawl.v1.map_url('https://firecrawl.dev')
```

### Alexandria

মানানসই API deployment থাকলে `search()` `tools`-এ পুরো contract-গুলো return করে। `domain_tools=True` দিলে ওই একই তালিকায় domain match-ও যোগ হয়। Find Tools দিয়ে catalogue ধাপে ধাপে বিনামূল্যে খুঁজে দেখা যায়; সার্চের বেলায় query সবসময়ই লাগে।

```python
result = firecrawl.search("podcast conversations about AI agents",
                         sources=["web", "alexandria"], domain_tools=True, limit=2)
print(result.tools[0].options)

catalogue = firecrawl.find_tools(providers=["particle"], limit=2)
if catalogue.items and catalogue.items[0].get("next"):
    details = firecrawl.scrape(alexandria=catalogue.items[0]["next"])
    for item in details.alexandria:
        if item.error:
            print(f"Lookup failed: {item.error.message}")
        else:
            print(item.data)
```

বেছে নেওয়া tool চালাতে `scrape(alexandria={"provider": ..., "capability": ..., "options": ...})` ব্যবহার করুন, অথবা সর্বোচ্চ 10টা call-এর তালিকা পাঠান। `data` ব্যবহারের আগে প্রতিটি item-এর `error` দেখে নিন। Result আর execution exception দুটোতেই `request_id` থাকে; retry-র সময় হুবহু একই payload-এর সঙ্গে সেটাই আবার ব্যবহার করুন, automatic retry-তেও সেটি থেকে যায়। একই method `AsyncFirecrawl`-এ `await` দিয়েও চলবে।

প্রতিটি Alexandria call-এর result-এর সঙ্গে opaque `feedback_token` থাকতে পারে, যেটা 24 ঘণ্টা বৈধ। zero data retention চালু থাকলে token থাকে না। একটা session-এর call-গুলোর token `alexandria_feedback`-এ পাঠান: `tokens` (সর্বোচ্চ 20টা, সবচেয়ে নতুনটা শেষে) session-এর `rating`-এর মধ্যে পড়ে, আর `call_ratings` (সর্বোচ্চ 20টা) দিয়ে আলাদা আলাদা call-এ rating দেওয়া যায়। কিছু token verification-এ আটকে গেলে response-এ `rejected_tokens` আসবে।

```python
from firecrawl import collect_feedback_tokens

scraped = firecrawl.scrape(alexandria={
    "provider": "particle",
    "capability": "podcasts/episodes/search",
    "options": {"semantic_search": "AI agents"},
})
first_token = scraped.alexandria[0].feedback_token
response = firecrawl.alexandria_feedback({
    "rating": "partial",
    "requested_website": {"url": "https://example.com", "requested_functionality": "Find episodes"},
    "rationale": "Found the episodes but the dates were missing",
    "tokens": collect_feedback_tokens(scraped.alexandria),
    "call_ratings": [{"token": first_token, "rating": "bad"}] if first_token else None,
})
print(response.rejected_tokens or 0)
```
