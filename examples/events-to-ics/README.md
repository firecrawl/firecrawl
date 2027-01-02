# Events Page to .ics Calendar

This example turns an events page into an `events.ics` file you can import into Google Calendar or Apple Calendar. It uses Firecrawl's JSON extraction format to read the events, then writes a valid iCalendar file with UTC timestamps, proper text escaping, stable UIDs, and a short summary of any events it skipped.

## Prerequisites

- Node.js 18 or newer
- A Firecrawl API key

## Setup

```bash
npm install
export FIRECRAWL_API_KEY=fc-YOUR_API_KEY
```

## Run

```bash
npm start -- https://example.com/events --tz America/Los_Angeles
```

Options:

- `--tz <iana-timezone>`: time zone used for events whose page lists local times without an offset. Defaults to `UTC`.
- `--pages <n>`: use `map` to follow up to `n` listing pages on the same site. The value is capped at 10 to keep credit use bounded. Defaults to `1`.
- `--out <file>`: output file path. Defaults to `events.ics`.

Example with listing pages:

```bash
npm start -- https://example.com/events --tz Europe/Berlin --pages 3 --out community.ics
```

## Sample output

```text
Scraped 2 page(s).
Wrote 3 event(s) to events.ics.
Skipped 1 event(s) with missing or ambiguous dates:
- Weekly Open Mic: start: date has no time of day
```

Generated calendar:

```ics
BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Firecrawl//events-to-ics//EN
CALSCALE:GREGORIAN
BEGIN:VEVENT
UID:9f4a1c0d6e2b7a8c5d3e1f20@events-to-ics
DTSTAMP:20261230T000000Z
DTSTART:20260714T220000Z
DTEND:20260715T000000Z
SUMMARY:Design\, Build\; Ship
LOCATION:Room 1\, Floor 2
DESCRIPTION:Line one\nLine two
URL:https://example.com/events/1
END:VEVENT
END:VCALENDAR
```

Events with missing dates, date-only values, unparseable strings, or ambiguous local times around daylight saving changes are skipped rather than guessed. Re-running the example produces the same UIDs for unchanged events, so re-importing an updated file does not create duplicates.

## Tests

The iCalendar tests run offline and do not need an API key:

```bash
npm test
npm run typecheck
```

## Respect site terms

Only point this example at pages you are allowed to access. Respect the site's terms of service and `robots.txt`, and keep `--pages` small so you don't make unnecessary requests.
