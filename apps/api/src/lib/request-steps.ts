import { AsyncLocalStorage } from "node:async_hooks";

/** A request being followed, and what to do when its current step changes. */
export interface TrackedRequest {
  /** Steps running now, oldest first. */
  readonly steps: Array<{ name: string; startedAt: number }>;
  id?: string;
  onChange: () => void;
}

const storage = new AsyncLocalStorage<TrackedRequest>();

export function runTracked<T>(request: TrackedRequest, fn: () => T): T {
  return storage.run(request, fn);
}

/** Names the current request after its job. The first name given stays. */
export function identifyRequest(id: string): void {
  const request = storage.getStore();
  if (request && request.id === undefined) {
    request.id = id;
    request.onChange();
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
  const step = { name, startedAt: Date.now() };
  request.steps.push(step);
  request.onChange();
  try {
    return await fn();
  } finally {
    request.steps.splice(request.steps.indexOf(step), 1);
    request.onChange();
  }
}
