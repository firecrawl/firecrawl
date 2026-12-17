import type { NextFunction, Request, Response } from "express";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import type {
  ErrorResponse,
  RequestWithMaybeACUC,
} from "../controllers/v2/types";
import { redactAdminKey } from "./admin-auth";
import { getMatchedRoutePattern, getRoutePattern } from "./http-metrics";
import { logger } from "./logger";
import { recordError, redactedErrorLogMeta } from "./otel-errors";
import {
  isZeroDataRetentionActive,
  recordUnhandledException,
} from "./otel-tracer";
import { service } from "../service";

const payloadTooLargeErrorSchema = z.object({
  status: z.literal(413),
});

// What a request body can say about retention before the request has a context.
const bodySchema = z.object({
  zeroDataRetention: z.unknown().optional(),
  lockdown: z.unknown().optional(),
  enterprise: z.unknown().optional(),
});

const requestTimingSchema = z.object({
  requestTiming: z.object({ version: z.string() }),
});

/**
 * Terminal Express error handler: answers 500 with an error id, logs the
 * failure and reports it as an exception log record. Outside zero data
 * retention it also records the exception on the request's span (or on a
 * standalone span for routes that run without one), so it shows up in the
 * trace store like the controller-level failures do.
 */
export function unhandledErrorHandler(
  err: unknown,
  req: RequestWithMaybeACUC<Request["params"], ErrorResponse, undefined>,
  res: Response<ErrorResponse>,
  _next: NextFunction,
): void {
  if (
    err instanceof SyntaxError &&
    "status" in err &&
    err.status === 400 &&
    "body" in err
  ) {
    res.status(400).json({
      success: false,
      code: "BAD_REQUEST_INVALID_JSON",
      error: "Bad request, malformed JSON",
    });
    return;
  }
  if (payloadTooLargeErrorSchema.safeParse(err).success) {
    res.status(413).json({
      success: false,
      error: "Request body is too large",
    });
    return;
  }

  const id = uuidv7();
  const path = redactAdminKey(req.path);

  // Zero data retention is decided once, when the request is accepted, and
  // travels on its context. A request that fails before it has a context is
  // treated as zero data retention, since an error message can quote the URL.
  const body = bodySchema.safeParse(req.body).data;
  const enterprise: Array<unknown> = Array.isArray(body?.enterprise)
    ? body.enterprise
    : [];
  const isZdr =
    isZeroDataRetentionActive() ||
    req.ctx?.zeroDataRetention !== false ||
    req.ctx.lockdown === true ||
    req.acuc?.flags?.forceZDR === true ||
    body?.zeroDataRetention === true ||
    body?.lockdown === true ||
    enterprise.includes("zdr") ||
    enterprise.includes("anon");
  const teamId = req.ctx?.teamId ?? req.caller?.teamId ?? req.acuc?.team_id;
  recordError(err, {
    source: "http",
    zdr: isZdr,
    route: isZdr ? getMatchedRoutePattern(req) : getRoutePattern(req),
    errorId: id,
    teamId,
    statusCode: 500,
  });

  if (isZdr) {
    logger.error("Error occurred in request! -- ID " + id, {
      errorId: id,
      teamId,
      team_id: teamId,
      route: getMatchedRoutePattern(req),
      method: req.method,
      statusCode: 500,
      ...redactedErrorLogMeta(err),
    });
  } else {
    logger.error(
      "Error occurred in request! (" + path + ") -- ID " + id + " -- ",
      {
        error: err,
        errorId: id,
        path,
        teamId,
        team_id: teamId,
      },
    );
    // The tracer keeps zero-data-retention request spans unrecorded; a route
    // that never started a span gets the same treatment here. The span
    // carries the matched route pattern and API version, as the request
    // metrics label them; never the raw path, so a URL the caller made up
    // cannot become a new attribute value.
    recordUnhandledException(err, {
      "http.method": req.method,
      "http.route": getRoutePattern(req),
      "api.version":
        requestTimingSchema.safeParse(req).data?.requestTiming.version,
      "error.id": id,
      "team.id": teamId,
    });
  }
  res.status(500).json({
    success: false,
    code: "UNKNOWN_ERROR",
    error: service.modules.messages.errorContact(id),
  });
}
