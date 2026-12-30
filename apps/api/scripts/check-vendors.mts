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
  TEST_ONLY_DEPENDENCIES,
} from "./reviewed-vendors.mts";
import { VENDORS } from "../src/lib/vendor-registry.ts";

const ROOT = join(import.meta.dirname, "..");
const SRC = join(ROOT, "src");
const CONFIG_FILE = "src/config.ts";
// Reads the keys its callers declare with defineEnv.
const ENV_READER = "src/service/env.ts";

function files(dir: string): Array<string> {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : files(path);
    }
    return /\.[mc]?[jt]s$/.test(entry.name) &&
      !/\.(?:test|d)\.[mc]?[jt]s$/.test(entry.name)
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

const vendorIds = new Set<string>([NOT_A_VENDOR, ...Object.keys(VENDORS)]);
const usedVendorIds = new Set<string>();
function checkReviewed(
  list: string,
  entries: Readonly<Record<string, readonly [string, string]>>,
): void {
  for (const [name, [vendor, reason]] of Object.entries(entries)) {
    usedVendorIds.add(vendor);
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
for (const vendor of Object.keys(VENDORS)) {
  if (!usedVendorIds.has(vendor)) {
    problems.push(`VENDORS: ${vendor} has no reviewed entry`);
  }
}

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
for (const name of TEST_ONLY_DEPENDENCIES) {
  if (!runtimeDependencies.has(name)) {
    problems.push(
      `TEST_ONLY_DEPENDENCIES: ${name} is not a runtime dependency`,
    );
  }
}

const HOLE = "\uE000";

function isConcatenation(node: ts.Node): node is ts.BinaryExpression {
  return (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  );
}

// A literal's text with each substitution or non-literal operand of a
// string concatenation replaced by HOLE.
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
  if (isConcatenation(node) && !isConcatenation(node.parent)) {
    const parts: Array<string> = [];
    const flatten = (part: ts.Node): void => {
      if (isConcatenation(part)) {
        flatten(part.left);
        flatten(part.right);
        return;
      }
      parts.push(literalText(part) ?? HOLE);
    };
    flatten(node);
    return parts.join("");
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
    ...text.matchAll(/(?:\b(?:https?|wss?)|\uE000):\/\/[^\s"'`<>(),;[\]{}]+/gi),
  ].flatMap(([url]) => {
    const authority = url.slice(url.indexOf("://") + 3).split(/[/?#]/)[0];
    const host = authority
      .slice(authority.lastIndexOf("@") + 1)
      .replace(/:[\d\uE000]*$/, "")
      .replace(/\uE000+$/, "")
      .replace(/\.$/, "")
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

function packageOf(specifier: string): string {
  return specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");
}

function importedPackage(node: ts.Node): string | undefined {
  if (
    (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
    node.moduleSpecifier !== undefined &&
    ts.isStringLiteral(node.moduleSpecifier)
  ) {
    return packageOf(node.moduleSpecifier.text);
  }
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) &&
        node.expression.text === "require")) &&
    node.arguments[0] !== undefined &&
    ts.isStringLiteralLike(node.arguments[0])
  ) {
    return packageOf(node.arguments[0].text);
  }
  return undefined;
}

function isProcessEnv(node: ts.Node): boolean {
  return node.getText() === "process.env";
}

// Env keys read or declared at node. undefined marks a read whose key is
// not a literal.
function envKeysOf(
  node: ts.Node,
  declaresEnv: boolean,
): Array<string | undefined> {
  if (declaresEnv && ts.isPropertyAssignment(node)) {
    return ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)
      ? [node.name.text]
      : [];
  }
  if (ts.isPropertyAccessExpression(node) && isProcessEnv(node.expression)) {
    return [node.name.text];
  }
  if (ts.isElementAccessExpression(node) && isProcessEnv(node.expression)) {
    return ts.isStringLiteralLike(node.argumentExpression)
      ? [node.argumentExpression.text]
      : [undefined];
  }
  if (
    ts.isObjectBindingPattern(node) &&
    ts.isVariableDeclaration(node.parent) &&
    node.parent.initializer !== undefined &&
    isProcessEnv(node.parent.initializer)
  ) {
    return node.elements.map(element => {
      if (element.dotDotDotToken !== undefined) {
        return undefined;
      }
      const property = element.propertyName ?? element.name;
      if (ts.isComputedPropertyName(property)) {
        return ts.isStringLiteralLike(property.expression)
          ? property.expression.text
          : undefined;
      }
      return ts.isIdentifier(property) || ts.isStringLiteral(property)
        ? property.text
        : undefined;
    });
  }
  return [];
}

const ENV_KEY =
  /^[A-Z][A-Z0-9_]*_(?:KEYS?|TOKENS?|SECRETS?|PASS|PASSWORD|USER|USERNAME|CREDENTIALS?|URLS?|URIS?|DSN|HOSTS?|HOSTNAME|SERVER|ENDPOINTS?)(?:_[A-Z0-9]+)*$/;
const seenHosts = new Set<string>();
const seenEnvKeys = new Set<string>();
const seenDocumentationFiles = new Set<string>();
for (const path of files(SRC)) {
  const file = relative(ROOT, path).replaceAll("\\", "/");
  const source = ts.createSourceFile(
    file,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const all = nodes(source);
  const declaresEnv =
    file === CONFIG_FILE ||
    all.some(
      node =>
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "defineEnv",
    );
  for (const node of all) {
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
    const imported = importedPackage(node);
    if (imported !== undefined && TEST_ONLY_DEPENDENCIES.has(imported)) {
      problems.push(`${where(node)}: ${imported} is reviewed for tests only`);
    }
    for (const envKey of envKeysOf(node, declaresEnv)) {
      if (envKey === undefined) {
        if (file !== ENV_READER) {
          problems.push(
            `${where(node)}: reads an env key that is not a literal`,
          );
        }
      } else if (ENV_KEY.test(envKey)) {
        seenEnvKeys.add(envKey);
        if (!Object.hasOwn(ENV_KEYS, envKey)) {
          problems.push(`${where(node)}: env key ${envKey} is not reviewed`);
        }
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
