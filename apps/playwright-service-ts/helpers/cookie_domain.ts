import ipaddr from 'ipaddr.js';

/**
 * Registrable domain for a Cookie header seeded into Playwright.
 *
 * Returns undefined for IP addresses, single-label hosts, and unparseable
 * URLs so the caller sets a host-only cookie (`{ name, value, url }`).
 * Chromium rejects a domain cookie whose domain is not a suffix of the host
 * (`Protocol error (Storage.setCookies): Invalid cookie fields`).
 */
export const getCookieDomain = (url: string): string | undefined => {
  try {
    const host = new URL(url).hostname;
    // URL.hostname keeps the brackets around IPv6 (`[::1]`).
    const bare = host.replace(/^\[|\]$/g, '');
    if (!bare || ipaddr.isValid(bare) || !bare.includes('.')) {
      return undefined;
    }

    // A trailing dot is an FQDN (`example.com.`), not another DNS label.
    // Leaving it in place turned `www.example.com.` into the domain `com.`.
    const normalized = bare.replace(/\.+$/, '');
    if (!normalized || ipaddr.isValid(normalized) || !normalized.includes('.')) {
      return undefined;
    }

    const labels = normalized.split('.');
    return labels.length > 2 ? labels.slice(-2).join('.') : normalized;
  } catch {
    return undefined;
  }
};
