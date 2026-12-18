import { Headers as UndiciHeaders } from "undici";
import { describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({
  ALLOW_LOCAL_WEBHOOKS: false as boolean | undefined,
  PROXY_SERVER: "http://proxy.test:3128" as string | undefined,
  PROXY_USERNAME: undefined as string | undefined,
  PROXY_PASSWORD: undefined as string | undefined,
}));

vi.mock("../../../config", () => ({ config }));

import { fetchImageBytes } from "./imageAnalysis";

const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];

function emptyStream() {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.close();
    },
  });
}

describe("fetchImageBytes zero data retention with a proxy configured", () => {
  it("refuses a plain-http image URL", async () => {
    const fetchSpy = vi.fn();

    const result = await fetchImageBytes("http://public.example/a.png", {
      fetchImpl: fetchSpy,
      lookupImpl: publicLookup,
      zeroDataRetention: true,
    });

    expect(result).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses a redirect hop that downgrades to http", async () => {
    const fetchSpy = vi.fn(async () => ({
      status: 302,
      headers: new UndiciHeaders({ location: "http://public.example/b.png" }),
      body: emptyStream(),
    }));

    const result = await fetchImageBytes("https://public.example/a.png", {
      fetchImpl: fetchSpy,
      lookupImpl: publicLookup,
      zeroDataRetention: true,
    });

    expect(result).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("still fetches plain-http images for other requests", async () => {
    const fetchSpy = vi.fn(async () => ({
      status: 404,
      headers: new UndiciHeaders(),
      body: emptyStream(),
    }));

    await fetchImageBytes("http://public.example/a.png", {
      fetchImpl: fetchSpy,
      lookupImpl: publicLookup,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
