import type { HttpClient } from "./httpClient";
import { normalizeAxiosError, throwForBadResponse } from "./errorHandler";

/**
 * Cancel an async job by issuing a DELETE request and treating HTTP 409
 * (already completed) as `false` rather than an error.
 */
export async function cancelJob(
  http: HttpClient,
  path: string,
  action: string,
): Promise<boolean> {
  try {
    const res = await http.delete<{ status: string }>(path);
    if (res.status === 409) return false;
    if (res.status !== 200) throwForBadResponse(res, action);
    return res.data?.status === "cancelled";
  } catch (err: any) {
    if (err?.isAxiosError) {
      if (err.response?.status === 409) return false;
      return normalizeAxiosError(err, action);
    }
    throw err;
  }
}
