import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  buildV2RequestSchemas,
  crawlRequestSchema,
} from "../controllers/v2/types";
import { drexLinkFilter } from "./drex-link-filter";
import { logger } from "../lib/logger";
import { jobContext, requestContext } from "../lib/request-context";
import { createService } from "../service/service";

const key = "fake-key-filter-private";
const goal = "fake-goal-filter-private";
const root = "https://example.com";
const links = [root + "/private-candidate", root + "/second"];

function setup(fetcher = vi.fn<typeof fetch>(), apiKey = key) {
  const service = createService(
    { extensions: [drexLinkFilter({ apiKey, fetcher })] },
    {
      core: { name: "core" },
      logger: { error: vi.fn() },
      buildRequestSchemas: buildV2RequestSchemas,
    },
  );
  const ctx = requestContext({ teamId: "team", zeroDataRetention: false });
  const schema = service.schemas.crawl;
  let settings: ReturnType<typeof schema.parse>["linkFilter"];
  return {
    schema,
    ctx,
    accept: (filter?: { goal: string; threshold?: number }) => {
      settings = schema.parse({ url: root, linkFilter: filter }).linkFilter;
      return settings;
    },
    filter: (urls = links, context = ctx) =>
      service.hooks.transform("crawl.links", urls, {
        ctx: context,
        id: "crawl",
        from: root,
        ...(settings && { linkFilter: { ...settings, site: root } }),
      }),
    fetcher,
  };
}

function answer(noul: unknown) {
  return { type: "noul", noul };
}

function scores(...values: Array<unknown>) {
  return Response.json({
    answers: Object.fromEntries(
      values.map((score, index) => [`link_${index}`, answer(score)]),
    ),
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("rejects a link filter when the extension is absent", () => {
  const result = crawlRequestSchema.safeParse({
    url: "https://example.com",
    linkFilter: { goal: "pricing" },
  });
  expect(result.success).toBe(false);
  expect(result.error?.message).toContain("linkFilter");
});

it("accepts the baseline pricing request with the extension", () => {
  const { accept } = setup();
  expect(accept({ goal: "  pricing " })).toEqual({
    goal: "pricing",
    threshold: 0.1,
  });
});

describe("Drex request schema", () => {
  it.each([undefined, 0, 1])(
    "preserves threshold %s on acceptance",
    threshold => {
      const { accept } = setup();
      expect(accept({ goal, threshold })).toEqual({
        goal,
        threshold: threshold ?? 0.1,
      });
    },
  );

  it.each([0, 1, 2000, 2001])("validates a goal of length %i", length => {
    const { schema } = setup();
    expect(
      schema.safeParse({ url: root, linkFilter: { goal: "a".repeat(length) } })
        .success,
    ).toBe(length >= 1 && length <= 2000);
  });

  it.each([
    { goal, threshold: -0.001 },
    { goal, threshold: 1.001 },
    { goal, threshold: Infinity },
    { goal, threshold: Number.NaN },
    { goal, threshold: "0.1" },
    { goal, threshold: null },
    { threshold: 0 },
    { goal: 1 },
    { goal: "  " },
    { goal, extra: true },
    "filter",
    null,
  ])("rejects an invalid filter (%j)", linkFilter => {
    const { schema } = setup();
    expect(schema.safeParse({ url: root, linkFilter }).success).toBe(false);
  });
});

describe("Drex link hook", () => {
  it("filters below threshold and keeps equal/above scores in order with duplicates", async () => {
    const { accept, filter, fetcher } = setup();
    accept({ goal });
    fetcher.mockResolvedValueOnce(
      Response.json({
        answers: {
          link_2: { ...answer(1), url: root + "/provider-invented" },
          link_1: answer(0.09),
          link_0: answer(0.1),
        },
      }),
    );
    expect(
      await filter([links[0], links[1], root + "/third", links[0]]),
    ).toEqual([links[0], root + "/third", links[0]]);
    const [url, request] = fetcher.mock.calls[0];
    expect(url).toBe("https://console.nace.ai/v1/systemone");
    expect(request).toMatchObject({
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
      },
      redirect: "error",
    });
    const payload = JSON.parse(String(request?.body));
    expect(payload.state).toEqual({ crawl_goal: goal, website: root });
    expect(request?.headers).toMatchObject({
      "X-Nace-Client": "firecrawl-drex/0.1.0",
      "User-Agent": "firecrawl-drex/0.1.0",
    });
    expect(Object.keys(payload.questions)).toEqual([
      "link_0",
      "link_1",
      "link_2",
    ]);
    expect(payload.questions.link_0.instructions).toContain(links[0]);
  });

  it.each([0, 1])(
    "handles all scores being zero with threshold %i",
    async threshold => {
      const { accept, filter, fetcher } = setup();
      accept({ goal, threshold });
      fetcher.mockResolvedValueOnce(scores(0, 0));
      expect(await filter()).toEqual(threshold === 0 ? links : []);
      expect(fetcher).toHaveBeenCalledTimes(threshold === 0 ? 0 : 1);
    },
  );

  it.each([
    [0, []],
    [1, [1]],
    [511, [511]],
    [512, [512]],
    [513, [512, 1]],
    [1024, [512, 512]],
  ] as const)("batches %i candidates as %j", async (count, sizes) => {
    const { accept, filter, fetcher } = setup();
    const urls = Array.from({ length: count }, (_, i) => `${root}/item-${i}`);
    accept({ goal });
    let offset = 0;
    fetcher.mockImplementation(async (_url, request) => {
      const payload = z
        .object({ questions: z.record(z.string(), z.unknown()) })
        .parse(JSON.parse(String(request?.body)));
      const questions = Object.values(payload.questions);
      const batch = urls.slice(offset, offset + questions.length);
      expect(questions).toHaveLength(batch.length);
      for (const [index, url] of batch.entries()) {
        expect(questions[index]).toMatchObject({
          type: "noul",
          instructions: expect.stringContaining(url),
        });
      }
      const response = scores(...batch.map((_, index) => (offset + index) % 2));
      offset += batch.length;
      return response;
    });
    expect(await filter(urls)).toEqual(
      urls.filter((_, index) => index % 2 === 1),
    );
    expect(fetcher).toHaveBeenCalledTimes(sizes.length);
    expect(
      fetcher.mock.calls.map(
        ([, request]) =>
          Object.keys(JSON.parse(String(request?.body)).questions).length,
      ),
    ).toEqual(sizes);
  });

  it("restores the whole 513-link page when its second batch fails", async () => {
    const { accept, filter, fetcher } = setup();
    const urls = Array.from({ length: 513 }, (_, i) => `${root}/item-${i}`);
    accept({ goal });
    fetcher.mockResolvedValueOnce(scores(...Array<number>(512).fill(0)));
    fetcher.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect(await filter(urls)).toBe(urls);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(
      fetcher.mock.calls.map(
        ([, request]) =>
          Object.keys(JSON.parse(String(request?.body)).questions).length,
      ),
    ).toEqual([512, 1]);
  });

  it.each([429, 503, 529])(
    "retries %i and scores successfully on the next attempt",
    async status => {
      vi.useFakeTimers();
      const { accept, filter, fetcher } = setup();
      accept({ goal });
      fetcher.mockResolvedValueOnce(new Response(null, { status }));
      fetcher.mockResolvedValueOnce(scores(0, 1));
      const pending = filter();
      await vi.advanceTimersByTimeAsync(100);
      expect(await pending).toEqual([links[1]]);
      expect(fetcher).toHaveBeenCalledTimes(2);
    },
  );

  it.each([429, 503, 529])(
    "falls back after exactly three %i responses",
    async status => {
      vi.useFakeTimers();
      const { accept, filter, fetcher } = setup();
      accept({ goal });
      fetcher.mockImplementation(async () => new Response(null, { status }));
      const pending = filter();
      await vi.advanceTimersByTimeAsync(300);
      expect(await pending).toBe(links);
      expect(fetcher).toHaveBeenCalledTimes(3);
    },
  );

  it.each([
    [429, "1"],
    [503, "Tue, 01 Dec 2026 00:00:01 GMT"],
    [529, "1"],
    [503, "Tuesday, 01-Dec-26 00:00:01 GMT"],
    [503, "Tue Dec  1 00:00:01 2026"],
  ] as const)(
    "waits for a %i Retry-After of %s before retrying",
    async (status, retryAfter) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
      const { accept, filter, fetcher } = setup();
      accept({ goal });
      fetcher
        .mockResolvedValueOnce(
          new Response(null, {
            status,
            headers: { "Retry-After": retryAfter },
          }),
        )
        .mockResolvedValueOnce(scores(0, 1));
      const pending = filter();

      await vi.advanceTimersByTimeAsync(999);
      expect(fetcher).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toEqual([links[1]]);
      expect(fetcher).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    "1.5",
    "-1",
    "invalid",
    "2026-12-01T12:00:00Z",
    "Tue, 31 Feb 2026 00:00:01 GMT",
  ])(
    "uses the short backoff for an invalid Retry-After of %s",
    async retryAfter => {
      vi.useFakeTimers();
      const { accept, filter, fetcher } = setup();
      accept({ goal });
      fetcher
        .mockResolvedValueOnce(
          new Response(null, {
            status: 429,
            headers: { "Retry-After": retryAfter },
          }),
        )
        .mockResolvedValueOnce(scores(0, 1));
      const pending = filter();

      await vi.advanceTimersByTimeAsync(99);
      expect(fetcher).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(await pending).toEqual([links[1]]);
    },
  );

  it.each(["0", "Mon, 30 Nov 2026 00:00:00 GMT"])(
    "retries with no backoff when Retry-After is %s",
    async retryAfter => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
      const { accept, filter, fetcher } = setup();
      accept({ goal });
      fetcher
        .mockResolvedValueOnce(
          new Response(null, {
            status: 429,
            headers: { "Retry-After": retryAfter },
          }),
        )
        .mockResolvedValueOnce(scores(0, 1));
      const settled = vi.fn();
      const pending = Promise.resolve(filter()).then(settled);

      await vi.advanceTimersByTimeAsync(0);
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(settled).toHaveBeenCalledWith([links[1]]);
      await pending;
    },
  );

  it.each(["4", "5"])(
    "returns the original links when Retry-After %s reaches or exceeds the remaining budget",
    async retryAfter => {
      vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "performance"],
      });
      const { accept, filter, fetcher } = setup();
      accept({ goal });
      fetcher.mockImplementationOnce(
        () =>
          new Promise(resolve => {
            setTimeout(() => {
              resolve(
                new Response(null, {
                  status: 529,
                  headers: { "Retry-After": retryAfter },
                }),
              );
            }, 1000);
          }),
      );
      const settled = vi.fn();
      const pending = Promise.resolve(filter()).then(settled);

      await vi.advanceTimersByTimeAsync(1000);
      expect(settled).toHaveBeenCalledTimes(1);
      expect(settled.mock.calls[0][0]).toBe(links);
      expect(fetcher).toHaveBeenCalledTimes(1);
      await pending;
    },
  );

  it.each([
    [
      "non-retryable HTTP",
      () => new Response("raw provider body", { status: 401 }),
    ],
    ["malformed JSON", () => new Response("raw provider body")],
    ["too few scores", () => scores(1)],
    ["too many scores", () => scores(1, 0, 1)],
    [
      "mismatched IDs",
      () =>
        Response.json({ answers: { link_0: answer(0), link_2: answer(1) } }),
    ],
    [
      "wrong answer type",
      () =>
        Response.json({
          answers: { link_0: { type: "choice", noul: 1 }, link_1: answer(0) },
        }),
    ],
    ["negative score", () => scores(1, -0.01)],
    ["score above 1", () => scores(0, 1.01)],
    ["string score", () => scores(0, "1")],
    [
      "nonfinite score",
      () =>
        new Response(
          '{"answers":{"link_0":{"type":"noul","noul":1e309},"link_1":{"type":"noul","noul":0}}}',
        ),
    ],
  ] as const)("fails open on %s in one attempt", async (_name, response) => {
    const { accept, filter, fetcher } = setup();
    accept({ goal });
    fetcher.mockResolvedValueOnce(response());
    expect(await filter()).toBe(links);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("fails open if the response body stalls and aborts at the page deadline", async () => {
    vi.useFakeTimers();
    const { accept, filter, fetcher } = setup();
    const warn = vi.spyOn(logger, "warn").mockReturnThis();
    accept({ goal });
    fetcher.mockImplementation(async (_url, options) => {
      const body = new ReadableStream({
        start(controller) {
          const signal = options?.signal;
          signal?.addEventListener("abort", () =>
            controller.error(signal.reason),
          );
        },
      });
      return new Response(body);
    });
    const pending = filter();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await pending).toBe(links);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ reason: "timeout" }),
    );
  });

  it("returns the original links at the page deadline during retry backoff", async () => {
    vi.useFakeTimers();
    const { accept, filter, fetcher } = setup();
    const warn = vi.spyOn(logger, "warn").mockReturnThis();
    accept({ goal });
    fetcher.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          setTimeout(() => resolve(new Response(null, { status: 503 })), 4950);
        }),
    );
    const settled = vi.fn();
    const pending = Promise.resolve(filter()).then(settled);

    await vi.advanceTimersByTimeAsync(4999);
    expect(settled).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledTimes(1);
    expect(settled.mock.calls[0][0]).toBe(links);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ reason: "timeout" }),
    );
    expect(vi.getTimerCount()).toBe(0);
    await pending;
  });

  it("fails open on transport errors without logging nested provider data", async () => {
    const warn = vi.spyOn(logger, "warn").mockReturnThis();
    const { accept, filter, fetcher } = setup();
    accept({ goal });
    const rawBody = "distinctive raw body";
    fetcher.mockRejectedValueOnce(
      new Error(links[0], {
        cause: { request: { goal, key }, response: rawBody },
      }),
    );
    expect(await filter()).toBe(links);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "Drex link filtering failed, keeping all candidates",
      {
        module: "drex-link-filter",
        crawlId: "crawl",
        batch: 1,
        reason: "transport",
      },
    );
    const warning = JSON.stringify(warn.mock.calls);
    for (const secret of [goal, links[0], key, rawBody]) {
      expect(warning).not.toContain(secret);
    }
  });

  it("makes zero calls without opt-in, an API key, or on an old job", async () => {
    const { accept, filter, fetcher } = setup();
    accept();
    expect(await filter()).toBe(links);
    const unconfigured = setup(fetcher, "");
    expect(
      unconfigured.schema.safeParse({ url: root, linkFilter: { goal } })
        .success,
    ).toBe(false);
    expect(await unconfigured.filter()).toBe(links);
    const legacyCtx = jobContext({
      mode: "kickoff_sitemap",
      crawl_id: "legacy",
      sitemapUrl: root + "/sitemap.xml",
      team_id: "team",
      v1: true,
      origin: "api",
      apiKeyId: null,
      zeroDataRetention: false,
    });
    expect(await filter(links, legacyCtx)).toBe(links);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([{ zeroDataRetention: true }, { lockdown: true }])(
    "does not score when the worker context has %j",
    async restriction => {
      const { accept, ctx, filter, fetcher } = setup();
      accept({ goal });
      expect(await filter(links, { ...ctx, ...restriction })).toBe(links);
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it("keeps the entire candidate list when the payload exceeds the provider limit", async () => {
    const { accept, filter, fetcher } = setup();
    accept({ goal });
    const oversized = [root + "/" + "a".repeat(4 * 1024 * 1024)];
    expect(await filter(oversized)).toBe(oversized);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
