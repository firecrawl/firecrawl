interface CloseEvents {
  on(event: "close", listener: () => void): unknown;
  off(event: "close", listener: () => void): unknown;
  writableEnded: boolean;
}

/**
 * Aborts an in-flight scrape/parse when the client disconnects before the
 * response is finished. Use the response's close event, not the request's:
 * IncomingMessage emits "close" as soon as the request body has been read, so
 * a request listener either misses real disconnects or aborts immediately.
 *
 * Returns a cleanup function to remove the listener when the handler finishes.
 */
export function abortOnClientDisconnect(
  res: CloseEvents,
  controller: AbortController,
): () => void {
  const onClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on("close", onClose);
  return () => {
    res.off("close", onClose);
  };
}
