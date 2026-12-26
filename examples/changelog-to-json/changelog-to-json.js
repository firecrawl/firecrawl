#!/usr/bin/env node
/**
 * changelog-to-json
 *
 * Scrapes a public changelog / release-notes page with Firecrawl and writes the
 * most recent entries to a JSON file.
 *
 * Usage:
 *   node changelog-to-json.js <changelog-url> [--output <file>] [--limit <n>]
 *
 * Environment variables:
 *   FIRECRAWL_API_KEY  required
 *   CHANGELOG_URL      fallback when no URL argument is given
 *   CHANGELOG_OUTPUT   fallback output path (default: changelog.json)
 *   MAX_ENTRIES        fallback entry limit (default: 10)
 */

import { Firecrawl } from 'firecrawl';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const DEFAULT_LIMIT = 10;
const DEFAULT_OUTPUT = 'changelog.json';

const ENTRY_SCHEMA = {
  type: 'object',
  properties: {
    productName: {
      type: 'string',
      description: 'Name of the product or project the changelog belongs to, if identifiable',
    },
    entries: {
      type: 'array',
      description: 'Changelog entries ordered from newest to oldest',
      items: {
        type: 'object',
        properties: {
          version: {
            type: 'string',
            description: 'Version number, tag, or release identifier (e.g. "v2.1.0", "2026-12-01")',
          },
          date: {
            type: 'string',
            description: 'Release date in ISO 8601 format when available',
          },
          title: {
            type: 'string',
            description: 'Entry title or heading',
          },
          summary: {
            type: 'string',
            description: 'Brief summary of what changed in this entry',
          },
          link: {
            type: 'string',
            description: 'Absolute URL to the full entry or release notes, if the page links to one',
          },
        },
        required: ['version', 'title'],
      },
    },
  },
  required: ['entries'],
};

function usage() {
  console.log(`Usage: node changelog-to-json.js <changelog-url> [--output <file>] [--limit <n>]

Environment variables:
  FIRECRAWL_API_KEY  required
  CHANGELOG_URL      fallback when no URL argument is given
  CHANGELOG_OUTPUT   fallback output path (default: ${DEFAULT_OUTPUT})
  MAX_ENTRIES        fallback entry limit (default: ${DEFAULT_LIMIT})`);
}

function parseArgs(argv) {
  const args = { url: null, output: null, limit: null };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      usage();
      process.exit(0);
    } else if (arg === '--output' || arg === '-o') {
      args.output = argv[++i];
      if (!args.output) fail('--output requires a file path');
    } else if (arg === '--limit' || arg === '-n') {
      args.limit = Number(argv[++i]);
      if (!Number.isInteger(args.limit) || args.limit < 1) {
        fail('--limit requires a positive integer');
      }
    } else if (arg.startsWith('-')) {
      fail(`Unknown option: ${arg}`);
    } else if (!args.url) {
      args.url = arg;
    } else {
      fail(`Unexpected argument: ${arg}`);
    }
  }

  return args;
}

function fail(message) {
  console.error(`Error: ${message}`);
  usage();
  process.exit(1);
}

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const apiKey = process.env.FIRECRAWL_API_KEY;
  if (!apiKey) {
    fail('FIRECRAWL_API_KEY is not set. Get one at https://www.firecrawl.dev/app/api-keys');
  }

  const url = args.url || process.env.CHANGELOG_URL;
  if (!url) {
    fail('No changelog URL provided. Pass it as an argument or set CHANGELOG_URL.');
  }
  try {
    new URL(url);
  } catch {
    fail(`Invalid URL: ${url}`);
  }

  const limit = positiveInt(args.limit ?? process.env.MAX_ENTRIES, DEFAULT_LIMIT);
  const outputPath = resolve(
    args.output || process.env.CHANGELOG_OUTPUT || DEFAULT_OUTPUT,
  );

  const app = new Firecrawl({ apiKey });

  console.log(`Scraping changelog: ${url}`);

  const result = await app.scrapeUrl(url, {
    formats: [
      {
        type: 'json',
        prompt: `Extract the changelog / release-notes entries from this page.
Return at most ${limit} of the most recent entries, ordered newest first.
For each entry capture the version or release identifier, the date, a short title,
a one-or-two sentence summary of the changes, and a link to the full entry if present.
Skip navigation, footer, and unrelated content. If a field is not available, omit it.`,
        schema: ENTRY_SCHEMA,
      },
    ],
  });

  const extracted = result?.data?.json;
  if (!extracted || !Array.isArray(extracted.entries)) {
    throw new Error(
      'Firecrawl did not return structured changelog data. The page may not be a changelog, or it may require JavaScript rendering.',
    );
  }

  const entries = extracted.entries
    .slice(0, limit)
    .map((entry) => ({
      version: entry.version,
      date: entry.date ?? null,
      title: entry.title,
      summary: entry.summary ?? null,
      link: entry.link ?? null,
    }));

  const output = {
    source: url,
    product: extracted.productName ?? null,
    extractedAt: new Date().toISOString(),
    count: entries.length,
    entries,
  };

  await writeFile(outputPath, JSON.stringify(output, null, 2) + '\n', 'utf8');

  console.log(`Wrote ${entries.length} changelog entries to ${outputPath}`);
}

main().catch((error) => {
  console.error(`Error: ${error?.message || error}`);
  process.exit(1);
});
