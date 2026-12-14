import type { HttpClient } from "../utils/httpClient";
import type { Document, PaginationConfig } from "../types";

const TERMINAL_JOB_STATUSES = new Set(["completed", "failed", "cancelled"]);

/**
 * Returns true when a crawl or batch scrape job has reached a terminal status.
 */
export function isTerminalJobStatus(status: string): boolean {
  return TERMINAL_JOB_STATUSES.has(status);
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
  return (await followPages(http, nextUrl, initial, pagination)).docs;
}

/**
 * Like fetchAllPages, but also returns the cursor it stopped at (null once the last page
 * was read), so a caller can tell a complete result from one cut short by a failed page.
 */
export async function followPages<T = Document>(
  http: HttpClient,
  nextUrl: string,
  initial: T[],
  pagination?: PaginationConfig,
  signal?: AbortSignal
): Promise<{ docs: T[]; next: string | null }> {
  const docs = initial.slice();
  let current: string | null = nextUrl;
  let pageCount = 0;
  const maxPages = pagination?.maxPages ?? undefined;
  const maxResults = pagination?.maxResults ?? undefined;
  const maxWaitTime = pagination?.maxWaitTime ?? undefined;
  const started = Date.now();

  while (current) {
    if (signal?.aborted) break;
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
    const next = (payload.next ?? (Array.isArray(payload.data) ? null : payload.data?.next) ?? null) as string | null;
    if (maxResults != null && docs.length >= maxResults) {
      current = next;
      break;
    }
    // A running job's cursor can point back at itself until new documents land; re-requesting it here only spins.
    if (next === current) break;
    current = next;
    pageCount += 1;
  }
  return { docs, next: current };
}


