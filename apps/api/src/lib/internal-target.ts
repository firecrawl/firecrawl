import { promises as dnsPromises } from "node:dns";
import IPAddr from "ipaddr.js";
import { config } from "../config";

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

async function lookupAnswers(host: string): Promise<Array<string>> {
  const answers = await Promise.allSettled([
    resolver.resolve4(host),
    resolver.resolve6(host),
  ]);
  const addresses = answers.flatMap(answer =>
    answer.status === "fulfilled" ? answer.value : [],
  );
  if (
    addresses.length > 0 ||
    !answers.every(answer => NO_ANSWER_CODES.has(errorCode(answer) ?? ""))
  ) {
    return addresses;
  }
  // Direct queries skip the resolv.conf search list, which is how short
  // cluster names resolve; getaddrinfo applies it.
  try {
    const results = await dnsPromises.lookup(host, { all: true });
    return results.map(result => result.address);
  } catch {
    return [];
  }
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
  const now = Date.now();
  const cached = dnsCache.get(host);
  if (cached && cached.expiresAt > now) {
    return cached.internal;
  }
  const internal = (await lookupAnswers(host)).some(isInternalAddress);
  if (dnsCache.size >= DNS_CACHE_MAX_ENTRIES) {
    dnsCache.clear();
  }
  dnsCache.set(host, { internal, expiresAt: now + DNS_CACHE_TTL_MS });
  return internal;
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
