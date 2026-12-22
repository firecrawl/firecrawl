import type { NextFunction, Response } from "express";
import { ZodError } from "zod";
import type {
  ErrorResponse,
  RequestWithMaybeACUC,
} from "../controllers/v2/types";
import { getMatchedRoutePattern } from "./http-metrics";
import { logger } from "./logger";
import { QueueFullError } from "./queue-full-error";

export function validationErrorHandler(
  err: unknown,
  req: RequestWithMaybeACUC<Record<string, string>, ErrorResponse, undefined>,
  res: Response<ErrorResponse>,
  next: NextFunction,
) {
  if (err instanceof QueueFullError) {
    res.status(429).json({
      success: false,
      error: err.message,
    });
  } else if (err instanceof ZodError) {
    // In zod v4, ZodError uses 'issues' instead of 'errors'
    const issues = err.issues;

    if (
      Array.isArray(issues) &&
      issues.some(x => x.message === "URL uses unsupported protocol")
    ) {
      const teamId = req.ctx?.teamId ?? req.caller?.teamId ?? req.acuc?.team_id;
      const route = getMatchedRoutePattern(req);
      if (teamId) {
        logger.warn("Unsupported protocol error", {
          method: req.method,
          route,
          teamId,
          team_id: teamId,
        });
      } else {
        logger.warn("Unsupported protocol error", {
          method: req.method,
          route,
        });
      }
    }

    // Check for unrecognized_keys errors and replace with custom message
    const hasUnrecognizedKeys = issues.some(
      e => e.code === "unrecognized_keys",
    );
    const strictMessage =
      "Unrecognized key in body -- please review the v2 API documentation for request body changes";

    const customErrorMessage = hasUnrecognizedKeys
      ? strictMessage
      : issues.length > 0 && issues[0].code === "custom"
        ? issues[0].message
        : "Bad Request";

    res.status(400).json({
      success: false,
      code: "BAD_REQUEST",
      error: customErrorMessage,
      details: issues,
    });
  } else {
    next(err);
  }
}
