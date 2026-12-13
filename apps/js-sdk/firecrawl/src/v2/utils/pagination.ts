import type { HttpClient } from "../utils/httpClient";
import type { Document, PaginationConfig } from "../types";

/**
 * Apply `maxResults` to documents that are already in hand, such as the first
 * status page, which arrives before `fetchAllPages` runs.
 */
export function capToMaxResults<T>(docs: T[], pagination?: PaginationConfig): T[] {
  const maxResults = pagination?.maxResults;
  if (maxResults == null || docs.length <= maxResults) return docs;
  return docs.slice(0, Math.max(0, maxResults));
}

/** Whether `docs` already holds as many documents as `maxResults` allows. */
export function reachedMaxResults(docs: unknown[], pagination?: PaginationConfig): boolean {
  const maxResults = pagination?.maxResults;
  return maxResults != null && docs.length >= maxResults;
}

/**
 * Shared helper to follow `next` URLs and aggregate paginated result arrays.
 */
export async function fetchAllPages<T = Document>(
  http: HttpClient,
  nextUrl: string,
  initial: T[],
  pagination?: PaginationConfig
): Promise<T[]> {
  const docs = initial.slice();
  let current: string | null = nextUrl;
  let pageCount = 0;
  const maxPages = pagination?.maxPages ?? undefined;
  const maxResults = pagination?.maxResults ?? undefined;
  const maxWaitTime = pagination?.maxWaitTime ?? undefined;
  const started = Date.now();

  while (current) {
    if (maxPages != null && pageCount >= maxPages) break;
    if (maxWaitTime != null && (Date.now() - started) / 1000 > maxWaitTime) break;

    let payload: { success: boolean; next?: string | null; data?: T[] | { pages?: T[]; next?: string | null } } | null = null;
    try {
      const res = await http.get<{ success: boolean; next?: string | null; data?: T[] | { pages?: T[]; next?: string | null } }>(current);
      payload = res.data;
    } catch {
      break; // axios rejects on non-2xx; stop pagination gracefully
    }
    if (!payload?.success) break;

    const pageData = Array.isArray(payload.data)
      ? payload.data
      : payload.data?.pages || [];
    for (const d of pageData) {
      if (maxResults != null && docs.length >= maxResults) break;
      docs.push(d as T);
    }
    if (maxResults != null && docs.length >= maxResults) break;
    const next = (payload.next ?? (Array.isArray(payload.data) ? null : payload.data?.next) ?? null) as string | null;
    // A running job's cursor can point back at itself until new documents land; re-requesting it here only spins.
    if (next === current) break;
    current = next;
    pageCount += 1;
  }
  return docs;
}


