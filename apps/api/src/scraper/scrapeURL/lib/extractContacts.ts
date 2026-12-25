import { load } from "cheerio";
import type { CheerioAPI } from "cheerio";
import type { AnyNode } from "domhandler";
import { parse as parseDomain } from "tldts";
import {
  isMarkdownContentType,
  stripMarkdownCode,
} from "./extractLinksFromMarkdown";

const SKIP_TEXT_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "svg",
]);

const BLOCK_TEXT_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "br",
  "dd",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
]);

/**
 * Real ICANN TLDs that also appear as file extensions. We only reject them when
 * the domain itself is asset/version-shaped (e.g. `clip@2x.mov`, `pkg@v2.zip`),
 * so legitimate addresses like `person@example.zip` or `team@acme.sh` pass.
 * Non-ICANN extensions (`.png`, `.jpg`, `.webp`, `.svg`, `.js`, `.css`, `.woff2`,
 * etc.) are already rejected by `tldts`'s `isIcann` check.
 */
const ASSET_TLD_COLLISIONS = new Set(["zip", "mov", "sh", "rs", "md", "py"]);

const RETINA_DOMAIN_RE = /^\d+(?:\.\d+)?x\./i;
const ASSET_VERSION_DOMAIN_RE = /^(?:v\d+(?:\.\d+)*|\d+\.\d+(?:\.\d+)*)\./i;
const MD_ESCAPED_CONTACT_CHAR_RE = /\\([_.*+-])/g;
const EMAIL_LOCAL_RE = /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?$/;
const EMAIL_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ANGLE_BRACKET_RE = /<([^>]+)>/g;

// Strictly bounded character classes (disjoint around `@` and `.`) so matching
// stays linear-time with no catastrophic backtracking. The trailing lookahead
// allows sentence-ending periods (e.g. `a@example.dev.`) while rejecting partial
// domain matches and double-dot suffixes.
const EMAIL_RE =
  /(?<![A-Za-z0-9._%+-])([A-Za-z0-9](?:[A-Za-z0-9._%+-]{0,62}[A-Za-z0-9])?@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+)(?![A-Za-z0-9_%+-]|\.[A-Za-z0-9.])/g;

const URL_STRIP_RE = /\b(?:https?|ftps?):\/\/[^\s<>"'`)\]]+/gi;
// Group 1 is an angle-bracket destination (`<...>`, no newlines). Group 2 is
// an unbracketed destination with one level of balanced parentheses, such as
// `tel:+1(415)5550199`. The branches are disjoint, and each repetition is one
// character class or a single `(...)` group, so matching stays linear-time.
const MD_MAILTO_LINK_RE =
  /\[[^\]]*\]\(\s*(?:<(mailto:[^>\r\n]*)>|(mailto:(?:[^()\s>]|\([^()\s>]*\))+))(?:\s+["'][^"']*["'])?\s*\)/gi;
const MD_MAILTO_AUTOLINK_RE = /<(mailto:[^>\s]+)>/gi;
const MD_TEL_LINK_RE =
  /\[[^\]]*\]\(\s*(?:<(tel:[^>\r\n]*)>|(tel:(?:[^()\s>]|\([^()\s>]*\))+))(?:\s+["'][^"']*["'])?\s*\)/gi;
const MD_TEL_AUTOLINK_RE = /<(tel:[^>\s]+)>/gi;
const MD_LINK_DEST_RE =
  /(\[[^\]]*\])\(\s*(?:<[^>\n]*>|[^)\s]+)(?:\s+["'][^"']*["'])?\s*\)/g;

function markdownContactHref(match: RegExpMatchArray): string {
  return match[1] ?? match[2] ?? "";
}

// Valid ITU-T E.164 country calling codes (prefix-free across 1-, 2-, and 3-digit codes).
const ITU_1_DIGIT_CODES = new Set(["1", "7"]);
const ITU_2_DIGIT_CODES = new Set([
  "20",
  "27",
  "30",
  "31",
  "32",
  "33",
  "34",
  "36",
  "39",
  "40",
  "41",
  "43",
  "44",
  "45",
  "46",
  "47",
  "48",
  "49",
  "51",
  "52",
  "53",
  "54",
  "55",
  "56",
  "57",
  "58",
  "60",
  "61",
  "62",
  "63",
  "64",
  "65",
  "66",
  "81",
  "82",
  "84",
  "86",
  "90",
  "91",
  "92",
  "93",
  "94",
  "95",
  "98",
]);
const ITU_3_DIGIT_CODES = new Set([
  "211",
  "212",
  "213",
  "216",
  "218",
  "220",
  "221",
  "222",
  "223",
  "224",
  "225",
  "226",
  "227",
  "228",
  "229",
  "230",
  "231",
  "232",
  "233",
  "234",
  "235",
  "236",
  "237",
  "238",
  "239",
  "240",
  "241",
  "242",
  "243",
  "244",
  "245",
  "246",
  "247",
  "248",
  "249",
  "250",
  "251",
  "252",
  "253",
  "254",
  "255",
  "256",
  "257",
  "258",
  "260",
  "261",
  "262",
  "263",
  "264",
  "265",
  "266",
  "267",
  "268",
  "269",
  "290",
  "291",
  "297",
  "298",
  "299",
  "350",
  "351",
  "352",
  "353",
  "354",
  "355",
  "356",
  "357",
  "358",
  "359",
  "370",
  "371",
  "372",
  "373",
  "374",
  "375",
  "376",
  "377",
  "378",
  "380",
  "381",
  "382",
  "383",
  "385",
  "386",
  "387",
  "389",
  "420",
  "421",
  "423",
  "500",
  "501",
  "502",
  "503",
  "504",
  "505",
  "506",
  "507",
  "508",
  "509",
  "590",
  "591",
  "592",
  "593",
  "594",
  "595",
  "596",
  "597",
  "598",
  "599",
  "670",
  "672",
  "673",
  "674",
  "675",
  "676",
  "677",
  "678",
  "679",
  "680",
  "681",
  "682",
  "683",
  "685",
  "686",
  "687",
  "688",
  "689",
  "690",
  "691",
  "692",
  "800",
  "808",
  "850",
  "852",
  "853",
  "855",
  "856",
  "870",
  "878",
  "880",
  "881",
  "882",
  "883",
  "886",
  "888",
  "960",
  "961",
  "962",
  "963",
  "964",
  "965",
  "966",
  "967",
  "968",
  "970",
  "971",
  "972",
  "973",
  "974",
  "975",
  "976",
  "977",
  "979",
  "992",
  "993",
  "994",
  "995",
  "996",
  "998",
]);

const NANP_10_RE = /^[2-9]\d{2}[2-9]\d{6}$/;
const NANP_11_RE = /^1[2-9]\d{2}[2-9]\d{6}$/;

// Explicit +1 NANP pattern so adjacent numbers like "+1 (415) 555-0199 24/7"
// stop cleanly after the 10-digit subscriber number.
const INTL_NANP_PHONE_RE =
  /(?<![A-Za-z0-9_+])(\+1(?:[ \t.-]?\([2-9]\d{2}\)[ \t.-]?|[ \t.-]?[2-9]\d{2}[ \t.-]?)[2-9]\d{2}[ \t.-]?\d{4})(?![A-Za-z0-9_])/g;

// General international `+` phone pattern (including invalid `+0`/`+999` spans so
// rejected international numbers still reserve their span and never fall through
// to LOCAL_NANP_*). Allows at most one balanced parenthesized group right after
// the country code (such as `+44 (0) 20 7946 0958`) and only single-character
// `[ \t.-]` separators between digits, so trailing `(24/7)` or `. 12 hours` are
// never absorbed.
const INTL_GENERAL_PHONE_RE =
  /(?<![A-Za-z0-9_+])(\+\d{1,3}(?:[ \t.-]?\(\d{1,5}\))?(?:[ \t.-]?\d){4,14})(?![A-Za-z0-9_])/g;

// Formatted US/Canada NANP numbers without a leading `+`. The trailing
// lookahead allows sentence-ending periods (e.g. `(415) 555-0199.`) while
// rejecting version/IP continuations like `.1`.
const LOCAL_NANP_PAREN_RE =
  /(?<![A-Za-z0-9_+.\-/])(?:1[ \t.-]?)?\(([2-9]\d{2})\)[ \t.-]{0,2}([2-9]\d{2})[ \t.-](\d{4})(?![A-Za-z0-9_\-/]|\.[0-9])/g;

const LOCAL_NANP_SEP_RE =
  /(?<![A-Za-z0-9_+.\-/])(?:1([ \t.-]))?([2-9]\d{2})([ \t.-])([2-9]\d{2})\3(\d{4})(?![A-Za-z0-9_\-/]|\.[0-9])/g;

function extractVisibleText($: CheerioAPI): string {
  const parts: Array<string> = [];
  let lastChunk = "";

  const walk = (node: AnyNode): void => {
    // htmlparser2 gives <script> and <style> elements their own node types
    // rather than "tag", so skip them explicitly.
    if (node.type === "script" || node.type === "style") {
      return;
    }

    if (node.type === "text") {
      const data = node.data;
      if (data.length === 0) {
        return;
      }
      if (
        parts.length > 0 &&
        lastChunk !== "\n" &&
        !lastChunk.endsWith("@") &&
        !data.startsWith("@") &&
        !/\s$/.test(lastChunk) &&
        !/^\s/.test(data)
      ) {
        parts.push(" ");
      }
      parts.push(data);
      lastChunk = data;
      return;
    }

    if (node.type === "tag") {
      const tagName = node.name.toLowerCase();
      if (SKIP_TEXT_TAGS.has(tagName)) {
        return;
      }
      const isBlock = BLOCK_TEXT_TAGS.has(tagName);
      if (isBlock && lastChunk !== "\n" && parts.length > 0) {
        parts.push("\n");
        lastChunk = "\n";
      }
      for (const child of node.children) {
        walk(child);
      }
      if (isBlock && lastChunk !== "\n" && parts.length > 0) {
        parts.push("\n");
        lastChunk = "\n";
      }
      return;
    }

    if ("children" in node && Array.isArray(node.children)) {
      for (const child of node.children) {
        walk(child);
      }
    }
  };

  for (const node of $.root().contents().toArray()) {
    walk(node);
  }

  return parts.join("");
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isValidEmail(raw: string): boolean {
  const candidate = raw.trim().toLowerCase();
  if (candidate.length === 0 || candidate.length > 254) {
    return false;
  }

  const atIndex = candidate.indexOf("@");
  if (atIndex <= 0 || atIndex !== candidate.lastIndexOf("@")) {
    return false;
  }

  const local = candidate.slice(0, atIndex);
  const domain = candidate.slice(atIndex + 1);

  if (
    local.length === 0 ||
    local.length > 64 ||
    local.includes("..") ||
    !EMAIL_LOCAL_RE.test(local)
  ) {
    return false;
  }

  if (
    domain.length < 4 ||
    domain.length > 253 ||
    domain.startsWith(".") ||
    domain.endsWith(".") ||
    domain.includes("..")
  ) {
    return false;
  }

  if (RETINA_DOMAIN_RE.test(domain)) {
    return false;
  }

  const labels = domain.split(".");
  if (labels.length < 2) {
    return false;
  }
  for (const label of labels) {
    if (!EMAIL_LABEL_RE.test(label)) {
      return false;
    }
  }

  const tld = labels.at(-1) ?? "";
  if (ASSET_TLD_COLLISIONS.has(tld) && ASSET_VERSION_DOMAIN_RE.test(domain)) {
    return false;
  }

  const parsed = parseDomain(domain, { allowPrivateDomains: false });
  return parsed.isIcann === true && parsed.domain !== null;
}

function addEmailIfValid(
  raw: string,
  seen: Set<string>,
  out: Array<string>,
): void {
  const normalized = raw.trim().toLowerCase();
  if (!seen.has(normalized) && isValidEmail(normalized)) {
    seen.add(normalized);
    out.push(normalized);
  }
}

function extractEmailsFromMailtoHref(
  href: string,
  seen: Set<string>,
  out: Array<string>,
): void {
  const withoutScheme = href.slice("mailto:".length);
  const addressPart = withoutScheme.split(/[?#]/, 1)[0] ?? "";
  const decoded = safeDecodeURIComponent(addressPart);

  for (const recipient of decoded.split(/[,;]/)) {
    const trimmed = recipient.trim();
    if (trimmed.length === 0) {
      continue;
    }
    if (trimmed.includes("<") && trimmed.includes(">")) {
      for (const match of trimmed.matchAll(ANGLE_BRACKET_RE)) {
        addEmailIfValid(match[1], seen, out);
      }
    } else {
      addEmailIfValid(trimmed, seen, out);
    }
  }
}

function scanTextForEmails(
  rawText: string,
  seen: Set<string>,
  out: Array<string>,
): void {
  const text = rawText.replaceAll(URL_STRIP_RE, " ");
  for (const match of text.matchAll(EMAIL_RE)) {
    const startIndex = match.index ?? 0;
    const endIndex = startIndex + match[1].length;
    const prevChar = startIndex > 0 ? text[startIndex - 1] : "";
    // Skip URL userinfo prefixes such as `/foo@bar.com` or `user:pass@host`,
    // while allowing `mailto:user@example.com` in visible text.
    if (prevChar === "/" || prevChar === "\\") {
      continue;
    }
    if (prevChar === ":") {
      const prefix = text
        .slice(Math.max(0, startIndex - 7), startIndex)
        .toLowerCase();
      if (prefix !== "mailto:") {
        continue;
      }
    }
    // Skip SCP / Git SSH remotes such as `git@github.com:org/repo.git`,
    // while allowing prose colons such as `sales@example.com: 9am-5pm`.
    if (/^:[A-Za-z0-9_./~-]/.test(text.slice(endIndex, endIndex + 2))) {
      continue;
    }
    addEmailIfValid(match[1], seen, out);
  }
}

/**
 * Extracts deduplicated valid email addresses from `mailto:` links and visible
 * text (or code-stripped Markdown/plaintext when `contentType` is Markdown or
 * plain text). Skips retina/asset filenames (e.g. `logo@2x.png`) and invalid TLDs.
 */
export function extractEmails(
  content: string,
  contentType?: string,
): Array<string> {
  const seen = new Set<string>();
  const emails: Array<string> = [];

  if (isMarkdownContentType(contentType)) {
    const body = stripMarkdownCode(content);
    for (const match of body.matchAll(MD_MAILTO_LINK_RE)) {
      extractEmailsFromMailtoHref(markdownContactHref(match), seen, emails);
    }
    for (const match of body.matchAll(MD_MAILTO_AUTOLINK_RE)) {
      extractEmailsFromMailtoHref(match[1], seen, emails);
    }
    const textWithoutMailtoLinks = body
      .replaceAll(MD_MAILTO_LINK_RE, " ")
      .replaceAll(MD_MAILTO_AUTOLINK_RE, " ")
      .replaceAll(MD_LINK_DEST_RE, "$1")
      .replaceAll(MD_ESCAPED_CONTACT_CHAR_RE, "$1");
    scanTextForEmails(textWithoutMailtoLinks, seen, emails);
    return emails;
  }

  const $ = load(content);

  $("a[href]").each((_, element) => {
    const href = $(element).attr("href")?.trim();
    if (!href || !/^mailto:/i.test(href)) {
      return;
    }
    extractEmailsFromMailtoHref(href, seen, emails);
  });

  scanTextForEmails(extractVisibleText($), seen, emails);

  return emails;
}

function matchItuCountryCode(digits: string): string | null {
  if (digits.length >= 1 && ITU_1_DIGIT_CODES.has(digits.slice(0, 1))) {
    return digits.slice(0, 1);
  }
  if (digits.length >= 2 && ITU_2_DIGIT_CODES.has(digits.slice(0, 2))) {
    return digits.slice(0, 2);
  }
  if (digits.length >= 3 && ITU_3_DIGIT_CODES.has(digits.slice(0, 3))) {
    return digits.slice(0, 3);
  }
  return null;
}

function hasBalancedParentheses(raw: string): boolean {
  let depth = 0;
  let groups = 0;
  for (const ch of raw) {
    if (ch === "(") {
      depth++;
      groups++;
      if (depth > 1 || groups > 1) {
        return false;
      }
    } else if (ch === ")") {
      depth--;
      if (depth < 0) {
        return false;
      }
    }
  }
  return depth === 0;
}

function normalizeInternationalPhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("+")) {
    return null;
  }

  const rawDigits = trimmed.slice(1).replaceAll(/\D/g, "");
  const countryCode = matchItuCountryCode(rawDigits);
  if (countryCode === null) {
    return null;
  }

  // Advance past any leading non-digits and consume the country code's exact
  // digits before checking for an optional domestic trunk `(0)`, e.g.
  // `+ 44 (0) 20 7946 0958` -> `+442079460958`.
  const afterPlus = trimmed.slice(1);
  let consumedDigits = 0;
  let splitIndex = 0;
  while (splitIndex < afterPlus.length && consumedDigits < countryCode.length) {
    if (/\d/.test(afterPlus[splitIndex])) {
      consumedDigits++;
    }
    splitIndex++;
  }
  let rest = afterPlus.slice(splitIndex);
  const trunkZeroMatch = rest.match(/^[ \t.-]*\(0\)/);
  if (trunkZeroMatch) {
    rest = rest.slice(trunkZeroMatch[0].length);
  }

  const digits = countryCode + rest.replaceAll(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) {
    return null;
  }

  const subscriber = digits.slice(countryCode.length);
  if (subscriber.length === 0 || /^0+$/.test(subscriber)) {
    return null;
  }

  if (countryCode === "1" && !NANP_11_RE.test(digits)) {
    return null;
  }

  return `+${digits}`;
}

function normalizeTelHref(href: string): string | null {
  const withoutScheme = safeDecodeURIComponent(
    href.slice("tel:".length),
  ).trim();
  if (withoutScheme.length === 0) {
    return null;
  }

  const [rawNumberPart, ...paramParts] = withoutScheme.split(";");
  let numberPart = (rawNumberPart ?? "").trim();
  if (numberPart.length === 0) {
    return null;
  }

  let phoneContext: string | null = null;
  for (const param of paramParts) {
    const eqIndex = param.indexOf("=");
    if (eqIndex === -1) {
      continue;
    }
    const key = param.slice(0, eqIndex).trim().toLowerCase();
    const value = param.slice(eqIndex + 1).trim();
    if (key === "phone-context" && value.startsWith("+")) {
      phoneContext = value;
    }
  }

  if (
    !numberPart.startsWith("+") &&
    phoneContext !== null &&
    /^\+\d{1,3}$/.test(phoneContext)
  ) {
    const localDigits = numberPart.replaceAll(/\D/g, "").replace(/^0+/, "");
    numberPart = `${phoneContext}${localDigits}`;
  }

  if (numberPart.startsWith("+")) {
    return normalizeInternationalPhone(numberPart);
  }

  // Handle `00<cc>...` international exit prefix in tel: links.
  const digits = numberPart.replaceAll(/\D/g, "");
  if (digits.startsWith("00") && digits.length >= 9 && digits.length <= 17) {
    const asIntl = normalizeInternationalPhone(`+${digits.slice(2)}`);
    if (asIntl !== null) {
      return asIntl;
    }
  }

  if (NANP_10_RE.test(digits)) {
    return `+1${digits}`;
  }
  if (NANP_11_RE.test(digits)) {
    return `+${digits}`;
  }

  return null;
}

interface PhoneSpanMatch {
  start: number;
  end: number;
  value: string | null;
}

interface TrimmedPhoneSpan {
  raw: string;
  end: number;
}

function trimTrailingRatioOrTimeToken(
  text: string,
  start: number,
  rawMatch: string,
): TrimmedPhoneSpan {
  let raw = rawMatch;
  let end = start + raw.length;
  // Avoid absorbing a trailing token that belongs to a ratio or time such as
  // `+44 20 7946 0958 24/7` or `+44 20 7946 0958 09:00`.
  while (end < text.length && (text[end] === "/" || text[end] === ":")) {
    const trailingToken = raw.match(/[ \t]+\d+$/);
    if (!trailingToken) {
      break;
    }
    raw = raw.slice(0, raw.length - trailingToken[0].length);
    end = start + raw.length;
  }
  return { raw, end };
}

function scanTextForPhones(
  rawText: string,
  pushPhone: (value: string | null) => void,
): void {
  const text = rawText.replaceAll(URL_STRIP_RE, " ").replaceAll(EMAIL_RE, " ");

  const matches: Array<PhoneSpanMatch> = [];

  for (const match of text.matchAll(INTL_NANP_PHONE_RE)) {
    const raw = match[1];
    const start = match.index ?? 0;
    const normalized = hasBalancedParentheses(raw)
      ? normalizeInternationalPhone(raw)
      : null;
    matches.push({ start, end: start + raw.length, value: normalized });
  }

  for (const match of text.matchAll(INTL_GENERAL_PHONE_RE)) {
    const start = match.index ?? 0;
    const { raw, end } = trimTrailingRatioOrTimeToken(text, start, match[1]);
    const normalized = hasBalancedParentheses(raw)
      ? normalizeInternationalPhone(raw)
      : null;
    // Keep even rejected `+...` spans (with value: null) so invalid
    // international numbers like `+999 415-555-0199` reserve their span and
    // cannot leak a bogus local `+1` match from the tail.
    matches.push({ start, end, value: normalized });
  }

  for (const match of text.matchAll(LOCAL_NANP_PAREN_RE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const digits = `${match[1]}${match[2]}${match[3]}`;
    if (NANP_10_RE.test(digits)) {
      matches.push({ start, end, value: `+1${digits}` });
    }
  }

  for (const match of text.matchAll(LOCAL_NANP_SEP_RE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const digits = `${match[2]}${match[4]}${match[5]}`;
    if (NANP_10_RE.test(digits)) {
      matches.push({ start, end, value: `+1${digits}` });
    }
  }

  // Prefer earlier matches; at the same start offset prefer valid matches over
  // rejected spans, then longer matches over shorter ones.
  matches.sort(
    (a, b) =>
      a.start - b.start ||
      (b.value !== null ? 1 : 0) - (a.value !== null ? 1 : 0) ||
      b.end - a.end,
  );

  let lastEnd = -1;
  for (const item of matches) {
    if (item.start < lastEnd) {
      continue;
    }
    lastEnd = item.end;
    pushPhone(item.value);
  }
}

/**
 * Extracts deduplicated international/E.164 phone numbers from `tel:` links and
 * visible page text (or code-stripped Markdown/plaintext when `contentType` is
 * Markdown or plain text).
 */
export function extractPhoneNumbers(
  content: string,
  contentType?: string,
): Array<string> {
  const seen = new Set<string>();
  const phones: Array<string> = [];

  const pushPhone = (value: string | null): void => {
    if (value !== null && !seen.has(value)) {
      seen.add(value);
      phones.push(value);
    }
  };

  if (isMarkdownContentType(contentType)) {
    const body = stripMarkdownCode(content);
    for (const match of body.matchAll(MD_TEL_LINK_RE)) {
      pushPhone(normalizeTelHref(markdownContactHref(match)));
    }
    for (const match of body.matchAll(MD_TEL_AUTOLINK_RE)) {
      pushPhone(normalizeTelHref(match[1]));
    }
    const textWithoutTelLinks = body
      .replaceAll(MD_TEL_LINK_RE, " ")
      .replaceAll(MD_TEL_AUTOLINK_RE, " ")
      .replaceAll(MD_LINK_DEST_RE, "$1")
      .replaceAll(MD_ESCAPED_CONTACT_CHAR_RE, "$1");
    scanTextForPhones(textWithoutTelLinks, pushPhone);
    return phones;
  }

  const $ = load(content);

  $("a[href]").each((_, element) => {
    const href = $(element).attr("href")?.trim();
    if (!href || !/^tel:/i.test(href)) {
      return;
    }
    pushPhone(normalizeTelHref(href));
  });

  scanTextForPhones(extractVisibleText($), pushPhone);

  return phones;
}
