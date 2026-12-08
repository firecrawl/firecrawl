// Fails when src/ adds a runtime dependency, external host or vendor-looking
// env key that is not listed in scripts/reviewed-vendors.mts.
//
//   node scripts/check-vendors.mts
//
// Comments, *.test.ts, *.d.ts and __tests__/ are not scanned.

/// <reference types="node" />

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { z } from "zod";
import {
  DEPENDENCIES,
  DOCUMENTATION_KEYS,
  ENV_KEYS,
  HOSTS,
  NOT_A_VENDOR,
  VENDORS,
} from "./reviewed-vendors.mts";

const ROOT = join(import.meta.dirname, "..");
const SRC = join(ROOT, "src");
const CONFIG_FILE = "src/config.ts";

function files(dir: string): Array<string> {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : files(path);
    }
    return /\.(ts|mts|cts)$/.test(entry.name) &&
      !/\.test\.|\.d\.ts$/.test(entry.name)
      ? [path]
      : [];
  });
}

function nodes(root: ts.Node): Array<ts.Node> {
  const found: Array<ts.Node> = [];
  const visit = (node: ts.Node) => {
    found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

function where(node: ts.Node): string {
  const source = node.getSourceFile();
  const { line } = source.getLineAndCharacterOfPosition(node.getStart());
  return `${source.fileName}:${line + 1}`;
}

const problems: Array<string> = [];

const vendorIds = new Set<string>([NOT_A_VENDOR, ...VENDORS]);
function checkReviewed(
  list: string,
  entries: Readonly<Record<string, readonly [string, string]>>,
): void {
  for (const [name, [vendor, reason]] of Object.entries(entries)) {
    if (!vendorIds.has(vendor)) {
      problems.push(`${list}["${name}"]: ${vendor} is not in VENDORS`);
    }
    if (reason.trim() === "") {
      problems.push(`${list}["${name}"]: needs a reason`);
    }
  }
}
checkReviewed("DEPENDENCIES", DEPENDENCIES);
checkReviewed("HOSTS", HOSTS);
checkReviewed("ENV_KEYS", ENV_KEYS);

const dependencies = z.record(z.string(), z.string()).optional();
const pkg = z
  .object({ dependencies, optionalDependencies: dependencies })
  .parse(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")));
const runtimeDependencies = new Set(
  Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies }),
);
for (const name of runtimeDependencies) {
  if (!Object.hasOwn(DEPENDENCIES, name)) {
    problems.push(`package.json: dependency ${name} is not reviewed`);
  }
}
for (const name of Object.keys(DEPENDENCIES)) {
  if (!runtimeDependencies.has(name)) {
    problems.push(`DEPENDENCIES["${name}"]: not a runtime dependency`);
  }
}

const HOLE = "\uE000";

// A template literal's text with each substitution replaced by HOLE.
function literalText(node: ts.Node): string | undefined {
  if (ts.isStringLiteralLike(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    return [
      node.head.text,
      ...node.templateSpans.map(span => span.literal.text),
    ].join(HOLE);
  }
  return undefined;
}

function isReviewedHost(host: string): boolean {
  return (
    Object.hasOwn(HOSTS, host) ||
    Object.keys(HOSTS).some(
      reviewed => reviewed.startsWith("*.") && host.endsWith(reviewed.slice(1)),
    )
  );
}

// Hosts in the URLs of a literal. A substitution right after the host is
// read as the port or path; a host built around a substitution is returned
// as *<suffix>.
function hostsIn(text: string): Array<string> {
  return [
    ...text.matchAll(/(?:\b(?:https?|wss?)|\uE000):\/\/[^\s"'`<>]+/g),
  ].flatMap(([url]) => {
    const authority = url.slice(url.indexOf("://") + 3).split(/[/?#]/)[0];
    const host = authority
      .slice(authority.lastIndexOf("@") + 1)
      .replace(/:[\d\uE000]*$/, "")
      .replace(/\uE000$/, "")
      .toLowerCase();
    if (!host.includes(HOLE)) {
      const parsed = URL.parse(`https://${host}`)?.hostname;
      return parsed !== undefined && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(parsed)
        ? [parsed]
        : [];
    }
    const suffix = host.slice(host.lastIndexOf(HOLE) + 1);
    return /^[a-z0-9-]*(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(suffix)
      ? [`*${suffix}`]
      : [];
  });
}

const documentationKeys = new Map<string, string>(
  Object.entries(DOCUMENTATION_KEYS),
);

function isDocumentationLink(node: ts.Node, file: string): boolean {
  const parent = node.parent;
  return (
    documentationKeys.has(file) &&
    ts.isStringLiteralLike(node) &&
    ts.isPropertyAssignment(parent) &&
    parent.initializer === node &&
    (ts.isIdentifier(parent.name) || ts.isStringLiteral(parent.name)) &&
    parent.name.text === documentationKeys.get(file)
  );
}

function envKeyOf(node: ts.Node, inConfig: boolean): string | undefined {
  if (inConfig && ts.isPropertyAssignment(node)) {
    return ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)
      ? node.name.text
      : undefined;
  }
  if (
    (ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)) &&
    node.expression.getText() === "process.env"
  ) {
    if (ts.isPropertyAccessExpression(node)) {
      return node.name.text;
    }
    return ts.isStringLiteralLike(node.argumentExpression)
      ? node.argumentExpression.text
      : undefined;
  }
  return undefined;
}

const ENV_KEY =
  /^[A-Z][A-Z0-9_]*_(?:KEY|TOKEN|SECRET|PASSWORD|USERNAME|URL|URI|HOST|ENDPOINT)$/;
const seenHosts = new Set<string>();
const seenEnvKeys = new Set<string>();
const seenDocumentationFiles = new Set<string>();
for (const path of files(SRC)) {
  const file = relative(ROOT, path);
  const source = ts.createSourceFile(
    file,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  for (const node of nodes(source)) {
    if (isDocumentationLink(node, file)) {
      seenDocumentationFiles.add(file);
      continue;
    }
    const text = literalText(node);
    if (text !== undefined) {
      for (const host of hostsIn(text)) {
        seenHosts.add(host);
        if (!isReviewedHost(host)) {
          problems.push(`${where(node)}: host ${host} is not reviewed`);
        }
      }
    }
    const envKey = envKeyOf(node, file === CONFIG_FILE);
    if (envKey !== undefined && ENV_KEY.test(envKey)) {
      seenEnvKeys.add(envKey);
      if (!Object.hasOwn(ENV_KEYS, envKey)) {
        problems.push(`${where(node)}: env key ${envKey} is not reviewed`);
      }
    }
  }
}

for (const host of Object.keys(HOSTS)) {
  const used = host.startsWith("*.")
    ? [...seenHosts].some(seen => seen.endsWith(host.slice(1)))
    : seenHosts.has(host);
  if (!used) {
    problems.push(`HOSTS["${host}"]: not found in src/`);
  }
}
for (const file of documentationKeys.keys()) {
  if (!seenDocumentationFiles.has(file)) {
    problems.push(
      `DOCUMENTATION_KEYS["${file}"]: no documentation links found`,
    );
  }
}
for (const key of Object.keys(ENV_KEYS)) {
  if (!seenEnvKeys.has(key)) {
    problems.push(`ENV_KEYS["${key}"]: not found in src/`);
  }
}

if (problems.length > 0) {
  process.stderr.write(`${[...new Set(problems)].join("\n")}\n`);
  process.exit(1);
}
