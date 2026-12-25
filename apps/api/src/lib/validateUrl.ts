import { fetch as undiciFetch } from "undici";
import { getSecureDispatcher } from "../scraper/scrapeURL/engines/utils/safeFetch";
import { loadMock } from "../scraper/scrapeURL/lib/mock";
import { parseHostname } from "./url-utils";

export const protocolIncluded = (url: string) => {
  // if :// not in the start of the url assume http (maybe https?)
  // regex checks if :// appears before any .
  return /^([^.:]+:\/\/)/i.test(url);
};

const cleanHostname = (hostname: string) => {
  return hostname.startsWith("www.") ? hostname.slice(4) : hostname;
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

type HostParts = {
  /** Registrable domain, or the full host when there is none (IP). */
  domain: string;
  /** Labels above the registrable domain; empty for the domain itself. */
  subdomain: string;
  isIp: boolean;
};

function getHostParts(hostname: string): HostParts {
  const host = cleanHostname(hostname);
  const parsed = parseHostname(host);
  const isIp = parsed.isIp === true;
  const domain = parsed.domain ?? host;
  // Use the parser's own subdomain instead of slicing the host: the slice
  // keeps a trailing root dot from fully qualified hostnames.
  const subdomain = parsed.subdomain ?? "";
  return { domain, subdomain, isIp };
}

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

  const host1 = getHostParts(parsed1.urlObj.hostname);
  const host2 = getHostParts(parsed2.urlObj.hostname);

  // IP literals have no registrable domain, so compare them in full.
  if (host1.isIp || host2.isIp) {
    return host1.isIp && host2.isIp && host1.domain === host2.domain;
  }

  return host1.domain === host2.domain;
}

export function isSameSubdomain(url: string, baseUrl: string) {
  const parsed1 = getURLobj(url);
  const parsed2 = getURLobj(baseUrl);

  if (parsed1.error || parsed2.error) {
    return false;
  }

  const host1 = getHostParts(parsed1.urlObj.hostname);
  const host2 = getHostParts(parsed2.urlObj.hostname);

  if (host1.isIp || host2.isIp) {
    return host1.isIp && host2.isIp && host1.domain === host2.domain;
  }

  // Check if the domains are the same and the subdomains are the same
  return host1.domain === host2.domain && host1.subdomain === host2.subdomain;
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
      return mocked.result.url ?? targetUrl;
    }
  }

  const methods = ["HEAD", "GET"] as const;
  const dispatcher = getSecureDispatcher(false);

  for (const method of methods) {
    const signal = abort
      ? AbortSignal.any([abort, AbortSignal.timeout(2000)])
      : AbortSignal.timeout(2000);

    try {
      const response = await undiciFetch(targetUrl, {
        method,
        redirect: "follow",
        dispatcher,
        signal,
      });

      return response.url;
    } catch (error) {
      if (abort?.aborted) {
        throw error;
      }
    }
  }

  return targetUrl;
}
