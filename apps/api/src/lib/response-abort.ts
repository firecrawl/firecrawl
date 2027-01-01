import type { ServerResponse } from "node:http";
import { ClientDisconnectedError } from "./error";

/**
 * Aborts the controller when the client disconnects before the response is
 * finished. Scrape and parse only pass its signal to the wait for a concurrency
 * slot, so a job that has a slot, or needs none, still runs to completion.
 *
 * Use the response's close event, not the request's: IncomingMessage emits
 * "close" as soon as the request body has been read, so a request listener
 * either misses real disconnects or aborts immediately.
 *
 * Returns a cleanup function to remove the listener when the handler finishes.
 */
export function abortOnClientDisconnect(
  res: ServerResponse,
  controller: AbortController,
): () => void {
  const onClose = () => {
    // A response that finished normally is closed and destroyed as well.
    if (!res.writableEnded) {
      controller.abort(new ClientDisconnectedError());
    }
  };
  if (res.destroyed) {
    // "close" has already fired, so the listener below would never run.
    onClose();
  }
  res.on("close", onClose);
  return () => {
    res.off("close", onClose);
  };
}
