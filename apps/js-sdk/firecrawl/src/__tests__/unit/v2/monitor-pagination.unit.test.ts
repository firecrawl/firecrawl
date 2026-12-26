import { describe, test, expect, vi } from "vitest";
import { getMonitorCheck } from "../../../v2/methods/monitor";

const CHECK_PATH = "/v2/monitor/mon1/checks/check1";
const NEXT = "https://api.firecrawl.dev/v2/monitor/mon1/checks/check1?skip=2";

function checkResponse(pageIds: string[], next: string | null) {
  const pages = pageIds.map(id => ({
    id,
    targetId: "t1",
    url: `https://example.com/${id}`,
    status: "changed",
    createdAt: "now",
  }));
  return {
    status: 200,
    data: {
      success: true,
      next,
      data: {
        id: "check1",
        monitorId: "mon1",
        status: "completed",
        trigger: "manual",
        billingStatus: "confirmed",
        summary: {},
        createdAt: "now",
        updatedAt: "now",
        pages,
        next,
      },
    },
  };
}

function continuationResponse(pageIds: string[], next: string | null) {
  return {
    status: 200,
    data: {
      success: true,
      next,
      data: {
        pages: pageIds.map(id => ({
          id,
          targetId: "t1",
          url: `https://example.com/${id}`,
          status: "same",
          createdAt: "now",
        })),
        next,
      },
    },
  };
}

function makeHttp(responses: Record<string, unknown> | ((url: string) => unknown)) {
  const get = vi.fn(async (url: string) =>
    typeof responses === "function" ? responses(url) : responses[url],
  );
  return { get } as any;
}

describe("JS SDK v2 monitor check pagination", () => {
  test("caps the first page to maxResults and skips the next page", async () => {
    const http = makeHttp(url =>
      url === CHECK_PATH
        ? checkResponse(["a", "b", "c"], NEXT)
        : continuationResponse(["d"], null),
    );

    const res = await getMonitorCheck(http, "mon1", "check1", { maxResults: 2 });

    expect(res.pages.map(page => page.id)).toEqual(["a", "b"]);
    expect(res.next).toBeNull();
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  test("caps a single monitored page with no next cursor", async () => {
    const http = makeHttp(() => checkResponse(["a", "b", "c"], null));

    const res = await getMonitorCheck(http, "mon1", "check1", { maxResults: 2 });

    expect(res.pages.map(page => page.id)).toEqual(["a", "b"]);
  });

  test("maxResults of zero returns no pages and loads no next page", async () => {
    const http = makeHttp(() => checkResponse(["a", "b"], NEXT));

    const res = await getMonitorCheck(http, "mon1", "check1", { maxResults: 0 });

    expect(res.pages).toEqual([]);
    expect(res.next).toBeNull();
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  test("does not request a continuation when the first page fills maxResults", async () => {
    const http = makeHttp(() => checkResponse(["a", "b"], NEXT));

    const res = await getMonitorCheck(http, "mon1", "check1", { maxResults: 2 });

    expect(res.pages.map(page => page.id)).toEqual(["a", "b"]);
    expect(res.next).toBeNull();
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  test("still paginates when the first page is under maxResults", async () => {
    const http = makeHttp(url =>
      url === CHECK_PATH
        ? checkResponse(["a"], NEXT)
        : continuationResponse(["b", "c", "d"], null),
    );

    const res = await getMonitorCheck(http, "mon1", "check1", { maxResults: 3 });

    expect(res.pages.map(page => page.id)).toEqual(["a", "b", "c"]);
    expect(res.next).toBeNull();
    expect(http.get).toHaveBeenCalledTimes(2);
  });

  test("caps the first page while preserving next when autoPaginate is false", async () => {
    const http = makeHttp(() => checkResponse(["a", "b", "c"], NEXT));

    const res = await getMonitorCheck(http, "mon1", "check1", {
      autoPaginate: false,
      maxResults: 2,
    });

    expect(res.pages.map(page => page.id)).toEqual(["a", "b"]);
    expect(res.next).toBe(NEXT);
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  test.each([NaN, Infinity, 2.5, -1])(
    "rejects a non-integer or non-finite maxResults (%s)",
    async maxResults => {
      const http = makeHttp(() => checkResponse(["a", "b", "c"], NEXT));

      await expect(
        getMonitorCheck(http, "mon1", "check1", { maxResults }),
      ).rejects.toThrow("maxResults must be a non-negative integer");
      expect(http.get).not.toHaveBeenCalled();
    },
  );
});
