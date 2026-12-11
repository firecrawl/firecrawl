import type { Request } from "express";
import type { ZodError } from "zod";
import { logger } from "./logger";

export function warnOnUnsupportedProtocol(
  issues: ZodError["issues"],
  { method, requestId }: Pick<Request, "method" | "requestId">,
  route: string | undefined,
) {
  const paths = issues
    .filter(issue => issue.message === "URL uses unsupported protocol")
    .map(issue => issue.path);
  if (paths.length > 0) {
    logger.warn("Unsupported protocol error", {
      method,
      route,
      requestId,
      paths,
    });
  }
}
