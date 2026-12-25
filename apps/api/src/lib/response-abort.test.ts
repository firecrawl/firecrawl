import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { abortOnClientDisconnect } from "./response-abort";

function makeResponse(writableEnded: boolean) {
  const emitter = new EventEmitter();
  return Object.assign(emitter, { writableEnded });
}

describe("abortOnClientDisconnect", () => {
  it("aborts when the response closes before it has finished", () => {
    const controller = new AbortController();
    const res = makeResponse(false);
    const cleanup = abortOnClientDisconnect(res, controller);

    res.emit("close");

    expect(controller.signal.aborted).toBe(true);
    cleanup();
  });

  it("does not abort after the response has finished", () => {
    const controller = new AbortController();
    const res = makeResponse(true);
    const cleanup = abortOnClientDisconnect(res, controller);

    res.emit("close");

    expect(controller.signal.aborted).toBe(false);
    cleanup();
  });

  it("removes the listener when cleaned up", () => {
    const controller = new AbortController();
    const res = makeResponse(false);
    const cleanup = abortOnClientDisconnect(res, controller);

    cleanup();
    res.emit("close");

    expect(controller.signal.aborted).toBe(false);
  });
});
