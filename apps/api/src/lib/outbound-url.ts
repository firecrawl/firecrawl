import dns from "node:dns";
import type { LookupFunction } from "node:net";
import IPAddr from "ipaddr.js";
import { TransportableError } from "./error";
import type { ErrorCode } from "./error";

export class InsecureConnectionError extends TransportableError {
  static readonly codes: ReadonlyArray<ErrorCode> = [
    "SCRAPE_UNSAFE_DESTINATION",
  ];

  constructor() {
    super("SCRAPE_UNSAFE_DESTINATION", "Connection violated security rules.");
  }

  get endsEngineLoop(): boolean {
    return true;
  }

  get stopsCrawlRetry(): boolean {
    return true;
  }

  get httpStatus(): number {
    return 403;
  }

  serialize() {
    return super.serialize();
  }

  static deserialize(
    _: ErrorCode,
    data: ReturnType<typeof this.prototype.serialize>,
  ) {
    const error = new InsecureConnectionError();
    error.stack = data.stack;
    return error;
  }
}

// Not globally routable, though ipaddr.js labels them unicast: local-use
// translation (RFC 8215), deprecated site-local, documentation (RFC 9637).
const NON_GLOBAL_IPV6_PREFIXES = [
  "64:ff9b:1::/48",
  "fec0::/10",
  "3fff::/20",
].map(cidr => IPAddr.IPv6.parseCIDR(cidr));

/** True for any address outside public unicast, IPv4-mapped IPv6 included. */
export function isIPPrivate(address: string): boolean {
  const host = address.replaceAll(/^\[|\]$/g, "");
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

// Names that only resolve inside a private network or the local host.
const INTERNAL_HOST_SUFFIXES = [
  "localhost",
  "local",
  "localdomain",
  "internal",
  "intranet",
  "svc",
  "home.arpa",
];

function isInternalHostname(hostname: string): boolean {
  const host = hostname
    .replaceAll(/^\[|\]$/g, "")
    .replace(/\.+$/, "")
    .toLowerCase();
  if (!host) {
    return true;
  }
  if (isIPPrivate(host)) {
    return true;
  }
  return INTERNAL_HOST_SUFFIXES.some(
    suffix => host === suffix || host.endsWith("." + suffix),
  );
}

/** Validate URL syntax and literal destinations before queueing or dispatching.
 * DNS names must additionally be checked by the transport that opens the socket.
 */
export function assertSafeOutboundUrl(
  value: string | URL,
  allowPrivate = false,
): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new InsecureConnectionError();
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new InsecureConnectionError();
  }
  if (!allowPrivate && isInternalHostname(url.hostname)) {
    throw new InsecureConnectionError();
  }
  return url;
}

export function isSafeOutboundUrl(
  value: string,
  allowPrivate = false,
): boolean {
  try {
    assertSafeOutboundUrl(value, allowPrivate);
    return true;
  } catch {
    return false;
  }
}

type Resolve = (hostname: string) => Promise<Array<dns.LookupAddress>>;
const defaultResolve: Resolve = hostname =>
  dns.promises.lookup(hostname, { all: true });

/** Defense in depth before handing a URL to another service. The receiving
 * service still has to validate its own DNS results and every redirect hop.
 */
export async function assertSafeOutboundDestination(
  value: string,
  allowPrivate = false,
  resolve: Resolve = defaultResolve,
): Promise<void> {
  const url = assertSafeOutboundUrl(value, allowPrivate);
  if (allowPrivate) {
    return;
  }
  await resolvePublicOutboundAddresses(url, resolve);
}

// A slow resolver must not hold up the request; the engine's own connection
// check still applies when the pre-check gives up.
const PRECHECK_LOOKUP_TIMEOUT_MS = 3000;

/** Like assertSafeOutboundDestination, but a name that does not resolve here
 * passes, so the engine that fetches it reports the DNS failure itself. Only a
 * private answer is rejected.
 */
export async function assertNoPrivateResolution(
  value: string,
  allowPrivate = false,
  resolve: Resolve = defaultResolve,
): Promise<void> {
  const url = assertSafeOutboundUrl(value, allowPrivate);
  if (allowPrivate) {
    return;
  }
  const hostname = url.hostname.replaceAll(/^\[|\]$/g, "");
  if (IPAddr.isValid(hostname)) {
    return;
  }
  let addresses: Array<dns.LookupAddress>;
  let timer: NodeJS.Timeout | undefined;
  try {
    addresses = await Promise.race([
      resolve(hostname),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("lookup timed out")),
          PRECHECK_LOOKUP_TIMEOUT_MS,
        );
      }),
    ]);
  } catch {
    return;
  } finally {
    clearTimeout(timer);
  }
  if (
    addresses.some(
      ({ address }) => !IPAddr.isValid(address) || isIPPrivate(address),
    )
  ) {
    throw new InsecureConnectionError();
  }
}

/** assertNoPrivateResolution over several URLs, resolving each host once. */
export async function assertNoPrivateResolutionAll(
  values: Iterable<string>,
  allowPrivate = false,
  resolve: Resolve = defaultResolve,
): Promise<void> {
  const seenHosts = new Set<string>();
  for (const value of values) {
    const url = assertSafeOutboundUrl(value, allowPrivate);
    if (seenHosts.has(url.hostname)) {
      continue;
    }
    seenHosts.add(url.hostname);
    await assertNoPrivateResolution(url.href, allowPrivate, resolve);
  }
}

/** Return the same validated addresses the transport must connect to. */
export async function resolvePublicOutboundAddresses(
  value: string | URL,
  resolve: Resolve = defaultResolve,
): Promise<Array<dns.LookupAddress>> {
  const url = assertSafeOutboundUrl(value);
  const hostname = url.hostname.replaceAll(/^\[|\]$/g, "");
  if (IPAddr.isValid(hostname)) {
    return [
      {
        address: hostname,
        family: IPAddr.parse(hostname).kind() === "ipv6" ? 6 : 4,
      },
    ];
  }
  const addresses = await resolve(hostname);
  if (
    !addresses.length ||
    addresses.some(
      ({ address }) => !IPAddr.isValid(address) || isIPPrivate(address),
    )
  ) {
    throw new InsecureConnectionError();
  }
  return addresses;
}

export type LookupAll = (
  hostname: string,
  options: dns.LookupAllOptions,
  callback: (
    error: NodeJS.ErrnoException | null,
    addresses: Array<dns.LookupAddress>,
  ) => void,
) => void;

const lookupAll: LookupAll = (hostname, options, callback) =>
  dns.lookup(hostname, options, callback);

/** Validate the actual lookup result passed to Node's socket connector. Checking
 * all answers prevents dual-stack fallback from reaching a private address;
 * returning these same answers avoids a second, unvalidated DNS resolution.
 */
export function createSafeLookup(
  allowPrivate: () => boolean,
  resolve: LookupAll = lookupAll,
): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) {
        callback(error, "");
        return;
      }
      if (
        !addresses.length ||
        (!allowPrivate() &&
          addresses.some(
            ({ address }) => !IPAddr.isValid(address) || isIPPrivate(address),
          ))
      ) {
        callback(new InsecureConnectionError(), "");
        return;
      }
      if (options.all) {
        callback(null, addresses);
      } else {
        callback(null, addresses[0].address, addresses[0].family);
      }
    });
  };
}

// Cloud instance metadata services require one of these request headers.
const METADATA_REQUEST_HEADERS = new Set([
  "metadata",
  "metadata-flavor",
  "x-google-metadata-request",
  "x-aws-ec2-metadata-token",
  "x-aws-ec2-metadata-token-ttl-seconds",
]);

/** Drops cloud instance metadata request headers, matched case-insensitively. */
export function stripMetadataRequestHeaders(
  headers: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => !METADATA_REQUEST_HEADERS.has(name.trim().toLowerCase()),
    ),
  );
}
