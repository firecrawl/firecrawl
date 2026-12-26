const versionExpr = 'v?\\d+(?:\\.\\d+)+(?:[-+][\\w.+-]+)?';
const linkedVersion = `(?:\\[(${versionExpr})\\](?:\\([^)]*\\))?|(${versionExpr}))`;
const keepHeading = new RegExp(`^${linkedVersion}\\s+-\\s+(\\d{4}-\\d{2}-\\d{2})(?:\\s+\\[YANKED\\])?$`, 'i');
const githubHeading = new RegExp(`^(?:release\\s+)?${linkedVersion}(?=\\s|$|:|\\()(.*)$`, 'i');
const monthName = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const datePattern = new RegExp(`\\d{4}-\\d{2}-\\d{2}|${monthName} \\d{1,2},? \\d{4}|\\d{1,2} ${monthName} \\d{4}`, 'i');
const inlineDate = new RegExp('\\((' + datePattern.source + ')\\)', 'i');
const standaloneDate = new RegExp('^(' + datePattern.source + ')$', 'i');
const dateLine = new RegExp('^(?:released(?: on)?[: ]+)?(' + datePattern.source + ')$', 'i');
const markdownLink = /!?\[([^\]]*)\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g;

function clean(value) {
  return value == null ? null : String(value).trim() || null;
}

function firstClean(...values) {
  for (const value of values) {
    const text = clean(value);
    if (text) return text;
  }
  return null;
}

function plainText(text) {
  return String(text ?? '')
    .replace(/^\s*(?:```.*|~~~.*)$/gm, '')
    .replace(/^\s*(?:#{1,6}|>|[-+*]|\d+\.)\s+/gm, '')
    .replace(markdownLink, '$1')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/(?<!\w)([*_])(.+?)\1(?!\w)/g, '$2')
    .replace(/\s+/g, ' ').trim();
}

export function toSummary(text) {
  const chars = Array.from(plainText(text));
  return chars.length > 280 ? chars.slice(0, 279).join('') + '…' : chars.join('') || null;
}

function isoDate(value) {
  const raw = clean(value);
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const date = new Date(raw + 'T00:00:00Z');
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === raw ? raw : null;
  }
  // Keep date-only inputs independent of the host's local time zone.
  const isDateOnly = standaloneDate.test(raw);
  const date = new Date(isDateOnly ? raw + ' UTC' : raw);
  if (Number.isNaN(date.getTime())) return null;
  if (isDateOnly) {
    const day = raw.match(/\b(\d{1,2})\b/)?.[1];
    if (day && date.getUTCDate() !== Number(day)) return null;
  }
  return date.toISOString().slice(0, 10);
}

function resolveLink(link, baseUrl) {
  if (!link || !baseUrl) return link;
  try {
    return new URL(link, baseUrl).href;
  } catch {
    return link;
  }
}

function checkLimit(limit) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Expected a positive integer limit.');
}

function normalizeEntry(entry, baseUrl) {
  return {
    version: clean(entry.version),
    date: isoDate(entry.date),
    title: clean(entry.title),
    summary: toSummary(entry.summary),
    link: resolveLink(clean(entry.link), baseUrl),
  };
}

export function normalizeEntries(entries, { limit = 10, baseUrl } = {}) {
  checkLimit(limit);
  return entries.slice(0, limit).map(entry => normalizeEntry(entry, baseUrl));
}

// Every level-two heading ends the previous section, even if it isn't a release.
function sections(md) {
  const parts = md.replace(/\r\n?/g, '\n').split(/^##[ \t]+(.+)$/m);
  const result = [];
  for (let i = 1; i < parts.length; i += 2) {
    result.push({ heading: parts[i].trim(), body: parts[i + 1].trim() });
  }
  return result;
}

export function detectFormat(text) {
  if (/^\s*(?:\{|\[\s*(?:\{|\]))/.test(text)) return 'json';
  return sections(text).some(({ heading }) => keepHeading.test(heading))
    ? 'keepachangelog' : 'github-release';
}

function bodyFields(body) {
  return { summary: body, link: body.match(/(?<!!)\[[^\]]*\]\(([^\s)]+)/)?.[1] };
}

export function parseKeepAChangelog(md, opts) {
  const entries = [];
  for (const { heading, body } of sections(md)) {
    const match = heading.match(keepHeading);
    if (!match) continue;
    entries.push({
      version: match[1] ?? match[2],
      date: match[3],
      title: plainText(body.match(/^###[ \t]+(.+)$/m)?.[1]),
      ...bodyFields(body),
    });
  }
  return normalizeEntries(entries, opts);
}

export function parseGithubReleaseMarkdown(md, opts) {
  const entries = [];
  for (const section of sections(md)) {
    const match = section.heading.match(githubHeading);
    if (!match) continue;
    const version = match[1] ?? match[2];
    const suffix = match[3];
    let date = suffix.match(inlineDate)?.[1];
    let body = section.body;
    const firstLine = body.split('\n', 1)[0];
    const standalone = plainText(firstLine).match(dateLine);
    if (standalone) {
      date ??= standalone[1];
      body = body.slice(firstLine.length).trim();
    }
    const title = suffix.replace(inlineDate, '').replace(/^\s*[-–—:]?\s*/, '');
    entries.push({
      version, date,
      title: plainText(title || body.split('\n', 1)[0]),
      ...bodyFields(body),
    });
  }
  return normalizeEntries(entries, opts);
}

export function parseJsonChangelog(text, { limit = 10, baseUrl } = {}) {
  checkLimit(limit);
  const data = JSON.parse(text.trim());
  const list = Array.isArray(data) ? data :
    [data?.releases, data?.entries, data?.versions, data?.changelog].find(Array.isArray);
  if (!list) throw new Error('Expected a JSON release array or an object containing one.');
  const entries = [];
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = normalizeEntry({
      version: firstClean(item.tag_name, item.version, item.name),
      date: firstClean(item.published_at, item.date),
      title: firstClean(item.title, item.name),
      summary: firstClean(item.body, item.summary, item.notes),
      link: firstClean(item.html_url, item.link, item.url),
    }, baseUrl);
    if (Object.values(entry).some(value => value !== null)) {
      entries.push(entry);
      if (entries.length === limit) break;
    }
  }
  return entries;
}
