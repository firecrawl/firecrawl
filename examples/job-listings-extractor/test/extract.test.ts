import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { isJobLikeUrl, parseJobsResponse } from '../src/extract'
import { dedupeListings } from '../src/dedupe'
import { jobListingSchema } from '../src/schema'

const PAGE_URL = 'https://acme.example/careers/'

test('isJobLikeUrl keeps job and careers paths on the same host', () => {
  assert.equal(isJobLikeUrl('https://acme.example/careers/123', PAGE_URL), true)
  assert.equal(isJobLikeUrl('https://acme.example/jobs/staff-engineer', PAGE_URL), true)
  assert.equal(isJobLikeUrl('https://acme.example/about', PAGE_URL), false)
  assert.equal(isJobLikeUrl('https://other.example/careers/123', PAGE_URL), false)
  assert.equal(isJobLikeUrl('https://acme.example/careers/brochure.pdf', PAGE_URL), false)
})

test('parseJobsResponse resolves relative apply URLs and drops invalid listings', () => {
  const { jobs, dropped } = parseJobsResponse(
    {
      jobs: [
        {
          title: 'Backend Engineer',
          company: 'Acme',
          location: 'Remote',
          employmentType: 'Full-time',
          applyUrl: '/careers/backend-engineer',
          postedDate: '',
        },
        {
          title: 'Designer',
          company: 'Acme',
          location: 'Berlin',
          employmentType: '',
          applyUrl: 'https://acme.example/careers/designer',
          postedDate: '2026-12-01',
        },
        { title: '', applyUrl: '/careers/missing-title' },
        { title: 'Broken link', applyUrl: 'not a url' },
      ],
    },
    PAGE_URL
  )

  assert.equal(jobs.length, 2)
  assert.equal(dropped, 2)
  assert.equal(jobs[0].applyUrl, 'https://acme.example/careers/backend-engineer')
  assert.equal(jobs[0].postedDate, null)
  assert.equal(jobs[1].employmentType, null)
})

test('dedupeListings merges duplicate listings with tracking parameters', () => {
  const { listings, duplicatesRemoved } = dedupeListings([
    {
      title: 'Backend Engineer',
      company: 'Acme',
      location: null,
      employmentType: 'Full-time',
      applyUrl: 'https://acme.example/careers/backend-engineer/?utm_source=feed',
      postedDate: '2026-12-10',
    },
    {
      title: 'Backend Engineer',
      company: 'Acme',
      location: 'Remote',
      employmentType: 'Full-time',
      applyUrl: 'https://acme.example/careers/backend-engineer',
      postedDate: '2026-11-28',
    },
  ])

  assert.equal(listings.length, 1)
  assert.equal(duplicatesRemoved, 1)
  assert.equal(listings[0].location, 'Remote')
  assert.equal(listings[0].postedDate, '2026-11-28')
  assert.equal(listings[0].applyUrl, 'https://acme.example/careers/backend-engineer')
  assert.equal(jobListingSchema.safeParse(listings[0]).success, true)
})

test('sample-output.json contains valid job listings', () => {
  const samplePath = fileURLToPath(new URL('../sample-output.json', import.meta.url))
  const sample = JSON.parse(readFileSync(samplePath, 'utf8'))
  assert.ok(Array.isArray(sample) && sample.length > 0)
  for (const listing of sample) {
    assert.equal(jobListingSchema.safeParse(listing).success, true)
  }
})
