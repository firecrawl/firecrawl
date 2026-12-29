import type { JobListing } from './schema'

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'fbclid',
  'mc_cid',
  'mc_eid',
])

export function normalizeText(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim()
}

export function normalizeApplyUrl(value: string): string {
  try {
    const url = new URL(value)
    url.hash = ''
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        url.searchParams.delete(key)
      }
    }
    url.searchParams.sort()
    if (url.pathname.length > 1) {
      url.pathname = url.pathname.replace(/\/+$/, '')
    }
    return url.toString().replace(/\/$/, '')
  } catch {
    return value.trim()
  }
}

export function listingKey(job: JobListing): string {
  const url = normalizeApplyUrl(job.applyUrl)
  if (url && /^https?:\/\//i.test(url)) {
    return `url:${url}`
  }
  return `job:${normalizeText(job.title)}|${normalizeText(
    job.company ?? ''
  )}|${normalizeText(job.location ?? '')}`
}

function earlierDate(a: string | null, b: string | null): string | null {
  if (!a) return b
  if (!b) return a
  const first = Date.parse(a)
  const second = Date.parse(b)
  if (Number.isNaN(first) || Number.isNaN(second)) {
    return a
  }
  return first <= second ? a : b
}

function mergeListings(existing: JobListing, incoming: JobListing): JobListing {
  return {
    ...existing,
    company: existing.company ?? incoming.company,
    location: existing.location ?? incoming.location,
    employmentType: existing.employmentType ?? incoming.employmentType,
    applyUrl: existing.applyUrl || incoming.applyUrl,
    postedDate: earlierDate(existing.postedDate, incoming.postedDate),
  }
}

export function dedupeListings(jobs: JobListing[]): {
  listings: JobListing[]
  duplicatesRemoved: number
} {
  const byKey = new Map<string, JobListing>()
  const order: string[] = []
  let duplicatesRemoved = 0

  for (const job of jobs) {
    const key = listingKey(job)
    const existing = byKey.get(key)
    if (existing) {
      byKey.set(key, mergeListings(existing, job))
      duplicatesRemoved += 1
    } else {
      byKey.set(key, job)
      order.push(key)
    }
  }

  return {
    listings: order.map((key) => {
      const job = byKey.get(key) as JobListing
      return { ...job, applyUrl: normalizeApplyUrl(job.applyUrl) }
    }),
    duplicatesRemoved,
  }
}
