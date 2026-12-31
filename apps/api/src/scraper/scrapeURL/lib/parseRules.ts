import { load } from "cheerio";
import type { Cheerio, CheerioAPI } from "cheerio";
import { isCDATA, isTag, isText } from "domhandler";
import type { AnyNode, Element } from "domhandler";
import { z } from "zod";

export const MAX_PARSE_DEPTH = 5;
export const MAX_PARSE_FIELDS = 100;
export const MAX_PARSE_EVALUATIONS = 5000;
const MAX_PARSE_SELECTOR_LENGTH = 1000;
const MAX_REMEMBERED_TEXT_CHECKS = 1_000_000;

const ATTR_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_.:-]*$/;
const FORBIDDEN_RULE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ALLOWED_RULE_OBJECT_KEYS = new Set(["selector", "type", "output"]);

const EMPTY_DOC = load("");

export type ParseRuleObject = {
  selector: string;
  type?: "item" | "list";
  output?: "text" | "html" | `@${string}` | ParseRules;
};

export type ParseRule = string | ParseRuleObject;

export type ParseRules = {
  [key: string]: ParseRule;
};

type ParsedValue =
  | string
  | null
  | Array<ParsedValue>
  | { [key: string]: ParsedValue };

export type ParsedResult = {
  [key: string]: ParsedValue;
};

type NormalizedOutput =
  | { kind: "text" }
  | { kind: "html" }
  | { kind: "attr"; attr: string }
  | { kind: "nested"; rules: ReadonlyMap<string, NormalizedRule> };

interface NormalizedRule {
  selector: string;
  type: "item" | "list";
  output: NormalizedOutput;
}

function isPlainObject(value: unknown): value is object {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isValidCssSelector(selector: string): boolean {
  // Cheerio parses strings starting with '<' as HTML fragments and creates
  // synthetic DOM nodes instead of querying the document.
  if (selector.startsWith("<")) {
    return false;
  }
  try {
    EMPTY_DOC(selector);
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds the last `@` that sits outside `[...]` attribute selectors and quotes.
 * This lets selectors like `a[href*="user@example.com"]@href` resolve cleanly
 * to selector `a[href*="user@example.com"]` and attribute `href`, while
 * `a[href*="user@example.com"]` keeps `output: "text"`.
 */
function findTopLevelAtIndex(raw: string): number {
  let bracketDepth = 0;
  let quote: '"' | "'" | null = null;
  let lastAt = -1;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length) {
      i++;
      continue;
    }

    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]" && bracketDepth > 0) {
      bracketDepth--;
    } else if (ch === "@" && bracketDepth === 0) {
      lastAt = i;
    }
  }

  return lastAt;
}

type ShorthandParseOutcome =
  | { ok: true; selector: string; output: "text" | { attr: string } }
  | { ok: false; error: string };

function parseShorthandRule(raw: string): ShorthandParseOutcome {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: "Rule selector must not be empty" };
  }

  const atIndex = findTopLevelAtIndex(trimmed);
  if (atIndex !== -1) {
    const selector = trimmed.slice(0, atIndex).trim();
    const attrName = trimmed.slice(atIndex + 1).trim();

    if (selector.length === 0) {
      return {
        ok: false,
        error: "Shorthand rule must include a CSS selector before '@'",
      };
    }
    if (selector.length > MAX_PARSE_SELECTOR_LENGTH) {
      return {
        ok: false,
        error: `CSS selector must be at most ${MAX_PARSE_SELECTOR_LENGTH} characters`,
      };
    }
    if (attrName.length === 0 || !ATTR_NAME_RE.test(attrName)) {
      return {
        ok: false,
        error: `Invalid attribute name "${attrName}" after '@'`,
      };
    }
    if (!isValidCssSelector(selector)) {
      return { ok: false, error: `Invalid CSS selector: "${selector}"` };
    }

    return { ok: true, selector, output: { attr: attrName } };
  }

  if (trimmed.length > MAX_PARSE_SELECTOR_LENGTH) {
    return {
      ok: false,
      error: `CSS selector must be at most ${MAX_PARSE_SELECTOR_LENGTH} characters`,
    };
  }
  if (!isValidCssSelector(trimmed)) {
    return { ok: false, error: `Invalid CSS selector: "${trimmed}"` };
  }

  return { ok: true, selector: trimmed, output: "text" };
}

function validateSelector(selector: unknown): string | null {
  if (typeof selector !== "string") {
    return "Selector must be a string";
  }
  const trimmed = selector.trim();
  if (trimmed.length === 0) {
    return "Selector must not be empty";
  }
  if (trimmed.length > MAX_PARSE_SELECTOR_LENGTH) {
    return `CSS selector must be at most ${MAX_PARSE_SELECTOR_LENGTH} characters`;
  }
  if (!isValidCssSelector(trimmed)) {
    return `Invalid CSS selector: "${trimmed}"`;
  }
  return null;
}

function parseRulesTree(
  value: unknown,
  depth: number,
  state: { fieldCount: number; hasError: boolean },
  ctx: z.RefinementCtx,
  path: Array<string | number>,
): ParseRules | null {
  const fail = (message: string, issuePath: Array<string | number>): void => {
    state.hasError = true;
    ctx.addIssue({
      code: "custom",
      message,
      path: issuePath,
    });
  };

  if (!isPlainObject(value)) {
    fail("Parse rules must be a non-empty object", path);
    return null;
  }

  const entries = Object.entries(value);
  if (entries.length === 0) {
    fail("Parse rules must contain at least one field", path);
    return null;
  }

  const out: ParseRules = {};

  for (const [key, rule] of entries) {
    const fieldPath = [...path, key];

    if (key.trim().length === 0 || FORBIDDEN_RULE_KEYS.has(key)) {
      fail(`Invalid parse rule field name "${key}"`, fieldPath);
      continue;
    }

    state.fieldCount++;
    if (state.fieldCount > MAX_PARSE_FIELDS) {
      fail(
        `Parse rules cannot exceed ${MAX_PARSE_FIELDS} total fields`,
        fieldPath,
      );
      return null;
    }

    if (typeof rule === "string") {
      const parsed = parseShorthandRule(rule);
      if (!parsed.ok) {
        fail(parsed.error, fieldPath);
        continue;
      }
      out[key] = rule;
      continue;
    }

    if (!isPlainObject(rule)) {
      fail(
        "Each parse rule must be a CSS selector string or a rule object",
        fieldPath,
      );
      continue;
    }

    const propMap = new Map<string, unknown>(Object.entries(rule));
    for (const propKey of propMap.keys()) {
      if (!ALLOWED_RULE_OBJECT_KEYS.has(propKey)) {
        fail(`Unrecognized key "${propKey}" in parse rule`, [
          ...fieldPath,
          propKey,
        ]);
      }
    }

    const rawSelector = propMap.get("selector");
    const selectorError = validateSelector(rawSelector);
    if (selectorError !== null || typeof rawSelector !== "string") {
      fail(selectorError ?? "Selector must be a string", [
        ...fieldPath,
        "selector",
      ]);
      continue;
    }

    const rawType = propMap.get("type");
    let parsedType: "item" | "list" | undefined;
    if (rawType === undefined) {
      parsedType = undefined;
    } else if (rawType === "item" || rawType === "list") {
      parsedType = rawType;
    } else {
      fail('Rule type must be "item" or "list"', [...fieldPath, "type"]);
      continue;
    }

    const rawOutput = propMap.get("output");
    let parsedOutput: ParseRuleObject["output"];
    if (rawOutput === undefined) {
      parsedOutput = undefined;
    } else if (typeof rawOutput === "string") {
      if (rawOutput === "text" || rawOutput === "html") {
        parsedOutput = rawOutput;
      } else if (rawOutput.startsWith("@")) {
        const attrName = rawOutput.slice(1);
        if (attrName.length === 0 || !ATTR_NAME_RE.test(attrName)) {
          fail(`Invalid attribute name "${attrName}" in output`, [
            ...fieldPath,
            "output",
          ]);
          continue;
        }
        parsedOutput = `@${attrName}`;
      } else {
        fail('Rule output string must be "text", "html", or "@<attribute>"', [
          ...fieldPath,
          "output",
        ]);
        continue;
      }
    } else if (isPlainObject(rawOutput)) {
      if (depth >= MAX_PARSE_DEPTH) {
        fail(
          `Parse rules cannot exceed maximum nesting depth of ${MAX_PARSE_DEPTH}`,
          [...fieldPath, "output"],
        );
        continue;
      }
      const nested = parseRulesTree(rawOutput, depth + 1, state, ctx, [
        ...fieldPath,
        "output",
      ]);
      if (nested === null) {
        continue;
      }
      parsedOutput = nested;
    } else {
      fail(
        'Rule output must be "text", "html", "@<attribute>", or a nested rules object',
        [...fieldPath, "output"],
      );
      continue;
    }

    const parsedRule: ParseRuleObject = { selector: rawSelector };
    if (parsedType !== undefined) {
      parsedRule.type = parsedType;
    }
    if (parsedOutput !== undefined) {
      parsedRule.output = parsedOutput;
    }
    out[key] = parsedRule;
  }

  return state.hasError ? null : out;
}

export const parseRulesSchema: z.ZodType<ParseRules> = z
  .unknown()
  .transform((val, ctx) => {
    const state = { fieldCount: 0, hasError: false };
    const parsed = parseRulesTree(val, 1, state, ctx, []);
    if (parsed === null || state.hasError) {
      return z.NEVER;
    }
    return parsed;
  });

export const parseFormatWithOptions = z.strictObject({
  type: z.literal("parse"),
  rules: parseRulesSchema,
});

export type ParseFormatWithOptions = z.output<typeof parseFormatWithOptions>;

function normalizeRule(rule: ParseRule): NormalizedRule {
  if (typeof rule === "string") {
    const parsed = parseShorthandRule(rule);
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    return {
      selector: parsed.selector,
      type: "item",
      output:
        parsed.output === "text"
          ? { kind: "text" }
          : { kind: "attr", attr: parsed.output.attr },
    };
  }

  const selector = rule.selector.trim();
  const type = rule.type ?? "item";
  const rawOutput = rule.output ?? "text";

  let output: NormalizedOutput;
  if (typeof rawOutput === "string") {
    if (rawOutput === "text") {
      output = { kind: "text" };
    } else if (rawOutput === "html") {
      output = { kind: "html" };
    } else if (rawOutput.startsWith("@")) {
      output = { kind: "attr", attr: rawOutput.slice(1) };
    } else {
      throw new Error(
        'Rule output string must be "text", "html", or "@<attribute>"',
      );
    }
  } else {
    output = { kind: "nested", rules: normalizeRules(rawOutput) };
  }

  return { selector, type, output };
}

function normalizeRules(rules: ParseRules): Map<string, NormalizedRule> {
  const out = new Map<string, NormalizedRule>();
  for (const [key, rule] of Object.entries(rules)) {
    if (FORBIDDEN_RULE_KEYS.has(key)) {
      continue;
    }
    out.set(key, normalizeRule(rule));
  }
  return out;
}

function normalizeText(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim();
}

function selectElements(
  $: CheerioAPI,
  scope: Cheerio<AnyNode> | null,
  selector: string,
): Cheerio<AnyNode> {
  if (scope === null) {
    return $(selector);
  }
  return scope.find(selector);
}

// The text css-select searches in, which is not always what cheerio's text() returns.
function getSearchableText(node: AnyNode): string {
  if (isText(node)) {
    return node.data;
  }
  if (isTag(node) && node.name === "br") {
    return "\n";
  }
  return isTag(node) || isCDATA(node)
    ? node.children.map(getSearchableText).join("")
    : "";
}

/**
 * Drop-in versions of css-select's text pseudo-classes. The built-in ones can
 * read the full text of an ancestor again for every element below it. These
 * remember the answer for elements that contain others, so call `forget` when
 * the document changes.
 */
function createTextPseudos() {
  const checks = new Map<string, Map<Element, boolean>>();
  let remembered = 0;

  const forget = () => {
    checks.clear();
    remembered = 0;
  };

  const createPseudo =
    (name: string, matches: (text: string, search: string) => boolean) =>
    // css-select checks the number of declared parameters. Without any, it
    // accepts the same selectors as for its own versions.
    (...[elem, search]: [elem: Element, search?: string | null]): boolean => {
      const check = () => matches(getSearchableText(elem), String(search));
      if (!elem.children.some(isTag)) {
        return check();
      }
      const key = `${name}:${search}`;
      let results = checks.get(key);
      const known = results?.get(elem);
      if (known !== undefined) {
        return known;
      }
      if (remembered >= MAX_REMEMBERED_TEXT_CHECKS) {
        forget();
        results = undefined;
      }
      if (!results) {
        results = new Map();
        checks.set(key, results);
      }
      const result = check();
      results.set(elem, result);
      remembered++;
      return result;
    };

  return {
    pseudos: {
      contains: createPseudo("contains", (text, search) =>
        text.includes(search),
      ),
      icontains: createPseudo("icontains", (text, search) =>
        text.toLowerCase().includes(search.toLowerCase()),
      ),
    },
    forget,
  };
}

interface ParseBudget {
  remaining: number;
  truncated: boolean;
  onDocumentChange: () => void;
}

function consumeBudget(budget: ParseBudget): boolean {
  if (budget.remaining <= 0) {
    budget.truncated = true;
    return false;
  }
  budget.remaining--;
  return true;
}

function extractElementValue(
  $: CheerioAPI,
  element: Cheerio<AnyNode>,
  output: NormalizedOutput,
  budget: ParseBudget,
): ParsedValue {
  switch (output.kind) {
    case "text":
      return normalizeText(element.text());
    case "html": {
      const html = element.html() ?? "";
      // Reading a template's html makes its content visible to later selectors.
      if (element.is("template")) {
        budget.onDocumentChange();
      }
      return html;
    }
    case "attr": {
      const node = element.get(0);
      const isForeignNamespace =
        node !== undefined &&
        "namespace" in node &&
        typeof node.namespace === "string" &&
        node.namespace.length > 0 &&
        !node.namespace.endsWith("/xhtml");
      const value = isForeignNamespace
        ? element.attr(output.attr)
        : (element.attr(output.attr) ??
          element.attr(output.attr.toLowerCase()));
      return value === undefined ? null : value;
    }
    case "nested":
      return evaluateRules($, element, output.rules, budget);
  }
}

function evaluateRule(
  $: CheerioAPI,
  scope: Cheerio<AnyNode> | null,
  rule: NormalizedRule,
  budget: ParseBudget,
): ParsedValue {
  if (!consumeBudget(budget)) {
    return rule.type === "list" ? [] : null;
  }

  let matched: Cheerio<AnyNode>;
  try {
    matched = selectElements($, scope, rule.selector);
  } catch {
    return rule.type === "list" ? [] : null;
  }

  if (rule.type === "list") {
    const items: Array<ParsedValue> = [];
    const isAttrOutput = rule.output.kind === "attr";

    if (matched.length > budget.remaining) {
      budget.truncated = true;
    }

    const limit = Math.min(matched.length, budget.remaining);
    for (let i = 0; i < limit; i++) {
      if (!consumeBudget(budget)) {
        break;
      }
      const node = matched.get(i);
      if (!node) {
        continue;
      }
      const value = extractElementValue($, $(node), rule.output, budget);
      if (isAttrOutput && value === null) {
        continue;
      }
      items.push(value);
    }
    return items;
  }

  if (matched.length === 0) {
    return null;
  }

  return extractElementValue($, matched.first(), rule.output, budget);
}

function evaluateRules(
  $: CheerioAPI,
  scope: Cheerio<AnyNode> | null,
  rules: ReadonlyMap<string, NormalizedRule>,
  budget: ParseBudget,
): ParsedResult {
  const entries: Array<[string, ParsedValue]> = [];
  for (const [key, rule] of rules) {
    entries.push([key, evaluateRule($, scope, rule, budget)]);
  }
  return Object.fromEntries(entries);
}

export interface ParseExecutionResult {
  parsed: ParsedResult;
  truncated: boolean;
}

/**
 * Deterministically extracts structured JSON from HTML using declarative CSS
 * rules, enforcing a bounded evaluation budget to prevent combinatorial blowup.
 */
export function executeParseRules(
  html: string,
  rules: ParseRules,
  maxEvaluations: number = MAX_PARSE_EVALUATIONS,
): ParseExecutionResult {
  const normalized = normalizeRules(rules);
  const { pseudos, forget } = createTextPseudos();
  const $ = load(html, { pseudos });
  const budget: ParseBudget = {
    remaining: Math.max(1, maxEvaluations),
    truncated: false,
    onDocumentChange: forget,
  };
  const parsed = evaluateRules($, null, normalized, budget);
  return { parsed, truncated: budget.truncated };
}

/**
 * Deterministically extracts structured JSON from HTML using declarative CSS rules.
 */
export function parseHtmlWithRules(
  html: string,
  rules: ParseRules,
): ParsedResult {
  return executeParseRules(html, rules).parsed;
}
