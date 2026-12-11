import dns, { LookupAddress } from 'dns';
import { lookup } from 'dns/promises';
import IPAddr from 'ipaddr.js';
import { PrepareRequestFunction, RequestError } from 'proxy-chain';

type Resolver = (hostname: string) => Promise<LookupAddress[]>;

const defaultResolver: Resolver = (hostname) => lookup(hostname, { all: true });

// Names that only resolve inside a private network or the local host.
const INTERNAL_HOST_SUFFIXES = [
  'localhost',
  'local',
  'localdomain',
  'internal',
  'intranet',
  'svc',
  'home.arpa',
];

const isInternalHostname = (host: string): boolean =>
  INTERNAL_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );

// Not globally routable, though ipaddr.js labels them unicast: local-use
// translation (RFC 8215), deprecated site-local, documentation (RFC 9637).
const NON_GLOBAL_IPV6_PREFIXES = [
  '64:ff9b:1::/48',
  'fec0::/10',
  '3fff::/20',
].map((cidr) => IPAddr.IPv6.parseCIDR(cidr));

/** Public unicast only; IPv4-mapped IPv6 is judged by its IPv4 address. */
export const isPublicAddress = (address: string): boolean => {
  if (!IPAddr.isValid(address)) return false;
  const ip = IPAddr.process(address);
  if (ip.range() !== 'unicast') return false;
  return !(
    ip instanceof IPAddr.IPv6 &&
    NON_GLOBAL_IPV6_PREFIXES.some((range) => ip.match(range))
  );
};

type HostClass =
  | { kind: 'public'; addresses: LookupAddress[] }
  | { kind: 'private' }
  | { kind: 'unresolved' };

/**
 * Resolves `hostname` once. `public` carries the addresses when all of them
 * are public unicast; `private` covers internal names and any non-public
 * answer; `unresolved` is a failed or empty lookup.
 */
export const classifyHost = async (
  hostname: string,
  resolve: Resolver = defaultResolver,
): Promise<HostClass> => {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!host || isInternalHostname(host)) return { kind: 'private' };

  let addresses: LookupAddress[];
  if (IPAddr.isValid(host)) {
    const ip = IPAddr.parse(host);
    addresses = [
      { address: ip.toString(), family: ip.kind() === 'ipv6' ? 6 : 4 },
    ];
  } else {
    try {
      addresses = await resolve(host);
    } catch {
      return { kind: 'unresolved' };
    }
  }
  if (addresses.length === 0) return { kind: 'unresolved' };
  if (addresses.some((a) => !isPublicAddress(a.address))) {
    return { kind: 'private' };
  }
  return { kind: 'public', addresses };
};

/** The public addresses of `hostname`, or null when it is not public. */
export const resolvePublicAddresses = async (
  hostname: string,
  resolve: Resolver = defaultResolver,
): Promise<LookupAddress[] | null> => {
  const result = await classifyHost(hostname, resolve);
  return result.kind === 'public' ? result.addresses : null;
};

/**
 * A `dns.lookup` replacement that answers only with addresses that were
 * already checked, so the socket connects to the address the guard approved
 * and Node never resolves the host a second time.
 */
export const pinnedLookup = (addresses: LookupAddress[]): typeof dns.lookup =>
  ((
    _hostname: string,
    opts: dns.LookupOptions,
    cb: (
      err: NodeJS.ErrnoException | null,
      address?: string | LookupAddress[],
      family?: number,
    ) => void,
  ) => {
    const family = opts.family;
    const matches =
      family === 4 || family === 6
        ? addresses.filter((a) => a.family === family)
        : addresses;

    process.nextTick(() => {
      if (matches.length === 0) {
        const err: NodeJS.ErrnoException = new Error(
          `No pinned address for family ${family}`,
        );
        err.code = 'ENOTFOUND';
        cb(err);
      } else if (opts.all) {
        cb(null, matches);
      } else {
        cb(null, matches[0].address, matches[0].family);
      }
    });
  }) as typeof dns.lookup;

export const ssrfPrepareRequest =
  ({
    allowLocal,
    upstreamProxyUrl,
    resolve,
    onDenied,
    requireToken = false,
  }: {
    allowLocal: boolean;
    upstreamProxyUrl?: string;
    resolve?: Resolver;
    onDenied?: (hostname: string, token: string) => void;
    requireToken?: boolean;
  }): PrepareRequestFunction =>
  async ({ hostname, username }) => {
    if (allowLocal) return { upstreamProxyUrl };
    if (requireToken && !username) return { requestAuthentication: true };

    const host = await classifyHost(hostname, resolve);
    if (host.kind === 'private') {
      onDenied?.(hostname, username);
      throw new RequestError(
        'Blocked: target resolves to a private/internal address',
        403,
      );
    }
    if (host.kind === 'unresolved') {
      throw new RequestError('Target host could not be resolved', 502);
    }
    const addresses = host.addresses;
    // With an upstream proxy, proxy-chain uses dnsLookup for the proxy host,
    // and the upstream proxy resolves the target itself. That proxy must
    // enforce its own egress policy; this check is only a pre-check there.
    if (upstreamProxyUrl) return { upstreamProxyUrl };
    return { dnsLookup: pinnedLookup(addresses) };
  };

// Cloud instance metadata services require one of these request headers.
const METADATA_REQUEST_HEADERS = new Set([
  'metadata',
  'metadata-flavor',
  'x-google-metadata-request',
  'x-aws-ec2-metadata-token',
  'x-aws-ec2-metadata-token-ttl-seconds',
]);

/** Drops cloud instance metadata request headers, matched case-insensitively. */
export const stripMetadataRequestHeaders = (
  headers: Record<string, string>,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => !METADATA_REQUEST_HEADERS.has(name.trim().toLowerCase()),
    ),
  );
