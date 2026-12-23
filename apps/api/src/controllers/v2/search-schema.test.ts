import { describe, expect, it } from "vitest";
import { searchRequestSchema } from "./types";

describe("searchRequestSchema defaults", () => {
  it("requires explicit keywords and location for public job searches", () => {
    const request = {
      query: "analyst",
      location: "Berlin",
      webProvider: "tensorust-jobs",
    };
    expect(searchRequestSchema.parse(request)).toMatchObject(request);
    for (const override of [
      { location: "" },
      { location: undefined },
      { location: "   " },
      { query: "   " },
      { query: "data\nanalyst" },
      { query: "analyst site:example.com" },
      { country: "DE" },
      { safe: false },
      { lang: "de" },
      { query: "x".repeat(101) },
      { sources: ["web", "news"] },
      { includeDomains: ["example.com"] },
    ]) {
      expect(
        searchRequestSchema.safeParse({ ...request, ...override }).success,
      ).toBe(false);
    }
  });

  it("keeps search defaults without task context fields", () => {
    const request = searchRequestSchema.parse({
      query: "React memo docs",
    });

    expect(request).toMatchObject({
      query: "React memo docs",
      limit: 10,
    });
    expect(request).not.toHaveProperty("objective");
    expect(request).not.toHaveProperty("clientModel");
  });

  it("rejects unknown sources", () => {
    expect(
      searchRequestSchema.safeParse({
        query: "records",
        sources: ["not-a-source"],
      }).success,
    ).toBe(false);
  });

  it.each([
    { clientModel: "claude-sonnet-4-6" },
    { clientModel: " " },
    { clientModel: "x".repeat(129) },
    { clientModel: 42 },
  ])("rejects removed client model in the request schema %j", context => {
    const result = searchRequestSchema.safeParse({
      query: "React memo docs",
      ...context,
    });

    expect(result.success).toBe(false);
  });

  it.each(["Find official rerender guidance", " ", "x".repeat(5001), null])(
    "rejects objective on search requests: %j",
    objective => {
      expect(
        searchRequestSchema.safeParse({ query: "React memo docs", objective })
          .success,
      ).toBe(false);
    },
  );
});

describe("searchRequestSchema geo targeting", () => {
  it.each([
    [{ location: "Greece" }, "gr", "Greece"],
    [{ location: "Mexico City, Mexico" }, "mx", "Mexico City, Mexico"],
    [
      { location: "San Francisco,California,United States" },
      "us",
      "San Francisco,California,United States",
    ],
    [{ country: "gr" }, "gr", "Greece"],
    [{ country: "MX" }, "MX", "Mexico"],
    [
      { country: "gr", location: "Mexico City, Mexico" },
      "gr",
      "Mexico City, Mexico",
    ],
    [{}, "us", undefined],
  ])("resolves %j to country %s and location %s", (geo, country, location) => {
    const request = searchRequestSchema.parse({ query: "gaming blog", ...geo });

    expect(request.country).toBe(country);
    expect(request.location).toBe(location);
    expect(request.sources[0]).toMatchObject({
      type: "web",
      country,
      location,
    });
  });

  it.each([
    [{ location: "San Francisco" }, undefined, "San Francisco"],
    [{ location: "New Mexico" }, undefined, "New Mexico"],
    [{ location: "Atlanta, Georgia" }, undefined, "Atlanta, Georgia"],
    [{ country: "Greece" }, "Greece", undefined],
  ])(
    "leaves %j unresolved when it names no known country",
    (geo, country, location) => {
      const request = searchRequestSchema.parse({
        query: "gaming blog",
        ...geo,
      });

      expect(request.country).toBe(country);
      expect(request.location).toBe(location);
    },
  );
});

describe("searchRequestSchema date filter", () => {
  it("maps from and to ISO dates to Google-style tbs for web and news", () => {
    const request = searchRequestSchema.parse({
      query: "climate report",
      sources: ["web", "news"],
      date: { from: "2024-02-29", to: "2025-12-01" },
    });

    expect(request.date).toEqual({ from: "2024-02-29", to: "2025-12-01" });
    expect(request.tbs).toBe("cdr:1,cd_min:02/29/2024,cd_max:12/01/2025");
    expect(request.sources).toEqual([
      expect.objectContaining({
        type: "web",
        tbs: "cdr:1,cd_min:02/29/2024,cd_max:12/01/2025",
      }),
      expect.objectContaining({
        type: "news",
        tbs: "cdr:1,cd_min:02/29/2024,cd_max:12/01/2025",
      }),
    ]);
  });

  it("maps open-ended from-only and to-only dates to tbs", () => {
    const fromOnly = searchRequestSchema.parse({
      query: "climate report",
      date: { from: "2026-01-05" },
    });
    expect(fromOnly.tbs).toBe("cdr:1,cd_min:01/05/2026");

    const toOnly = searchRequestSchema.parse({
      query: "climate report",
      date: { to: "2025-06-30" },
    });
    expect(toOnly.tbs).toBe("cdr:1,cd_max:06/30/2025");
  });

  it("propagates mapped tbs onto object-form web and news sources", () => {
    const request = searchRequestSchema.parse({
      query: "climate report",
      sources: [{ type: "web" }, { type: "news" }, { type: "images" }],
      date: { from: "2026-03-01", to: "2026-03-01" },
    });

    expect(request.tbs).toBe("cdr:1,cd_min:03/01/2026,cd_max:03/01/2026");
    expect(request.sources[0]).toMatchObject({
      type: "web",
      tbs: "cdr:1,cd_min:03/01/2026,cd_max:03/01/2026",
    });
    expect(request.sources[1]).toMatchObject({
      type: "news",
      tbs: "cdr:1,cd_min:03/01/2026,cd_max:03/01/2026",
    });
    expect(request.sources[2]).toEqual({ type: "images" });
  });

  it("accepts mixed string and object sources arrays", () => {
    const request = searchRequestSchema.parse({
      query: "climate report",
      sources: ["web", { type: "news" }],
      date: { from: "2026-01-01" },
    });

    expect(request.sources).toEqual([
      expect.objectContaining({
        type: "web",
        tbs: "cdr:1,cd_min:01/01/2026",
      }),
      expect.objectContaining({
        type: "news",
        tbs: "cdr:1,cd_min:01/01/2026",
      }),
    ]);
  });

  it.each([
    {},
    { from: "2025-02-29" },
    { to: "2025-04-31" },
    { from: "2025-13-01" },
    { from: "2025-00-10" },
    { from: "01/05/2025" },
    { from: "2026-05-10", to: "2026-05-09" },
    { from: "2026-01-01", extra: "bad" },
  ])("rejects invalid date %j", date => {
    expect(
      searchRequestSchema.safeParse({
        query: "climate report",
        date,
      }).success,
    ).toBe(false);
  });

  it("rejects combining date with top-level tbs or source tbs", () => {
    expect(
      searchRequestSchema.safeParse({
        query: "climate report",
        date: { from: "2026-01-01" },
        tbs: "qdr:w",
      }).success,
    ).toBe(false);

    expect(
      searchRequestSchema.safeParse({
        query: "climate report",
        date: { from: "2026-01-01" },
        sources: [{ type: "web", tbs: "qdr:w" }],
      }).success,
    ).toBe(false);
  });
});

describe("searchRequestSchema domain filters", () => {
  it("allows includeDomains and excludeDomains together", () => {
    const request = searchRequestSchema.parse({
      query: "docs",
      includeDomains: ["Example.com", "firecrawl.dev"],
      excludeDomains: ["blog.example.com"],
    });

    expect(request.includeDomains).toEqual(["example.com", "firecrawl.dev"]);
    expect(request.excludeDomains).toEqual(["blog.example.com"]);
  });

  it("rejects exact overlap between includeDomains and excludeDomains", () => {
    const parsed = searchRequestSchema.safeParse({
      query: "docs",
      includeDomains: ["Example.com"],
      excludeDomains: ["example.com"],
    });

    expect(parsed.success).toBe(false);
  });
});
