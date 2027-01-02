import { z } from 'zod'

const optionalText = z
  .string()
  .trim()
  .nullable()
  .transform((value) => (value ? value : null))

export const jobListingSchema = z.object({
  title: z.string().trim().min(1),
  company: optionalText,
  location: optionalText,
  employmentType: optionalText,
  applyUrl: z.string().trim().url(),
  postedDate: optionalText,
})

export const jobListingPageSchema = z.object({
  jobs: z.array(jobListingSchema),
})

export type JobListing = z.infer<typeof jobListingSchema>

export const jobListingsJsonSchema = {
  type: 'object',
  properties: {
    jobs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          company: { type: ['string', 'null'] },
          location: { type: ['string', 'null'] },
          employmentType: { type: ['string', 'null'] },
          applyUrl: { type: 'string' },
          postedDate: { type: ['string', 'null'] },
        },
        required: ['title', 'applyUrl'],
      },
    },
  },
  required: ['jobs'],
}

export const jobListingsPrompt = [
  'Extract every job listing shown on this page.',
  'Return an object with a "jobs" array. Each job needs:',
  '- title: the role title',
  '- company: the company running the careers page',
  '- location: where the role is based (city, country, or "Remote")',
  '- employmentType: full-time, part-time, contract, internship, etc.',
  '- applyUrl: absolute URL to the application form or job detail page',
  '- postedDate: the posting date as shown (ISO format if known)',
  'Use null for any field the page does not state. Do not invent listings.',
].join('\n')
