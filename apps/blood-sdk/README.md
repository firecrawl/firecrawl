# Firecrawl Blood SDK

[Firecrawl](https://firecrawl.dev) is the knowledge infrastructure to make your agents smarter. It connects your agents to the web, and to Alexandria, our library of everything else.

This is the SDK for [Blood](https://github.com/anomalyco/blood). Use it to search, scrape, parse, crawl, map and interact with the web, run Agent and Monitor jobs, and call Alexandria, which is available on Firecrawl Cloud. It targets the Firecrawl v2 API.

> [!WARNING]
> **This SDK is experimental, so don't use it in production yet.** Blood is pre-alpha and may break compatibility in any release. Its TLS hasn't been audited, and your API key travels over it. Use a key you can revoke.

## Installation

You need Blood 0.0.22. Add the SDK and Blood's own `http` package to your `package.blood`:

```blood
Package {
    name: "app"
    entry: "app.main"
    toolchain: "0.0.22"
    deps: [
        Dep {
            name: "firecrawl"
            source: .Git { url: "https://github.com/firecrawl/firecrawl.git", tag: "apps/blood-sdk/v0.1.0", path: "apps/blood-sdk" }
            caps: [.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler]
        }
        Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
    ]
    grants: [
        Grant { via: ["http", "schedule"], caps: [.Clock] }
        Grant { via: ["http", "tls"], caps: [.Fs] }
        Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
    ]
}
```

Then run `blood pkg lock`.

## Quick start

Get an API key from the [dashboard](https://www.firecrawl.dev/app/api-keys) and put it in `FIRECRAWL_API_KEY`.

```blood
namespace app

pub fn main() -> u8 {
    provide { http.Client.Host } {
        try {
            let client = firecrawl.Client.from_env()
            let page = client.scrape("https://firecrawl.dev")?
            std.sys.Stdio.eprintln(page.markdown ?? "")
            0
        } catch { e => { std.sys.Stdio.eprintln("$e"); 1 } }
    }
}
```

`provide { http.Client.Host }` gives the program its network, clock and environment, so it belongs in `main`. A helper that takes the client says what it needs instead:

```blood
fn title(client: firecrawl.Client, url: str) -> Option<str> needs { http.Client, std.sys.Clock } fails { firecrawl.Error } {
    let page = client.scrape(url)?
    if page.metadata is .Some(meta) { meta.title() } else { .None }
}
```

## Usage

Options are structs whose fields all have defaults, so write only the ones you want: `.{ limit: .Some(5) }`.

### Scrape

```blood
let page = client.scrape("https://example.com", .{
    formats: [.Markdown, .Links, .Screenshot { full_page: .Some(true) }],
    only_main_content: .Some(false),
    wait_for: .Some(.Selector("h1")),
})?
```

To get data in your own shape, send a JSON Schema and read the result as a struct:

```blood
@derive(std.Json)
struct Company { name: str, mission: Option<str> }

let schema = std.json.Value.parse(r#"{
    "type": "object",
    "properties": { "name": { "type": "string" }, "mission": { "type": "string" } },
    "required": ["name"]
}"#)?
let page = client.scrape("https://firecrawl.dev", .{ formats: [.Json { schema: .Some(schema) }] })?
let company = page.json_as<Company>()?
```

To keep working in the browser that made the scrape, pass its id to `interact`:

```blood
if page.metadata is .Some(meta) && meta.scrape_id() is .Some(id) {
    let run = client.interact(id, "console.log(await page.title())")?
    std.sys.Stdio.eprintln(run.stdout ?? "")
    let _ = client.stop_interaction(id)?
}
```

### Search

```blood
let results = client.search("web scraping in Blood", .{
    limit: .Some(5),
    sources: [.Web, .News],
    scrape_options: .Some(.{ formats: [.Markdown] }),
})?
for hit in results.web {
    std.sys.Stdio.eprintln("${hit.title ?? hit.url}: ${hit.document.markdown ?? ""}")
}
```

### Crawl and batch scrape

`crawl` and `batch_scrape` wait until the job is done and gather every page:

```blood
let job = client.crawl("https://docs.firecrawl.dev", .{ limit: .Some(10) })?
for page in job.documents { std.sys.Stdio.eprintln(page.markdown ?? "") }
for failure in job.errors { std.sys.Stdio.eprintln("${failure.url}: ${failure.error}") }
```

A page that answers with an error such as 404 is still in `documents`, with that status in `metadata`. `errors` lists the pages that couldn't be scraped at all. A job can also end as `failed`, so check `job.is_completed()` if you need all of it.

To do something else in the meantime, start the job and come back to it:

```blood
let started = client.start_batch_scrape(["https://example.com", "https://firecrawl.dev"])?
let job = client.wait_for_batch_scrape(started.id, .{ interval_ms: 5_000, timeout_ms: 600_000 })?
```

### Parse a file

```blood
let file = firecrawl.UploadFile.open("report.pdf")?
let report = client.parse(file, .{ parsers: .Some([.Pdf { max_pages: .Some(5) }]) })?
```

### Agent

```blood
let run = client.agent("Who founded Firecrawl?", .{ effort: .Some(.Low), max_credits: .Some(100) })?
if run.data is .Some(data) { std.sys.Stdio.eprintln("$data") }
```

### Everything else

| To | Call |
| --- | --- |
| List a site's URLs | `map` |
| Check on, wait for or cancel a job | `get_crawl_status`, `wait_for_crawl`, `cancel_crawl`, `get_crawl_errors`, and the same for `batch_scrape` |
| Follow an agent | `start_agent`, `get_agent_status`, `wait_for_agent`, `cancel_agent`, `list_agents`, `get_agent_trace`, `get_agent_snapshot` |
| Watch pages for changes | `create_monitor`, `list_monitors`, `get_monitor`, `update_monitor`, `run_monitor`, `delete_monitor`, `list_monitor_checks`, `get_monitor_check` |
| Drive a browser | `browser`, `browser_execute`, `list_browsers`, `delete_browser` |
| Search papers, proteins and developer sources | `search_papers`, `inspect_paper`, `read_paper`, `related_papers`, `lookup_protein`, `developer_search` |
| Find and run Alexandria tools | `find_tools`, `scrape_alexandria` |
| See which files `parse` reads | `get_parse_formats` |
| See your usage | `get_concurrency`, `get_credit_usage` |

`blood map --sig --docs 'firecrawl.*'` lists every function and type with its documentation.

## Errors

Every call fails with `firecrawl.Error`. Print it with `"$e"`, or match the case you care about:

```blood
let page = try { client.scrape(url)? } catch {
    firecrawl.Error.Api { status: 402, .. } => { std.sys.Stdio.eprintln("out of credits"); return },
    e => fail e,
}
```

| Error | Meaning |
| --- | --- |
| `Api` | The API refused the request or couldn't fulfil it. Has its `status`, `code`, `message` and any `action` you need to take first. |
| `Transport` | No answer arrived, for example because of a timeout. |
| `Decode` | The answer had an unexpected shape. |
| `Invalid` | The arguments can't make a request. Nothing was sent. |
| `JobTimeout` | The job is still running. Wait for its `id` again to pick it up. |
| `Alexandria` | An Alexandria request failed. Repeat it with the same `request_id` so it doesn't run twice. |

`GET` and `DELETE` requests, which read, cancel, stop or delete something, are retried up to `max_retries` times. The default is 3. Requests that start work, such as a scrape, are sent once, so a lost answer never costs you twice.

## Configuration

```blood
let client = firecrawl.Client.with_config(.{
    api_key: "fc-YOUR-API-KEY",
    timeout_ms: 120_000,
    max_retries: 5,
})
```

`Client.new("fc-YOUR-API-KEY")` keeps the defaults. `Client.from_env()` reads `FIRECRAWL_API_KEY` and, if set, `FIRECRAWL_API_URL`.

### Self-hosted Firecrawl

Set `api_url` or `FIRECRAWL_API_URL` to your server. Blood's HTTP client refuses `http://` and private addresses unless you allow them, so for a server like `http://localhost:3002` replace `provide { http.Client.Host }` with:

```blood
let network = http.ClientReactorConfig { allow_http: true, allow_private_ips: true }
provide { std.sys.Host, std.tasks.PoolTasks, http.DnsLookup, http.Client.Reactor(network) } {
    // ...
}
```

## Development

```bash
blood pkg fetch   # download dependencies
blood check       # type-check
blood lint
blood test        # runs against an in-memory HTTP client, so it needs no API key
```

To release, change `VERSION` in `version.blood`. Once that reaches `main`, the publish workflow tags `apps/blood-sdk/v<VERSION>`, which is what `package.blood` files point at.

## License

MIT. See [LICENSE](./LICENSE).
