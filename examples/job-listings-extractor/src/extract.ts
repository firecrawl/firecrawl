import type Firecrawl from 'firecrawl'

import { dedupeListings } from './dedupe'
import {
  jobListingPageSchema,
  jobListingsPrompt,
  jobListingsJsonSchema,
  type JobListing,
} from './schema'

const JOB_PATH_PATTERN =
  /(^|\/)(jobs?|careers?|positions?|openings?|vacanc(y|ies)|roles?|apply)(\/|$)/i
const NON_PAGE_EXTENSION =
  /\.(pdf|png|jpe?g|gif|svg|webp|zip|docx?|xlsx?)$/i

export interface ExtractOptions {
  careersUrl: string
  maxPages?: number
  concurrency?: number
}

export interface ExtractResult {
  listings: JobListing[]
  pagesScanned: number
  pagesFailed: number
  duplicatesRemoved: number
  warnings: string[]
}

export function isJobLikeUrl(url: string, careersUrl: string): boolean {
  try {
    const candidate = new URL(url)
    const base = new URL(careersUrl)
    if (candidate.hostname !== base.hostname) return false
    if (NON_PAGE_EXTENSION.test(candidate.pathname)) return false
    return JOB_PATH_PATTERN.test(candidate.pathname)
  } catch {
    return false
  }
}

export function resolveAbsoluteUrl(value: string, pageUrl: string): string | null {
  try {
    return new URL(value, pageUrl).toString()
  } catch {
    return null
  }
}

export function parseJobsResponse(
  payload: unknown,
  pageUrl: string
): { jobs: JobListing[]; dropped: number } {
  const rawJobs =
    payload && typeof payload === 'object' && Array.isArray((payload as { jobs?: unknown }).jobs)
      ? ((payload as { jobs: unknown[] }).jobs ?? [])
      : []

  const normalized = rawJobs.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw
    const record = raw as Record<string, unknown>
    const applyUrl =
      typeof record.applyUrl === 'string'
        ? resolveAbsoluteUrl(record.applyUrl.trim(), pageUrl) ?? record.applyUrl
        : record.applyUrl
    const nullable = (value: unknown) =>
      typeof value === 'string' ? value.trim() || null : value
    return {
      ...record,
      company: nullable(record.company),
      location: nullable(record.location),
      employmentType: nullable(record.employmentType),
      postedDate: nullable(record.postedDate),
      applyUrl,
    }
  })

  const results = normalized.map((job) => jobListingPageSchema.shape.jobs.element.safeParse(job))
  const jobs = results.flatMap((result) => (result.success ? [result.data] : []))
  return { jobs, dropped: results.length - jobs.length }
}

export async function discoverJobPages(
  client: Firecrawl,
  careersUrl: string,
  maxPages: number
): Promise<string[]> {
  const mapped = await client.map(careersUrl, {
    limit: 500,
    includeSubdomains: false,
    sitemap: 'include',
  })
  const found = mapped.links
    .map((link) => link.url)
    .filter((url) => isJobLikeUrl(url, careersUrl))
  const pages = [careersUrl, ...found.filter((url) => url !== careersUrl)]
  return [...new Set(pages)].slice(0, maxPages)
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await worker(items[index])
    }
  })
  await Promise.all(runners)
  return results
}

export async function extractJobListings(
  client: Firecrawl,
  options: ExtractOptions
): Promise<ExtractResult> {
  const { careersUrl, maxPages = 25, concurrency = 4 } = options
  const pages = await discoverJobPages(client, careersUrl, maxPages)
  const collected: JobListing[] = []
  const warnings: string[] = []
  let pagesScanned = 0
  let pagesFailed = 0

  await mapWithConcurrency(pages, concurrency, async (pageUrl) => {
    try {
      const document = await client.scrape(pageUrl, {
        formats: [
          {
            type: 'json',
            prompt: jobListingsPrompt,
            schema: jobListingsJsonSchema,
          },
        ],
        onlyMainContent: true,
      })
      pagesScanned += 1
      const { jobs, dropped } = parseJobsResponse(document.json, pageUrl)
      if (dropped > 0) {
        warnings.push(`${pageUrl}: dropped ${dropped} invalid listing(s)`)
      }
      collected.push(...jobs)
    } catch (error) {
      pagesFailed += 1
      warnings.push(
        `${pageUrl}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  })

  const { listings, duplicatesRemoved } = dedupeListings(collected)
  return { listings, pagesScanned, pagesFailed, duplicatesRemoved, warnings }
}
