import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  detectFormat, parseKeepAChangelog, parseGithubReleaseMarkdown,
  parseJsonChangelog, normalizeEntries, toSummary,
} from '../lib/parse.js';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

for (const [file, format, parse] of [
  ['keepachangelog.md', 'keepachangelog', parseKeepAChangelog],
  ['github-releases.md', 'github-release', parseGithubReleaseMarkdown],
  ['releases.json', 'json', parseJsonChangelog],
]) {
  test('detect and parse ' + file, () => {
    const input = read('fixtures/' + file);
    const { entries } = JSON.parse(read('expected/' + file.replace(/\.md$/, '.json')));
    assert.equal(detectFormat(input), format);
    assert.deepEqual(parse(input), entries);
    assert.deepEqual(parse(input, { limit: 2 }), entries.slice(0, 2));
    assert.deepEqual(parseJsonChangelog(JSON.stringify({ entries })), entries);
  });
}

test('skip unreleased sections and use the first body link', () => {
  const input = '## [1.0.0] - 2025-01-01\r\n[a](../a) [b](/b)\r\n## Unreleased\r\nDraft';
  assert.deepEqual(parseKeepAChangelog(input, { baseUrl: 'https://example.org/docs/log' }), [
    { version: '1.0.0', title: null, date: '2025-01-01', summary: 'a b', link: 'https://example.org/a' },
  ]);
});

test('bracketed tag with a title and parenthesized month date', () => {
  assert.deepEqual(parseGithubReleaseMarkdown('## [v2.0.0-rc.1] — Preview (May 2, 2025)'), [
    { version: 'v2.0.0-rc.1', date: '2025-05-02', title: 'Preview', summary: null, link: null },
  ]);
});

test('keep a changelog linked headings, yanked tags, and invalid calendar dates', () => {
  const input = [
    '## [1.1.0](https://example.org/compare/v1.0.0...v1.1.0) - 2025-03-05',
    '### Added',
    '- Linked heading support.',
    '## [1.0.0] - 2025-02-30 [YANKED]',
    '- Bad calendar date becomes null.',
  ].join('\n');
  assert.equal(detectFormat(input), 'keepachangelog');
  assert.deepEqual(parseKeepAChangelog(input), [
    { version: '1.1.0', date: '2025-03-05', title: 'Added', summary: 'Added Linked heading support.', link: null },
    { version: '1.0.0', date: null, title: null, summary: 'Bad calendar date becomes null.', link: null },
  ]);
});

test('github release headings keep non-month phrases and parse compact parenthesized dates', () => {
  const input = [
    '## v2.0.0 (Build 12, 2025)',
    '- Keep non-month parenthesized text.',
    '## v1.9.0(2025-04-09)',
    'Compact date works.',
    '## v1.8.0',
    'February 30, 2025',
    '- Invalid month date becomes null.',
  ].join('\n');
  assert.deepEqual(parseGithubReleaseMarkdown(input), [
    { version: 'v2.0.0', date: null, title: '(Build 12, 2025)', summary: 'Keep non-month parenthesized text.', link: null },
    { version: 'v1.9.0', date: '2025-04-09', title: 'Compact date works.', summary: 'Compact date works.', link: null },
    { version: 'v1.8.0', date: null, title: 'Invalid month date becomes null.', summary: 'Invalid month date becomes null.', link: null },
  ]);
});

test('JSON skips empty-string fallbacks and drops all-null normalized entries', () => {
  const input = JSON.stringify([
    { published_at: 'not-a-date' },
    { body: '```' },
    ['ignored'],
    { tag_name: '', version: '1.0.0', body: '', summary: 'Fallback summary', html_url: '', link: '/v1' },
  ]);
  assert.deepEqual(parseJsonChangelog(input, { baseUrl: 'https://example.org' }), [
    { version: '1.0.0', date: null, title: null, summary: 'Fallback summary', link: 'https://example.org/v1' },
  ]);
});

test('JSON wrappers and alternative field names', () => {
  for (const key of ['entries', 'releases', 'versions', 'changelog']) {
    const input = JSON.stringify({ [key]: [{ name: 'Beta', notes: '**Ready**', url: '/beta' }] });
    assert.equal(detectFormat(input), 'json');
    assert.deepEqual(parseJsonChangelog(input, { baseUrl: 'https://example.org' }), [
      { version: 'Beta', title: 'Beta', date: null, summary: 'Ready', link: 'https://example.org/beta' },
    ]);
  }
});

test('summary counts Unicode code points including the ellipsis', () => {
  assert.equal(toSummary('## Fixes\n- **Read**  [docs](url)\n'), 'Fixes Read docs');
  assert.equal(toSummary('🍏'.repeat(280)), '🍏'.repeat(280));
  assert.equal(toSummary('🍏'.repeat(281)), '🍏'.repeat(279) + '…');
});

test('normalization defaults to ten and preserves input order', () => {
  const entries = Array.from({ length: 12 }, (_, i) => ({ version: String(i) }));
  assert.deepEqual(normalizeEntries(entries).map(e => e.version), entries.slice(0, 10).map(e => e.version));
  assert.throws(() => normalizeEntries(entries, { limit: 0 }), /positive/);
});

function cli(args, env = {}, setup = '') {
  const script = setup ? ['--input-type=module', '-e', setup, '--'] : ['changelog-to-json.js'];
  return spawnSync(process.execPath, [...script, ...args], {
    cwd: new URL('../', import.meta.url), env, encoding: 'utf8',
  });
}

test('CLI rejects missing key, missing file, empty results and invalid limits', () => {
  for (const [args, message] of [
    [['https://example.org'], /FIRECRAWL_API_KEY.*https:/],
    [['--file', 'missing.md'], /ENOENT/],
    [['package.json', '--format', 'github-release'], /No release entries/],
    [['--limit', '0', 'package.json'], /positive integer/],
  ]) {
    const result = cli([...args, '--stdout']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.equal(result.stdout, '');
  }
});

test('explicit file overrides CHANGELOG_URL and MAX_ENTRIES limits output', () => {
  const result = cli(['--file', 'test/fixtures/releases.json', '--stdout'], {
    CHANGELOG_URL: 'https://example.org', MAX_ENTRIES: '1',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).entries.length, 1);
});

test('URL mode requests Markdown and resolves links without network access', () => {
  const result = cli(['--url', 'https://example.org/log', '--stdout'], { FIRECRAWL_API_KEY: 'fake' }, `
    import assert from 'node:assert/strict';
    globalThis.fetch = async (endpoint, options) => {
      assert.equal(endpoint, 'https://api.firecrawl.dev/v2/scrape');
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.Authorization, 'Bearer fake');
      assert.deepEqual(JSON.parse(options.body), { url: 'https://example.org/log', formats: ['markdown'] });
      const data = { markdown: '## v1.0.0\\n[Docs](/docs)' };
      return { ok: true, json: async () => ({ success: true, data }) };
    };
    await import('./changelog-to-json.js');
  `);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).entries[0].link, 'https://example.org/docs');
});

test('code spans keep their visible text and are not treated as links', () => {
  assert.equal(
    toSummary('Use the `[text](https://example.com)` syntax'),
    'Use the [text](https://example.com) syntax',
  );
  assert.deepEqual(parseKeepAChangelog('## [1.0.0] - 2025-01-01\n\nExample: `[text](https://code.example)` only in code'), [
    { version: '1.0.0', date: '2025-01-01', title: null, summary: 'Example: [text](https://code.example) only in code', link: null },
  ]);
  const [titled] = parseKeepAChangelog('## [1.2.0] - 2025-01-01\n\n### Added `[link](https://x.example)` helper\n\n- stuff');
  assert.equal(titled.title, 'Added [link](https://x.example) helper');
});

test('backslash escapes become the literal characters they escape', () => {
  assert.equal(toSummary('Fixed \\[critical\\] \\*star\\* bug'), 'Fixed [critical] *star* bug');
});

test('link destinations keep balanced parentheses', () => {
  const [entry] = parseKeepAChangelog('## [1.0.0] - 2025-01-01\n\nSee [wiki](https://en.wikipedia.org/wiki/Foo_(bar)) for details');
  assert.equal(entry.link, 'https://en.wikipedia.org/wiki/Foo_(bar)');
});

test('headings inside fenced code blocks do not start new entries', () => {
  const input = [
    '## [1.0.0] - 2025-01-01',
    '',
    'Real release.',
    '',
    '```markdown',
    '## [9.9.9] - 2025-06-06',
    '',
    'Fake example entry',
    '```',
  ].join('\n');
  const entries = parseKeepAChangelog(input);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].version, '1.0.0');
});

test('impossible calendar dates in timestamps become null', () => {
  for (const published of ['2025-02-30T10:00:00Z', '2025-04-31T23:59:59Z', 'Feb 30, 2025 10:00:00 GMT']) {
    const [entry] = parseJsonChangelog(JSON.stringify([{ version: '1.0.0', published_at: published }]));
    assert.equal(entry.date, null, published);
  }
  const [valid] = parseJsonChangelog(JSON.stringify([{ version: '1.0.0', published_at: '2025-01-15T10:00:00Z' }]));
  assert.equal(valid.date, '2025-01-15');
});
