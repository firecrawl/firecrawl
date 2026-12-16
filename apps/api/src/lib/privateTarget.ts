import IPAddr from "ipaddr.js";

const PRIVATE_TARGET_HOSTNAMES = new Set([
  "metadata.google.internal",
  "metadata.goog",
]);

export function isIPPrivate(address: string): boolean {
  if (!IPAddr.isValid(address)) {
    return false;
  }

  const addr = IPAddr.parse(address);
  if (addr.range() !== "unicast") {
    return true;
  }

  // RFC 8215 local-use NAT64 prefix (64:ff9b:1::/48), deprecated site-local
  // (fec0::/10), and deprecated IPv4-compatible IPv6 (::a.b.c.d) report
  // "unicast" in ipaddr.js.
  if (addr instanceof IPAddr.IPv6) {
    const parts = addr.parts;
    if (
      (parts[0] === 0x64 && parts[1] === 0xff_9b && parts[2] === 1) ||
      (parts[0] & 0xff_c0) === 0xfe_c0
    ) {
      return true;
    }
    if (
      parts[0] === 0 &&
      parts[1] === 0 &&
      parts[2] === 0 &&
      parts[3] === 0 &&
      parts[4] === 0 &&
      parts[5] === 0 &&
      (parts[6] !== 0 || parts[7] > 1)
    ) {
      const embedded = `${parts[6] >> 8}.${parts[6] & 0xff}.${parts[7] >> 8}.${parts[7] & 0xff}`;
      return isIPPrivate(embedded);
    }
  }

  return false;
}

export function isPrivateTargetHostname(hostname: string): boolean {
  const normalized = hostname
    .trim()
    .toLowerCase()
    .replaceAll(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (!normalized) {
    return false;
  }

  return (
    isIPPrivate(normalized) ||
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    PRIVATE_TARGET_HOSTNAMES.has(normalized)
  );
}

export function isPrivateTargetUrl(url: string | URL): boolean {
  try {
    const parsed = url instanceof URL ? url : new URL(url);
    return isPrivateTargetHostname(parsed.hostname);
  } catch {
    return false;
  }
}
