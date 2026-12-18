export function normalizeUrl(url: string) {
  url = url.replace(/^https?:\/\//, "").replace(/^www\./, "");
  const suffixIndex = url.search(/[?#]/);
  if (suffixIndex === -1) {
    if (url.endsWith("/")) {
      url = url.slice(0, -1);
    }
    return url;
  }

  let pathPart = url.slice(0, suffixIndex);
  const suffix = url.slice(suffixIndex);
  if (pathPart.endsWith("/")) {
    pathPart = pathPart.slice(0, -1);
  }
  return pathPart + suffix;
}

export function normalizeUrlOnlyHostname(url: string) {
  try {
    const urlObj = new URL(url);
    return urlObj.hostname.replace(/^www\./, "");
  } catch {
    return url
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0];
  }
}
