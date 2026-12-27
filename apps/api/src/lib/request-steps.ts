import { AsyncLocalStorage } from "node:async_hooks";

/** A request being followed, and what to do when its current step changes. */
export interface TrackedRequest {
  /** Steps running now, oldest first. */
  readonly steps: Array<string>;
  id?: string;
  onChange: () => void;
}

const storage = new AsyncLocalStorage<TrackedRequest>();

export function runTracked<T>(request: TrackedRequest, fn: () => T): T {
  return storage.run(request, fn);
}

/** Names the request after its job, for routes that set no `req.requestId`. */
export function identifyRequest(id: string): void {
  const request = storage.getStore();
  if (request) {
    request.id ??= id;
  }
}

/**
 * Runs `fn` as a named step of the current request, or as is outside one. The
 * name is logged, zero data retention requests included: never put request
 * content in it.
 */
export async function withStep<T>(
  name: string,
  fn: () => Promise<T> | T,
): Promise<T> {
  const request = storage.getStore();
  if (!request) {
    return fn();
  }
  request.steps.push(name);
  request.onChange();
  try {
    return await fn();
  } finally {
    request.steps.splice(request.steps.lastIndexOf(name), 1);
    request.onChange();
  }
}
