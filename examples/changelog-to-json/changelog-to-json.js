import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {
  detectFormat, parseKeepAChangelog, parseGithubReleaseMarkdown, parseJsonChangelog,
} from './lib/parse.js';

const parsers = {
  keepachangelog: parseKeepAChangelog,
  'github-release': parseGithubReleaseMarkdown,
  json: parseJsonChangelog,
};

const help = `Usage: node changelog-to-json.js [URL|path] [options]
  --file <path>     Read a local file offline
  --url <url>       Scrape a public page with FIRECRAWL_API_KEY
  --output <file>   Write JSON (default: CHANGELOG_OUTPUT or changelog.json)
  --stdout          Print JSON without writing a file
  --limit <n>       Maximum entries (default: MAX_ENTRIES or 10)
  --format <type>   auto (default), keepachangelog, github-release, json
  --help            Show this help

Without an explicit source, use CHANGELOG_URL.`;

async function scrape(url) {
  if (!/^https?:\/\//i.test(url) || !new URL(url).hostname) {
    throw new Error('Expected an HTTP or HTTPS URL.');
  }
  const key = process.env.FIRECRAWL_API_KEY?.trim();
  if (!key) throw new Error('Set FIRECRAWL_API_KEY. Get a key at https://www.firecrawl.dev/app/api-keys');
  const response = await fetch('https://api.firecrawl.dev/v2/scrape', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, formats: ['markdown'] }),
  });
  if (!response.ok) throw new Error('Firecrawl HTTP error ' + response.status);
  const result = await response.json();
  if (!result.success || typeof result.data?.markdown !== 'string') {
    throw new Error(result.error || 'Firecrawl did not return Markdown.');
  }
  return result.data.markdown;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      file: { type: 'string' }, url: { type: 'string' },
      output: { type: 'string' }, stdout: { type: 'boolean' },
      limit: { type: 'string' }, format: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) return console.log(help);
  // `default` in parseArgs options needs Node 18.11+; apply it manually so
  // the CLI works on every Node from 18.3 (the first with parseArgs) up.
  const formatOption = values.format ?? 'auto';
  const sources = [...positionals, values.file, values.url].filter(x => x !== undefined);
  if (sources.length > 1) throw new Error('Specify only one input.');
  const source = sources[0] ?? process.env.CHANGELOG_URL;
  if (!source) throw new Error('Provide a URL or file path. See --help.');
  const remote = values.file === undefined &&
    (values.url !== undefined || !sources.length || /^https?:\/\//i.test(source));
  const count = values.limit ?? process.env.MAX_ENTRIES ?? '10';
  const limit = Number(count);
  if (!/^\d+$/.test(count) || !Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('--limit must be a positive integer.');
  }
  if (formatOption !== 'auto' && !Object.hasOwn(parsers, formatOption)) {
    throw new Error('Unknown format. See --help.');
  }
  const text = remote ? await scrape(source) : await readFile(source, 'utf8');
  const format = formatOption === 'auto' ? detectFormat(text) : formatOption;
  const entries = parsers[format](text, { limit, baseUrl: remote ? source : undefined });
  if (!entries.length) throw new Error('No release entries found. Check the input and --format.');
  const json = JSON.stringify({ entries }, null, 2) + '\n';
  if (values.stdout) process.stdout.write(json);
  else await writeFile(values.output ?? process.env.CHANGELOG_OUTPUT ?? 'changelog.json', json);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
