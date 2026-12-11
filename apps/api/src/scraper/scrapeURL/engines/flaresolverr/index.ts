import { z } from "zod";
import { config } from "../../../../config";
import type { JsonObject } from "../../../../lib/json-types";
import type { EngineScrapeResult } from "..";
import type { Meta } from "../..";
import { robustFetch } from "../../lib/fetch";
import { EngineUnsuccessfulError } from "../../error";

// FlareSolverr (https://github.com/FlareSolverr/FlareSolverr) drives a real
// Chrome to get past Cloudflare-style challenges. Self-hosted deployments can
// point FLARESOLVERR_URL at it to get a stealth tier: the engine declares
// stealthProxy, so it only runs after an auto-proxy scrape got 401/403/429.

const DEFAULT_TIMEOUT_MS = 60_000;

// The statuses that make an auto-proxy scrape escalate to stealthProxy. If
// FlareSolverr still lands on one of them, the challenge was not solved.
const CHALLENGE_STATUS_CODES = new Set([401, 403, 429]);

const flareSolverrResponseSchema = z.object({
  status: z.string(),
  message: z.string().optional(),
  solution: z
    .object({
      url: z.string().optional(),
      status: z.number(),
      response: z.string().nullable().optional(),
      headers: z.record(z.string(), z.string()).nullable().optional(),
    })
    .optional(),
});

function flareSolverrEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return trimmed.endsWith("/v1") ? trimmed : trimmed + "/v1";
}

function contentTypeOf(
  headers: Record<string, string> | null | undefined,
): string | undefined {
  if (!headers) {
    return undefined;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "content-type") {
      return value;
    }
  }
  return undefined;
}

export async function scrapeURLWithFlareSolverr(
  meta: Meta,
): Promise<EngineScrapeResult> {
  const baseUrl = config.FLARESOLVERR_URL;
  if (!baseUrl) {
    throw new Error("FLARESOLVERR_URL is not configured");
  }

  const timeout = meta.abort.scrapeTimeout() ?? DEFAULT_TIMEOUT_MS;
  const waitFor = meta.options.waitFor ?? 0;

  const body: JsonObject = {
    cmd: "request.get",
    url: meta.rewrittenUrl ?? meta.url,
    maxTimeout: timeout,
  };
  if (waitFor > 0) {
    body.waitInSeconds = Math.ceil(waitFor / 1000);
  }

  const response = await robustFetch({
    url: flareSolverrEndpoint(baseUrl),
    headers: { "Content-Type": "application/json" },
    body,
    method: "POST",
    // FlareSolverr answers 500 with a JSON body when it cannot solve a
    // challenge; read the body instead of treating it as a transport error.
    ignoreFailureStatus: true,
    logger: meta.logger.child("scrapeURLWithFlareSolverr/robustFetch"),
    schema: flareSolverrResponseSchema,
    mock: meta.mock,
    abort: meta.abort.asSignal(),
  });

  if (response.status !== "ok" || !response.solution) {
    meta.logger.warn("FlareSolverr could not fetch the page", {
      message: response.message,
    });
    throw new EngineUnsuccessfulError("flaresolverr");
  }

  const { solution } = response;
  if (CHALLENGE_STATUS_CODES.has(solution.status)) {
    meta.logger.warn("FlareSolverr did not get past the challenge", {
      statusCode: solution.status,
      message: response.message,
    });
    throw new EngineUnsuccessfulError("flaresolverr");
  }

  return {
    url: solution.url || (meta.rewrittenUrl ?? meta.url),
    html: solution.response ?? "",
    statusCode: solution.status,
    contentType: contentTypeOf(solution.headers),
    proxyUsed: "basic",
  };
}

export function flareSolverrMaxReasonableTime(meta: Meta): number {
  return (meta.options.waitFor ?? 0) + DEFAULT_TIMEOUT_MS;
}
