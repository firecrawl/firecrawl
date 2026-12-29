import { writeFile } from 'node:fs/promises'
import { Firecrawl } from '@mendable/firecrawl-js'
import {
  buildIcs,
  isValidTimeZone,
  normalizeEvents,
  type RawEvent,
} from './ics.js'

const MAX_PAGES = 10
const DEFAULT_TIME_ZONE = 'UTC'
const DEFAULT_OUTPUT = 'events.ics'

const EVENT_SCHEMA = {
  type: 'object',
  properties: {
    events: {
      type: 'array',
      description: 'Every event listed on the page.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Event title.' },
          start: {
            type: 'string',
            description:
              'Start date and time in ISO 8601 format, including the year and time of day. Example: 2026-07-14T18:00:00.',
          },
          end: {
            type: 'string',
            description:
              'End date and time in ISO 8601 format, if the page lists one. Use the same format as start.',
          },
          location: {
            type: 'string',
            description: 'Venue or address, if the page lists one.',
          },
          description: {
            type: 'string',
            description: 'Short event description, if the page lists one.',
          },
          url: {
            type: 'string',
            description: 'Link to the event details, if the page lists one.',
          },
        },
        required: ['title', 'start'],
      },
    },
  },
  required: ['events'],
}

const EXTRACTION_PROMPT =
  'Extract every event listed on this page. Keep dates and times exactly as shown, including the year when it is shown. Leave a field out when the page does not state it.'

interface CliOptions {
  url: string
  timeZone: string
  pages: number
  out: string
  help: boolean
}

const USAGE = `Usage: npm start -- <url> [options]

Options:
  --tz <iana-timezone>  Time zone for pages that list local times (default: ${DEFAULT_TIME_ZONE})
  --pages <n>           Use map to follow up to n listing pages (max ${MAX_PAGES}, default: 1)
  --out <file>          File to write the calendar to (default: ${DEFAULT_OUTPUT})
  -h, --help            Show this help`

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    url: '',
    timeZone: DEFAULT_TIME_ZONE,
    pages: 1,
    out: DEFAULT_OUTPUT,
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      options.help = true
    } else if (arg === '--tz') {
      const value = argv[++i]
      if (!value) throw new Error('--tz requires a time zone')
      options.timeZone = value
    } else if (arg === '--pages') {
      const value = argv[++i]
      const pages = Number(value)
      if (!Number.isInteger(pages) || pages < 1) {
        throw new Error('--pages requires a positive integer')
      }
      options.pages = Math.min(pages, MAX_PAGES)
    } else if (arg === '--out') {
      const value = argv[++i]
      if (!value) throw new Error('--out requires a file path')
      options.out = value
    } else if (arg.startsWith('--')) {
      throw new Error(`unknown option: ${arg}`)
    } else if (!options.url) {
      options.url = arg
    } else {
      throw new Error(`unexpected argument: ${arg}`)
    }
  }
  return options
}

function extractEvents(payload: unknown, pageUrl: string): RawEvent[] {
  let data = payload
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data)
    } catch {
      return []
    }
  }
  if (!data || typeof data !== 'object') return []
  const events = (data as { events?: unknown }).events
  if (!Array.isArray(events)) return []
  return events
    .filter(
      (event): event is RawEvent =>
        Boolean(event) && typeof event === 'object' && !Array.isArray(event)
    )
    .map((event) => ({
      ...event,
      url: event.url?.trim() ? event.url : pageUrl,
    }))
}

async function scrapeEvents(
  client: Firecrawl,
  pageUrl: string
): Promise<RawEvent[]> {
  const doc = await client.scrape(pageUrl, {
    formats: [{ type: 'json', schema: EVENT_SCHEMA, prompt: EXTRACTION_PROMPT }],
    onlyMainContent: true,
  })
  return extractEvents(doc.json, pageUrl)
}

async function findListingPages(
  client: Firecrawl,
  startUrl: string,
  pages: number
): Promise<string[]> {
  const mapped = await client.map(startUrl, {
    limit: Math.min(pages * 5, 50),
    includeSubdomains: false,
    ignoreQueryParameters: true,
  })
  const origin = new URL(startUrl).origin
  const urls: string[] = []
  for (const link of mapped.links) {
    const linkUrl = link.url?.trim()
    if (!linkUrl || linkUrl === startUrl || urls.includes(linkUrl)) continue
    try {
      if (new URL(linkUrl).origin !== origin) continue
    } catch {
      continue
    }
    urls.push(linkUrl)
    if (urls.length === pages - 1) break
  }
  return urls
}

async function main(): Promise<void> {
  let options: CliOptions
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    console.error(`\n${USAGE}`)
    process.exitCode = 1
    return
  }

  if (options.help) {
    console.log(USAGE)
    return
  }
  if (!options.url) {
    console.error(`A URL is required.\n\n${USAGE}`)
    process.exitCode = 1
    return
  }
  let startUrl: string
  try {
    const parsed = new URL(options.url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('URL must use http or https')
    }
    startUrl = parsed.toString()
  } catch (error) {
    console.error(
      `Invalid URL: ${error instanceof Error ? error.message : String(error)}`
    )
    process.exitCode = 1
    return
  }
  if (!isValidTimeZone(options.timeZone)) {
    console.error(`Invalid time zone: ${options.timeZone}`)
    process.exitCode = 1
    return
  }

  const apiKey = process.env.FIRECRAWL_API_KEY
  if (!apiKey) {
    console.error('Set FIRECRAWL_API_KEY before running this example.')
    process.exitCode = 1
    return
  }

  const client = new Firecrawl({ apiKey })
  const pageUrls = [startUrl]
  if (options.pages > 1) {
    try {
      pageUrls.push(...(await findListingPages(client, startUrl, options.pages)))
    } catch (error) {
      console.error(
        `Map failed, continuing with the starting page: ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }
  }

  const rawEvents: RawEvent[] = []
  let scrapedPages = 0
  for (const pageUrl of pageUrls) {
    try {
      const pageEvents = await scrapeEvents(client, pageUrl)
      rawEvents.push(...pageEvents)
      scrapedPages += 1
    } catch (error) {
      console.error(
        `Failed to scrape ${pageUrl}: ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }
  }
  if (scrapedPages === 0) {
    console.error('No pages could be scraped.')
    process.exitCode = 1
    return
  }

  const { events, skipped, duplicates } = normalizeEvents(rawEvents, {
    timeZone: options.timeZone,
  })
  const ics = buildIcs(events)
  await writeFile(options.out, ics, 'utf8')

  console.log(`Scraped ${scrapedPages} page(s).`)
  console.log(`Wrote ${events.length} event(s) to ${options.out}.`)
  if (duplicates > 0) {
    console.log(`Skipped ${duplicates} duplicate event(s).`)
  }
  if (skipped.length > 0) {
    console.log(
      `Skipped ${skipped.length} event(s) with missing or ambiguous dates:`
    )
    for (const item of skipped) {
      const label = item.event.title?.trim() || '(untitled)'
      console.log(`- ${label}: ${item.reason}`)
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
