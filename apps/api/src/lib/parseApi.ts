const DASHED_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNDASHED_HEX_RE = /^[0-9a-f]{32}$/i;

export function parseApi(api: string) {
  // Handle older versions of the API that don't have the fc- prefix
  if (!api.startsWith("fc-")) {
    return api;
  }

  const id = api.slice("fc-".length);

  // Already 8-4-4-4-12. Re-inserting dashes would match the existing hyphens.
  if (DASHED_UUID_RE.test(id)) {
    return id;
  }

  // Undashed 32 hex characters, formatted as uuid 8-4-4-4-12. Case is kept.
  if (UNDASHED_HEX_RE.test(id)) {
    return id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  }

  return id;
}
