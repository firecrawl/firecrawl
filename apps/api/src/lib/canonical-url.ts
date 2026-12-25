export function normalizeUrl(url: string) {
  url = url.replace(/^https?:\/\//, "").replace(/^www\./, "");
  if (url.endsWith("/")) {
    url = url.slice(0, -1);
  }
  return url;
}

export function normalizeUrlOnlyHostname(url: string) {
  try {
    // A bare host followed by a port would otherwise be parsed as a scheme.
    const bareHost =
      url.startsWith("[") || /^[^/:?#]+(?::\d+)?(?:[/?#]|$)/.test(url);
    const prefix = bareHost ? "https://" : url.startsWith("//") ? "https:" : "";
    const urlObj = new URL(prefix + url);
    return urlObj.hostname.replace(/^www\./, "");
  } catch {
    return url
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0];
  }
}
