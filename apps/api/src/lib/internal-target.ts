import { promises as dnsPromises } from "node:dns";
import fs from "node:fs";
import IPAddr from "ipaddr.js";
import { config } from "../config";
import { logger } from "./logger";

// Labelled unicast by ipaddr.js but not globally routable.
const NON_GLOBAL_IPV6_PREFIXES = [
  "::/96",
  "64:ff9b:1::/48",
  "fec0::/10",
  "3fff::/20",
].map(cidr => IPAddr.IPv6.parseCIDR(cidr));

const INTERNAL_HOSTNAMES = new Set([
  "metadata",
  "metadata.goog",
  "metadata.google.internal",
]);

const INTERNAL_HOST_SUFFIXES = [
  "localhost",
  "local",
  "localdomain",
  "internal",
  "intranet",
  "svc",
  "cluster.local",
  "home.arpa",
];

const DNS_TIMEOUT_MS = 2000;
const DNS_CACHE_TTL_MS = 60_000;
const DNS_CACHE_MAX_ENTRIES = 10_000;
const NO_ANSWER_CODES = new Set(["ENOTFOUND", "ENODATA"]);

/** Whether outbound destination validation is enforced for this deployment. */
export function isInternalTargetBlockingEnabled(): boolean {
  return config.BLOCK_INTERNAL_TARGETS === true;
}

function normalizeHost(hostname: string): string {
  return hostname
    .trim()
    .replaceAll(/^\[|\]$/g, "")
    .replace(/\.+$/, "")
    .toLowerCase();
}

/** True for any IP address outside public unicast, IPv4-mapped IPv6 included. */
export function isInternalAddress(address: string): boolean {
  const host = normalizeHost(address);
  if (!IPAddr.isValid(host)) {
    return false;
  }
  const ip = IPAddr.process(host);
  if (ip.range() !== "unicast") {
    return true;
  }
  return (
    ip instanceof IPAddr.IPv6 &&
    NON_GLOBAL_IPV6_PREFIXES.some(range => ip.match(range))
  );
}

/** True for IP literals and names that only make sense inside a private network. */
export function isInternalHostname(hostname: string): boolean {
  const host = normalizeHost(hostname);
  if (!host) {
    return true;
  }
  if (IPAddr.isValid(host)) {
    return isInternalAddress(host);
  }
  if (!host.includes(".") || INTERNAL_HOSTNAMES.has(host)) {
    return true;
  }
  return INTERNAL_HOST_SUFFIXES.some(
    suffix => host === suffix || host.endsWith("." + suffix),
  );
}

/** Syntactic check of a URL's host; malformed URLs are left to other validators. */
export function isInternalUrl(url: string): boolean {
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    return false;
  }
  return isInternalHostname(hostname);
}

const resolver = new dnsPromises.Resolver({
  timeout: DNS_TIMEOUT_MS,
  tries: 1,
});

const dnsCache = new Map<string, { internal: boolean; expiresAt: number }>();

function errorCode(result: PromiseSettledResult<unknown>): string | undefined {
  if (result.status !== "rejected") {
    return undefined;
  }
  const reason: unknown = result.reason;
  return reason instanceof Error && "code" in reason
    ? String(reason.code)
    : undefined;
}

type ResolvConf = { search: Array<string>; ndots: number };

let resolvConf: ResolvConf | undefined;

function readResolvConf(): ResolvConf {
  if (resolvConf) {
    return resolvConf;
  }
  const conf: ResolvConf = { search: [], ndots: 1 };
  try {
    for (const line of fs
      .readFileSync("/etc/resolv.conf", "utf8")
      .split("\n")) {
      const [keyword, ...values] = line.trim().split(/\s+/);
      if (keyword === "search" || keyword === "domain") {
        conf.search = values.map(value => normalizeHost(value)).filter(Boolean);
      } else if (keyword === "options") {
        for (const value of values) {
          const match = /^ndots:(\d+)$/.exec(value);
          if (match) {
            conf.ndots = Number(match[1]);
          }
        }
      }
    }
  } catch {
    // No resolv.conf: no search list to apply.
  }
  resolvConf = conf;
  return conf;
}

type Answers = {
  addresses: Array<string>;
  definitive: boolean;
  noAnswer: boolean;
};

function isNoAnswer(answer: PromiseSettledResult<Array<string>>): boolean {
  return NO_ANSWER_CODES.has(errorCode(answer) ?? "");
}

async function queryHost(host: string): Promise<Answers> {
  const answers = await Promise.allSettled([
    resolver.resolve4(host),
    resolver.resolve6(host),
  ]);
  return {
    addresses: answers.flatMap(answer =>
      answer.status === "fulfilled" ? answer.value : [],
    ),
    definitive: answers.every(
      answer => answer.status === "fulfilled" || isNoAnswer(answer),
    ),
    noAnswer: answers.every(isNoAnswer),
  };
}

/** Addresses for the host, and whether the answer is definitive enough to cache. */
async function lookupAnswers(
  host: string,
): Promise<{ addresses: Array<string>; definitive: boolean }> {
  const direct = await queryHost(host);
  if (!direct.noAnswer) {
    return direct;
  }
  // Direct queries skip the resolv.conf search list, which is how short
  // cluster names resolve, so expand it here on the same resolver.
  const { search, ndots } = readResolvConf();
  if (host.split(".").length - 1 >= ndots) {
    return direct;
  }
  const expanded = await Promise.all(
    search.map(suffix => queryHost(`${host}.${suffix}`)),
  );
  return {
    addresses: expanded.flatMap(answer => answer.addresses),
    definitive: expanded.every(answer => answer.definitive),
  };
}

const inFlight = new Map<string, Promise<boolean>>();

async function lookupIsInternal(host: string): Promise<boolean> {
  const startedAt = Date.now();
  const { addresses, definitive } = await lookupAnswers(host);
  const internal = addresses.some(isInternalAddress);
  if (internal || definitive) {
    if (dnsCache.size >= DNS_CACHE_MAX_ENTRIES) {
      dnsCache.clear();
    }
    dnsCache.set(host, {
      internal,
      expiresAt: Date.now() + DNS_CACHE_TTL_MS,
    });
  } else {
    logger.debug("Destination DNS check was inconclusive", {
      module: "internal-target",
      durationMs: Date.now() - startedAt,
    });
  }
  return internal;
}

/**
 * True when any A or AAAA answer for the hostname is internal. Lookup failures
 * return false so that DNS errors keep their existing handling downstream.
 */
async function resolvesToInternalAddress(hostname: string): Promise<boolean> {
  const host = normalizeHost(hostname);
  if (!host || IPAddr.isValid(host)) {
    return false;
  }
  const cached = dnsCache.get(host);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.internal;
  }
  let pending = inFlight.get(host);
  if (!pending) {
    pending = lookupIsInternal(host).finally(() => inFlight.delete(host));
    inFlight.set(host, pending);
  }
  return pending;
}

/** Full destination check on one or more URLs: literal, hostname rules, then DNS once per host. */
export async function isInternalDestination(
  urls: string | Array<string>,
): Promise<boolean> {
  const hostnames = new Set<string>();
  for (const url of Array.isArray(urls) ? urls : [urls]) {
    try {
      hostnames.add(normalizeHost(new URL(url).hostname));
    } catch {
      continue;
    }
  }
  const hosts = [...hostnames];
  if (hosts.some(isInternalHostname)) {
    return true;
  }
  const answers = await Promise.all(hosts.map(resolvesToInternalAddress));
  return answers.includes(true);
}
