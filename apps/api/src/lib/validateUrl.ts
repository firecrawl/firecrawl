import { fetch as undiciFetch } from "undici";
import { config } from "../config";
import {
  getSecureDispatcherNoRedirects,
  InsecureConnectionError,
} from "../scraper/scrapeURL/engines/utils/safeFetch";
import { loadMock } from "../scraper/scrapeURL/lib/mock";
import { isPrivateTargetUrl } from "./privateTarget";
import { parseHostname } from "./url-utils";

export const protocolIncluded = (url: string) => {
  // if :// not in the start of the url assume http (maybe https?)
  // regex checks if :// appears before any .
  return /^([^.:]+:\/\/)/i.test(url);
};

const cleanHostname = (hostname: string) => {
  const lower = hostname.toLowerCase();
  return lower.startsWith("www.") ? lower.slice(4) : lower;
};

const getURLobj = (
  s: string,
): { error: false; urlObj: URL } | { error: true; urlObj: null } => {
  // URL fails if we dont include the protocol ie google.com
  try {
    return { error: false, urlObj: new URL(s) };
  } catch {
    return { error: true, urlObj: null };
  }
};

export const checkAndUpdateURL = (url: string) => {
  if (!protocolIncluded(url)) {
    url = `http://${url}`;
  }

  const parsed = getURLobj(url);
  if (parsed.error) {
    throw new Error("Invalid URL");
  }

  const typedUrlObj = parsed.urlObj;

  if (typedUrlObj.protocol !== "http:" && typedUrlObj.protocol !== "https:") {
    throw new Error("Invalid URL");
  }

  return { urlObj: typedUrlObj, url };
};

export const checkUrl = (url: string) => {
  const parsed = getURLobj(url);
  if (parsed.error) {
    throw new Error("Invalid URL");
  }

  const typedUrlObj = parsed.urlObj;

  if (typedUrlObj.protocol !== "http:" && typedUrlObj.protocol !== "https:") {
    throw new Error("Invalid URL");
  }

  const afterProtocol = url.slice(typedUrlObj.protocol.length + 2);
  if (/^[/\\]*[^/\\?#]*:\/\//.test(afterProtocol)) {
    throw new Error("Invalid URL. Invalid protocol."); // for this one: http://http://example.com
  }

  return url;
};

/**
 * Same domain check
 * It checks if the domain of the url is the same as the base url
 * It accounts true for subdomains and www.subdomains
 * @param url
 * @param baseUrl
 * @returns
 */
export function isSameDomain(url: string, baseUrl: string) {
  const parsed1 = getURLobj(url);
  const parsed2 = getURLobj(baseUrl);

  if (parsed1.error || parsed2.error) {
    return false;
  }

  const domain1 = cleanHostname(parsed1.urlObj.hostname)
    .split(".")
    .slice(-2)
    .join(".");
  const domain2 = cleanHostname(parsed2.urlObj.hostname)
    .split(".")
    .slice(-2)
    .join(".");

  return domain1 === domain2;
}

export function isSameSubdomain(url: string, baseUrl: string) {
  const parsed1 = getURLobj(url);
  const parsed2 = getURLobj(baseUrl);

  if (parsed1.error || parsed2.error) {
    return false;
  }

  const domain1 = cleanHostname(parsed1.urlObj.hostname)
    .split(".")
    .slice(-2)
    .join(".");
  const domain2 = cleanHostname(parsed2.urlObj.hostname)
    .split(".")
    .slice(-2)
    .join(".");

  const subdomain1 = cleanHostname(parsed1.urlObj.hostname)
    .split(".")
    .slice(0, -2)
    .join(".");
  const subdomain2 = cleanHostname(parsed2.urlObj.hostname)
    .split(".")
    .slice(0, -2)
    .join(".");

  // Check if the domains are the same and the subdomains are the same
  return domain1 === domain2 && subdomain1 === subdomain2;
}

export const checkAndUpdateURLForMap = (
  url: string,
  ignoreQueryParameters: boolean = false,
) => {
  url = url.trim();
  if (!protocolIncluded(url)) {
    url = `http://${url}`;
  }

  const hashIdx = url.indexOf("#");
  if (hashIdx !== -1) {
    url = url.slice(0, hashIdx).trim();
  }

  const queryIdx = url.indexOf("?");
  if (ignoreQueryParameters) {
    if (queryIdx !== -1) {
      url = url.slice(0, queryIdx).trim();
    }
    if (url.endsWith("/")) {
      url = url.slice(0, -1);
    }
  } else if (queryIdx !== -1) {
    let base = url.slice(0, queryIdx).trim();
    if (base.endsWith("/")) {
      base = base.slice(0, -1);
    }
    url = `${base}${url.slice(queryIdx)}`;
  } else if (url.endsWith("/")) {
    url = url.slice(0, -1);
  }

  const parsed = getURLobj(url);
  if (parsed.error) {
    throw new Error("Invalid URL");
  }

  const typedUrlObj = parsed.urlObj;

  if (typedUrlObj.protocol !== "http:" && typedUrlObj.protocol !== "https:") {
    throw new Error("Invalid URL");
  }

  return { urlObj: typedUrlObj, url };
};

export function removeDuplicateUrls(urls: Array<string>): Array<string> {
  const urlMap = new Map<string, string>();

  for (const url of urls) {
    const parsedUrl = new URL(url);
    const protocol = parsedUrl.protocol;
    const hostname = parsedUrl.hostname.replace(/^www\./, "");
    const port = parsedUrl.port ? `:${parsedUrl.port}` : "";
    const path = parsedUrl.pathname + parsedUrl.search;
    const hashIdx = url.indexOf("#");
    const cleanUrl = hashIdx === -1 ? url : url.slice(0, hashIdx);

    const key = `${hostname}${port}${path}`;
    const existing = urlMap.get(key);

    if (existing === undefined) {
      urlMap.set(key, cleanUrl);
    } else {
      const existingUrl = new URL(existing);
      const existingProtocol = existingUrl.protocol;

      if (protocol === "https:" && existingProtocol === "http:") {
        urlMap.set(key, cleanUrl);
      } else if (
        protocol === existingProtocol &&
        !parsedUrl.hostname.startsWith("www.") &&
        existingUrl.hostname.startsWith("www.")
      ) {
        urlMap.set(key, cleanUrl);
      }
    }
  }

  return [...new Set(Array.from(urlMap.values()))];
}

const REDIRECT_STATUS_CODES = new Set([301, 302, 307, 308]);
const PERMANENT_REDIRECT_STATUS_CODES = new Set([301, 308]);
const HEAD_FALLBACK_STATUS_CODES = new Set([400, 403, 405, 501]);
const MAX_REDIRECT_HOPS = 10;

const NON_CANONICAL_HOST_LABELS = new Set([
  "login",
  "signin",
  "sso",
  "auth",
  "oauth",
  "accounts",
  "idp",
  "error",
  "errors",
  "parked",
  "parking",
]);

const NON_CANONICAL_PATH_SEGMENTS = new Set([
  "login",
  "signin",
  "sign-in",
  "log-in",
  "sso",
  "oauth",
  "oauth2",
  "authorize",
  "authenticate",
  "auth",
  "saml",
  "error",
  "errors",
  "404",
  "500",
  "503",
  "maintenance",
  "suspended",
  "parked",
  "cgi-sys",
]);

export interface HostRedirectAlias {
  readonly fromHostname: string;
  readonly toOrigin: string;
}

export function isSameRegistrableDomain(url: string, baseUrl: string): boolean {
  const parsed1 = getURLobj(url);
  const parsed2 = getURLobj(baseUrl);
  if (parsed1.error || parsed2.error) {
    return false;
  }
  const host1 = cleanHostname(parsed1.urlObj.hostname);
  const host2 = cleanHostname(parsed2.urlObj.hostname);
  const domain1 = parseHostname(host1).domain ?? host1;
  const domain2 = parseHostname(host2).domain ?? host2;
  return domain1 === domain2;
}

export function isSafePublicHttpUrl(url: URL): boolean {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return false;
  }
  return config.ALLOW_LOCAL_WEBHOOKS === true || !isPrivateTargetUrl(url);
}

function normalizeRedirectPath(pathname: string): string {
  return pathname.replace(/\/+$/, "");
}

function isNonCanonicalRedirectTarget(original: URL, target: URL): boolean {
  const originalFirstLabel =
    cleanHostname(original.hostname).split(".")[0] ?? "";
  const targetFirstLabel = cleanHostname(target.hostname).split(".")[0] ?? "";
  if (
    NON_CANONICAL_HOST_LABELS.has(targetFirstLabel) &&
    !NON_CANONICAL_HOST_LABELS.has(originalFirstLabel)
  ) {
    return true;
  }

  const originalSegments = new Set(
    original.pathname.toLowerCase().split("/").filter(Boolean),
  );
  const targetSegments = target.pathname
    .toLowerCase()
    .split("/")
    .filter(Boolean);
  return targetSegments.some(
    segment =>
      NON_CANONICAL_PATH_SEGMENTS.has(segment) &&
      !originalSegments.has(segment),
  );
}

function shouldAdoptRedirectTarget(
  originalUrl: string,
  targetUrl: string,
  { isPermanentCrossDomain }: { isPermanentCrossDomain: boolean },
): boolean {
  const parsedOriginal = getURLobj(originalUrl);
  const parsedTarget = getURLobj(targetUrl);
  if (parsedOriginal.error || parsedTarget.error) {
    return false;
  }

  if (!isSafePublicHttpUrl(parsedTarget.urlObj)) {
    return false;
  }

  if (
    isSameRegistrableDomain(
      parsedOriginal.urlObj.href,
      parsedTarget.urlObj.href,
    )
  ) {
    return true;
  }

  if (
    isNonCanonicalRedirectTarget(parsedOriginal.urlObj, parsedTarget.urlObj)
  ) {
    return false;
  }

  if (isPermanentCrossDomain) {
    return true;
  }

  return (
    normalizeRedirectPath(parsedOriginal.urlObj.pathname) ===
    normalizeRedirectPath(parsedTarget.urlObj.pathname)
  );
}

export function rewriteRedirectedHostUrl(
  candidateUrl: string,
  alias: HostRedirectAlias,
): string {
  const parsed = getURLobj(candidateUrl);
  if (parsed.error) {
    return candidateUrl;
  }
  const urlObj = parsed.urlObj;
  if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") {
    return candidateUrl;
  }
  if (cleanHostname(urlObj.hostname) !== alias.fromHostname) {
    return candidateUrl;
  }
  const parsedTarget = getURLobj(alias.toOrigin);
  if (parsedTarget.error) {
    return candidateUrl;
  }
  urlObj.protocol = parsedTarget.urlObj.protocol;
  urlObj.hostname = parsedTarget.urlObj.hostname;
  urlObj.port = parsedTarget.urlObj.port;
  return urlObj.toString();
}

export async function resolveRedirects(
  url: string,
  abort?: AbortSignal,
  mock?: string,
): Promise<string> {
  const targetUrl = protocolIncluded(url) ? url : `http://${url}`;

  if (mock) {
    const mocked = (await loadMock(mock))?.requests.find(
      x => x.options.url === targetUrl && x.options.method === "HEAD",
    );
    if (mocked) {
      const mockedUrl = mocked.result.url ?? targetUrl;
      const parsedMock = getURLobj(mockedUrl);
      return !parsedMock.error && isSafePublicHttpUrl(parsedMock.urlObj)
        ? mockedUrl
        : targetUrl;
    }
  }

  const parsedInitial = getURLobj(targetUrl);
  if (parsedInitial.error || !isSafePublicHttpUrl(parsedInitial.urlObj)) {
    return targetUrl;
  }

  const methods = ["HEAD", "GET"] as const;
  const dispatcher = getSecureDispatcherNoRedirects(false);

  for (const method of methods) {
    const signal = abort
      ? AbortSignal.any([abort, AbortSignal.timeout(2000)])
      : AbortSignal.timeout(2000);

    try {
      let currentUrl = targetUrl;
      const visited = new Set<string>([parsedInitial.urlObj.href]);
      let sawCrossDomainPermanent = false;
      let sawCrossDomainTemporary = false;
      let fallbackToGet = false;

      for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
        const response = await undiciFetch(currentUrl, {
          method,
          redirect: "manual",
          dispatcher,
          signal,
        });
        void response.body?.cancel().catch(() => {});

        if (REDIRECT_STATUS_CODES.has(response.status)) {
          if (hop === MAX_REDIRECT_HOPS) {
            return targetUrl;
          }
          const location = response.headers.get("location");
          if (!location) {
            return targetUrl;
          }
          let nextUrl: URL;
          try {
            nextUrl = new URL(location, currentUrl);
          } catch {
            return targetUrl;
          }
          if (
            nextUrl.username ||
            nextUrl.password ||
            !isSafePublicHttpUrl(nextUrl) ||
            visited.has(nextUrl.href)
          ) {
            return targetUrl;
          }
          if (!isSameRegistrableDomain(currentUrl, nextUrl.href)) {
            if (PERMANENT_REDIRECT_STATUS_CODES.has(response.status)) {
              sawCrossDomainPermanent = true;
            } else {
              sawCrossDomainTemporary = true;
            }
          }
          visited.add(nextUrl.href);
          currentUrl = nextUrl.href;
          continue;
        }

        if (response.status >= 200 && response.status < 300) {
          const finalUrl =
            response.url && response.url.length > 0 ? response.url : currentUrl;
          const isPermanentCrossDomain =
            sawCrossDomainPermanent && !sawCrossDomainTemporary;
          return shouldAdoptRedirectTarget(targetUrl, finalUrl, {
            isPermanentCrossDomain,
          })
            ? finalUrl
            : targetUrl;
        }

        if (
          method === "HEAD" &&
          HEAD_FALLBACK_STATUS_CODES.has(response.status)
        ) {
          fallbackToGet = true;
          break;
        }

        return targetUrl;
      }

      if (!fallbackToGet) {
        return targetUrl;
      }
    } catch (error) {
      if (abort?.aborted) {
        throw error;
      }
      if (
        error instanceof InsecureConnectionError ||
        (error instanceof Error &&
          error.cause instanceof InsecureConnectionError)
      ) {
        return targetUrl;
      }
    }
  }

  return targetUrl;
}
