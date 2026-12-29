import 'dotenv/config'

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import Firecrawl from 'firecrawl'

import { extractJobListings } from './extract'

function usage(): string {
  return [
    'Usage: npm run start -- <careers-url> [--out <file>] [--max-pages <n>]',
    '',
    'Examples:',
    '  npm run start -- https://example.com/careers',
    '  npm run start -- https://example.com/careers --out listings.json --max-pages 10',
  ].join('\n')
}

function parseArgs(argv: string[]) {
  const args = [...argv]
  const careersUrl = args[0] && !args[0].startsWith('--') ? args.shift() : undefined
  let out = 'job-listings.json'
  let maxPages = 25

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out') out = args[++i] ?? out
    else if (args[i] === '--max-pages') maxPages = Number(args[++i]) || maxPages
  }

  return { careersUrl, out, maxPages }
}

async function main() {
  const { careersUrl, out, maxPages } = parseArgs(process.argv.slice(2))
  if (!careersUrl || careersUrl === '--help' || careersUrl === '-h') {
    console.log(usage())
    if (!careersUrl) process.exitCode = 1
    return
  }

  const apiKey = process.env.FIRECRAWL_API_KEY
  if (!apiKey) {
    console.error('FIRECRAWL_API_KEY is not set. Copy .env.example to .env and add your key.')
    process.exitCode = 1
    return
  }

  const apiUrl = process.env.FIRECRAWL_API_URL
  const client = new Firecrawl(apiUrl ? { apiKey, apiUrl } : { apiKey })

  const result = await extractJobListings(client, {
    careersUrl,
    maxPages,
  })

  const outPath = resolve(out)
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, `${JSON.stringify(result.listings, null, 2)}\n`)

  console.log(`Pages scanned: ${result.pagesScanned} (failed: ${result.pagesFailed})`)
  console.log(`Listings: ${result.listings.length} (duplicates removed: ${result.duplicatesRemoved})`)
  console.log(`Output: ${outPath}`)
  for (const warning of result.warnings) {
    console.warn(`Warning: ${warning}`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
