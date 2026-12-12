import { describe, expect, it, vi } from "vitest";
import { getV2RequestSchemas } from "../controllers/v2/types";
import { coreParts, createService, defaultModules } from "../service";
import type { RequestContext } from "../service/request-context";
import { withService } from "../service/testing";
import { CLIENT, VERSION, drexLinkFilter } from "./drex-link-filter";

type DrexFetch = (url: string, init: RequestInit) => Promise<Response>;

function drexFetch(score: (url: string) => number) {
  return vi.fn<DrexFetch>(async (_url, init) => {
    const body = JSON.parse(String(init.body));
    const answers: Record<string, { noul: number }> = {};
    for (const [id, question] of Object.entries<{ instructions: string }>(
      body.questions,
    )) {
      const url = question.instructions.split("\n")[0].slice("Link: ".length);
      answers[id] = { noul: score(url) };
    }
    return new Response(JSON.stringify({ answers }));
  });
}

function serviceWith(fetchImpl: DrexFetch) {
  return createService(
    {
      modules: defaultModules(),
      extensions: [drexLinkFilter({ apiKey: "k", fetch: fetchImpl })],
    },
    coreParts(),
  );
}

function ctx(extra: Partial<RequestContext> = {}): RequestContext {
  return {
    teamId: "team-1",
    zeroDataRetention: false,
    linkFilter: {
      goal: "Find the 2024 pricing page",
      threshold: 0.5,
      site: "https://example.com",
    },
    ...extra,
  };
}

async function filterLinks(
  fetchImpl: DrexFetch,
  links: Array<string>,
  context: RequestContext = ctx(),
) {
  return await serviceWith(fetchImpl).hooks.transform("crawl.links", links, {
    id: "crawl-1",
    ctx: context,
    from: "https://example.com",
  });
}

describe("drexLinkFilter", () => {
  it("filters at the threshold and sends versioned client headers", async () => {
    const scores = new Map([
      ["https://example.com/pricing", 0.9],
      ["https://example.com/blog", 0.2],
      ["https://example.com/plans", 0.5],
    ]);
    const fetchImpl = drexFetch(url => scores.get(url) ?? 0);

    expect(await filterLinks(fetchImpl, [...scores.keys()])).toEqual([
      "https://example.com/pricing",
      "https://example.com/plans",
    ]);
    const headers = new Headers(fetchImpl.mock.calls[0][1].headers);
    expect(CLIENT).toBe(`firecrawl-drex/${VERSION}`);
    expect(headers.get("X-Nace-Client")).toBe(CLIENT);
    expect(headers.get("User-Agent")).toBe(CLIENT);
  });

  it("batches more than 512 links", async () => {
    const links = Array.from(
      { length: 1030 },
      (_, i) => `https://example.com/p${i}`,
    );
    const fetchImpl = drexFetch(url => (url.endsWith("0") ? 1 : 0));

    expect(await filterLinks(fetchImpl, links)).toEqual(
      links.filter(url => url.endsWith("0")),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("retries transient failures and fails open on provider errors", async () => {
    const links = ["https://example.com/a", "https://example.com/b"];
    const ok = drexFetch(url => (url.endsWith("/a") ? 1 : 0));
    const fetchImpl = vi
      .fn<DrexFetch>()
      .mockResolvedValueOnce(new Response("busy", { status: 429 }))
      .mockImplementationOnce(ok);

    expect(await filterLinks(fetchImpl, links)).toEqual([links[0]]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    fetchImpl.mockRejectedValueOnce(new Error("network down"));
    expect(await filterLinks(fetchImpl, links)).toEqual(links);
  });

  it("leaves unconfigured and policy-restricted crawls unchanged", async () => {
    const fetchImpl = drexFetch(() => 0);
    const links = ["https://example.com/a"];

    expect(
      await filterLinks(fetchImpl, links, ctx({ linkFilter: undefined })),
    ).toEqual(links);
    expect(
      await filterLinks(
        fetchImpl,
        links,
        ctx({ dataPolicy: { allowedVendors: ["openai"] } }),
      ),
    ).toEqual(links);
    expect(await filterLinks(fetchImpl, links, ctx({ usOnly: true }))).toEqual(
      links,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("carries the goal from an accepted crawl onto its context", async () => {
    const service = serviceWith(drexFetch(() => 1));
    await withService(service, async () => {
      const crawlCtx: RequestContext = {
        teamId: "team-1",
        zeroDataRetention: false,
      };
      await service.hooks.run("request.accepted", {
        kind: "crawl",
        id: "crawl-1",
        ctx: crawlCtx,
        body: getV2RequestSchemas().crawl.parse({
          url: "https://example.com",
          linkFilter: { goal: "pricing" },
        }),
      });
      expect(crawlCtx.linkFilter).toEqual({
        goal: "pricing",
        threshold: 0.1,
        site: "https://example.com",
      });
    });
  });

  it("validates linkFilter in the crawl request schema", () => {
    const service = serviceWith(drexFetch(() => 1));
    return withService(service, async () => {
      const crawl = getV2RequestSchemas().crawl;
      expect(
        crawl.parse({
          url: "https://example.com",
          linkFilter: { goal: "pricing", threshold: 0.3 },
        }).linkFilter,
      ).toEqual({ goal: "pricing", threshold: 0.3 });
      for (const linkFilter of [
        { goal: "" },
        { goal: "x", threshold: 2 },
        { goal: "x", other: 1 },
      ]) {
        expect(() =>
          crawl.parse({ url: "https://example.com", linkFilter }),
        ).toThrow();
      }
    });
  });
});
