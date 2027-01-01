import { once } from "node:events";
import { createServer, request } from "node:http";
import type { ClientRequest, Server, ServerResponse } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { abortOnClientDisconnect } from "./response-abort";

describe("abortOnClientDisconnect", () => {
  let server: Server;
  let client: ClientRequest;
  let res: ServerResponse;
  let controller: AbortController;

  // A real response whose request body has been read, as it has been by the
  // time a controller runs.
  beforeEach(async () => {
    controller = new AbortController();
    server = createServer();
    const opened = new Promise<ServerResponse>(resolve => {
      server.on("request", (req, response) => {
        req.resume().on("end", () => resolve(response));
      });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected a TCP address");
    }
    client = request({ host: "127.0.0.1", port: address.port, method: "POST" });
    client.on("error", () => {});
    client.end("{}");
    res = await opened;
  });

  afterEach(() => {
    client.destroy();
    server.closeAllConnections();
    server.close();
  });

  it("aborts when the client disconnects", async () => {
    abortOnClientDisconnect(res, controller);
    expect(controller.signal.aborted).toBe(false);

    client.destroy();
    await once(res, "close");

    expect(controller.signal.aborted).toBe(true);
    expect(controller.signal.reason).toMatchObject({
      code: "CLIENT_DISCONNECTED",
    });
  });

  it("aborts right away when the client has already disconnected", async () => {
    client.destroy();
    await once(res, "close");

    abortOnClientDisconnect(res, controller);

    expect(controller.signal.aborted).toBe(true);
    expect(controller.signal.reason).toMatchObject({
      code: "CLIENT_DISCONNECTED",
    });
  });

  it("does not abort when the response finishes normally", async () => {
    abortOnClientDisconnect(res, controller);

    res.end("{}");
    await once(res, "close");

    expect(controller.signal.aborted).toBe(false);
  });

  it("does not abort when the response has already finished normally", async () => {
    res.end("{}");
    await once(res, "close");
    // A finished response is destroyed too, so that alone is not a disconnect.
    expect(res.destroyed).toBe(true);

    abortOnClientDisconnect(res, controller);

    expect(controller.signal.aborted).toBe(false);
  });

  it("stops listening when cleaned up", async () => {
    const cleanup = abortOnClientDisconnect(res, controller);

    cleanup();
    client.destroy();
    await once(res, "close");

    expect(controller.signal.aborted).toBe(false);
  });
});
