import { createLogger } from "winston";
import type { Dispatcher, fetch as undiciFetchFn } from "undici";

vi.mock("undici", async importOriginal => {
  const actual = await importOriginal<{
    fetch: typeof undiciFetchFn;
  }>();
  return {
    ...actual,
    fetch: vi.fn(),
  };
});

import { fetch as undiciFetch, Response as UndiciResponse } from "undici";
import { robustFetch } from "./fetch";

const fetchMock = vi.mocked(undiciFetch);

function makeLogger() {
  return createLogger({ silent: true });
}

function dispatcherAt(index: number): Dispatcher | undefined {
  return fetchMock.mock.calls[index]?.[1]?.dispatcher;
}

function bodyReadFailure(): UndiciResponse {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.error(new Error("connection reset"));
    },
  });
  return new UndiciResponse(body, { status: 200 });
}

describe("robustFetch retries", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("keeps useCacheableLookup false across a failed-attempt retry", async () => {
    fetchMock.mockResolvedValueOnce(
      new UndiciResponse(JSON.stringify({ via: "cacheable" }), {
        status: 200,
      }),
    );
    await robustFetch({
      url: "https://upstream.test/cacheable",
      method: "GET",
      logger: makeLogger(),
      mock: null,
      useCacheableLookup: true,
    });
    const cacheableDispatcher = dispatcherAt(0);
    expect(cacheableDispatcher).toBeDefined();

    fetchMock.mockReset();
    fetchMock
      .mockRejectedValueOnce(new Error("connect failed"))
      .mockResolvedValueOnce(
        new UndiciResponse(JSON.stringify({ ok: true }), { status: 200 }),
      );

    const result = await robustFetch({
      url: "https://upstream.test/no-lookup",
      method: "GET",
      logger: makeLogger(),
      mock: null,
      tryCount: 2,
      useCacheableLookup: false,
    });

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const firstAttempt = dispatcherAt(0);
    const retry = dispatcherAt(1);
    expect(firstAttempt).toBeDefined();
    expect(retry).toBe(firstAttempt);
    expect(retry).not.toBe(cacheableDispatcher);
  });

  it("retries when request.text() rejects and succeeds on the next attempt", async () => {
    fetchMock
      .mockResolvedValueOnce(bodyReadFailure())
      .mockResolvedValueOnce(
        new UndiciResponse(JSON.stringify({ ok: true }), { status: 200 }),
      );

    const result = await robustFetch({
      url: "https://upstream.test/body",
      method: "GET",
      logger: makeLogger(),
      mock: null,
      tryCount: 2,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ ok: true });
  });

  it("returns null when request.text() rejects and ignoreFailure is true", async () => {
    fetchMock.mockResolvedValueOnce(bodyReadFailure());

    const result = await robustFetch({
      url: "https://upstream.test/body",
      method: "GET",
      logger: makeLogger(),
      mock: null,
      tryCount: 1,
      ignoreFailure: true,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toBeNull();
  });

  it("still throws a failure status after a successful body read", async () => {
    fetchMock.mockResolvedValueOnce(
      new UndiciResponse(JSON.stringify({ error: "unavailable" }), {
        status: 503,
      }),
    );

    await expect(
      robustFetch({
        url: "https://upstream.test/status",
        method: "GET",
        logger: makeLogger(),
        mock: null,
        tryCount: 1,
      }),
    ).rejects.toThrow("Request sent failure status");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
