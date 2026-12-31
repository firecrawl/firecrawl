// Convenience URL rewrites, "fake redirects" in essence.
// Used to rewrite commonly used non-scrapable URLs to their scrapable equivalents.
// Multi-account Google URLs insert an optional `/u/<n>/` segment before `/d/`.

export function rewriteUrl(url: string): string | undefined {
  // `URL` lowercases scheme and host; the path stays case-sensitive.
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return undefined;
  }

  const { hostname, pathname } = parsed;

  if (hostname === "docs.google.com") {
    // Skip rewriting for published documents (/d/e/) - they're already public HTML pages
    const documentId = pathname.match(
      /^\/document\/(?:u\/\d+\/)?d\/(?!e\/)([-\w]+)/,
    )?.[1];
    if (documentId) {
      return `https://docs.google.com/document/d/${documentId}/export?format=html`;
    }

    // Skip rewriting for published presentations (/d/e/) - they're already public HTML pages
    const presentationId = pathname.match(
      /^\/presentation\/(?:u\/\d+\/)?d\/(?!e\/)([-\w]+)/,
    )?.[1];
    if (presentationId) {
      return `https://docs.google.com/presentation/d/${presentationId}/export?format=html`;
    }

    // Skip rewriting for published spreadsheets (/d/e/) - they're already public HTML pages
    const spreadsheetId = pathname.match(
      /^\/spreadsheets\/(?:u\/\d+\/)?d\/(?!e\/)([-\w]+)/,
    )?.[1];
    if (spreadsheetId) {
      // Extract gid parameter from query string or hash fragment to preserve the selected tab
      const gidMatch = url.match(/[?&#]gid=(\d+)/);
      const gidParam = gidMatch ? `&gid=${gidMatch[1]}` : "";
      return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:html${gidParam}`;
    }
  } else if (hostname === "drive.google.com") {
    const fileId = pathname.match(/^\/file\/(?:u\/\d+\/)?d\/([-\w]+)/)?.[1];
    if (fileId) {
      return `https://drive.google.com/uc?export=download&id=${fileId}`;
    }
  }

  return undefined;
}
