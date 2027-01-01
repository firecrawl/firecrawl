# Java SDK examples

Five small, runnable programs — one per endpoint a new user reaches for first.
Each one reads `FIRECRAWL_API_KEY` from the environment, handles SDK errors
explicitly, and prints something you can read in a terminal.

| Example | Endpoint | What it shows |
| --- | --- | --- |
| `ScrapeExample` | `scrape` | one URL → Markdown, main content only |
| `CrawlExample` | `startCrawl` + `getCrawlStatus` | start a job, poll it yourself, print the pages |
| `MapExample` | `map` | discover URLs without scraping them |
| `SearchExample` | `search` | web results for a query |
| `BatchScrapeExample` | `startBatchScrape` + `getBatchScrapeStatus` | short URL list, polled to completion |

## Setup

```bash
export FIRECRAWL_API_KEY=fc-your-api-key
```

The key is also picked up from the `firecrawl.apiKey` system property. With the
Gradle task above, pass it as a project property - Gradle's own `-D` does not
reach the forked JVM:

```bash
./gradlew runExample -Pexample=ScrapeExample -Pfirecrawl.apiKey=fc-your-api-key
```

## Run

From `apps/java-sdk`:

```bash
./gradlew runExample -Pexample=ScrapeExample -Pargs="https://example.com"
./gradlew runExample -Pexample=CrawlExample -Pargs="https://docs.firecrawl.dev"
./gradlew runExample -Pexample=MapExample
./gradlew runExample -Pexample=SearchExample -Pargs="firecrawl java sdk"
./gradlew runExample -Pexample=BatchScrapeExample
```

The arguments after the example name are passed straight to `main`.

## Compile only

`./gradlew compileExamplesJava`, and `./gradlew check` compiles them too, so the
examples cannot rot silently when the SDK API changes.

## Reading the output

`ScrapeExample`, given `https://example.com`:

```
=== Scrape https://example.com ===
title:    Example Domain
markdown: 214 chars

Example Domain This domain is for use in illustrative examples in documents. ...
```

`CrawlExample` prints one line per poll, so a slow crawl looks like progress
rather than a hang:

```
=== Crawl https://docs.firecrawl.dev ===
job: 8f14e45f-ceea-467f-a1b0-1d4c2f3b5a11
  poll  1: status=scraping completed=3/10
  poll  2: status=completed completed=10/10
pages: 10
  - https://docs.firecrawl.dev/introduction
  ...
```

## Errors

Every example exits with a non-zero status and a one-line reason instead of a
stack trace:

| Exit | Meaning |
| --- | --- |
| `1` | any other `FirecrawlException` (including a failed or cancelled job) |
| `2` | `AuthenticationException` — key missing or rejected |
| `3` | `RateLimitException` — slow down or lower `maxConcurrency` |
| `4` | `JobTimeoutException` — the job is still running, poll again |

```bash
$ ./gradlew runExample -Pexample=ScrapeExample
=== Scrape https://example.com ===
No API key found.
  export FIRECRAWL_API_KEY=fc-your-api-key
  (or pass -Pfirecrawl.apiKey=fc-... to Gradle, which forwards it to the JVM)
```

## Where these live

`examples/src/main/java/com/firecrawl/examples/`, compiled through a dedicated
`examples` source set in `build.gradle.kts` so the published jar never contains
them.
