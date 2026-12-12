const API_VERSION_PATH_RE = /^\/+v\d+(?:\/|$)/;

function hasBasePath(basePath: string, targetPath: string): boolean {
  if (targetPath === basePath || targetPath === `${basePath}/`) return true;
  if (!targetPath.startsWith(`${basePath}/`)) return false;
  // A mount starting with an API version segment (e.g. "/v1", "/v2", "/v2/crawl")
  // can collide with unmounted API cursors ("/v2/crawl/..."). Treat it as already
  // mounted only when the remainder itself starts with an API version segment.
  if (API_VERSION_PATH_RE.test(basePath)) {
    return API_VERSION_PATH_RE.test(targetPath.slice(basePath.length));
  }
  return true;
}

/**
 * Rewrite an absolute or protocol-relative URL onto apiUrl's scheme, host,
 * port and mount path (keeping path and query, dropping any fragment) so
 * credentials never leave the configured API origin and path-prefixed reverse
 * proxies keep working across paginated `next` cursors. Relative URLs are
 * returned unchanged. Throws if apiUrl is not an absolute URL.
 */
export function pinToApiOrigin(apiUrl: string, url: string): string {
  const normalized = url.replace(/[\t\n\r]/g, "").replace(/^[\u0000-\u0020]+/, "");
  if (!/^([a-z][a-z\d+\-.]*:|[\\/]{2})/i.test(normalized)) return url;
  const base = URL.canParse(apiUrl) ? new URL(apiUrl) : null;
  if (!base?.host) {
    throw new Error(`apiUrl must be an absolute URL, got ${JSON.stringify(apiUrl)}`);
  }
  const target = new URL(normalized, base);
  const pinned = new URL(base.origin);
  // Normalize target.pathname on the special base origin first so dot segments
  // from opaque-path schemes (e.g. "mailto:../admin") resolve against "/"
  // before the mount prefix is checked and prepended.
  pinned.pathname = target.pathname;
  const basePath = base.pathname.replace(/\/+$/, "");
  if (basePath && !hasBasePath(basePath, pinned.pathname)) {
    pinned.pathname = `${basePath}${pinned.pathname}`;
  }
  pinned.search = target.search;
  return pinned.href;
}
