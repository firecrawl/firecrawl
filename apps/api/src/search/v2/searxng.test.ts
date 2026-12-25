import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
}));

vi.mock("axios", () => ({
  default: { get: mocks.get },
}));

import { config } from "../../config";
import { logger } from "../../lib/logger";
import { searxng_search } from "./searxng";

const originalEndpoint = config.SEARXNG_ENDPOINT;

interface SentParams {
  time_range?: string;
}

// Searches with `tbs` and returns the query parameters sent to SearXNG.
async function sentParams(tbs: string | undefined): Promise<SentParams> {
  await searxng_search("firecrawl", { num_results: 1, tbs });
  expect(mocks.get).toHaveBeenCalledTimes(1);
  const params: SentParams = mocks.get.mock.calls[0][1].params;
  return params;
}

describe("searxng_search date filter", () => {
  beforeEach(() => {
    config.SEARXNG_ENDPOINT = "http://searxng.test";
    mocks.get.mockReset();
    mocks.get.mockResolvedValue({
      data: {
        results: [
          {
            url: "https://example.com",
            title: "Example",
            content: "Example description",
          },
        ],
      },
    });
    vi.spyOn(logger, "debug").mockImplementation(() => logger);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-16T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    config.SEARXNG_ENDPOINT = originalEndpoint;
  });

  it.each([
    ["qdr:h", "day"],
    ["qdr:d", "day"],
    ["qdr:w", "week"],
    ["qdr:m", "month"],
    ["qdr:y", "year"],
  ])("sends %s as time_range %s", async (tbs, timeRange) => {
    expect(await sentParams(tbs)).toHaveProperty("time_range", timeRange);
  });

  it.each([
    ["qdr:h24", "day"],
    ["qdr:h25", "week"],
    ["qdr:d2", "week"],
    ["qdr:d7", "week"],
    ["qdr:d8", "month"],
    ["qdr:d31", "month"],
    ["qdr:w2", "month"],
    ["qdr:w4", "month"],
    ["qdr:w5", "year"],
    ["qdr:m2", "year"],
    ["qdr:m12", "year"],
    ["qdr:d365", "year"],
  ])("rounds %s up to time_range %s", async (tbs, timeRange) => {
    expect(await sentParams(tbs)).toHaveProperty("time_range", timeRange);
  });

  it("uses the qdr: part of a combined value", async () => {
    expect(await sentParams("qdr:w,sbd:1")).toHaveProperty(
      "time_range",
      "week",
    );
    mocks.get.mockClear();
    expect(await sentParams("sbd:1,qdr:d3")).toHaveProperty(
      "time_range",
      "week",
    );
  });

  // Today is 2026-12-16.
  it.each([
    ["cdr:1,cd_min:12/16/2026", "day"],
    ["cdr:1,cd_min:12/10/2026", "week"],
    ["cdr:1,cd_min:12/09/2026", "month"],
    ["cdr:1,cd_min:12/01/2026,cd_max:12/16/2026", "month"],
    ["cdr:1,cd_min:01/01/2026,cd_max:12/31/2026", "year"],
  ])("sends the date range %s as time_range %s", async (tbs, timeRange) => {
    expect(await sentParams(tbs)).toHaveProperty("time_range", timeRange);
  });

  it.each([
    "qdr:y2",
    "qdr:m13",
    "qdr:w53",
    "qdr:d366",
    "cdr:1,cd_min:01/01/2020",
  ])("sends no time_range for %s, which is longer than a year", async tbs => {
    expect(await sentParams(tbs)).not.toHaveProperty("time_range");
    expect(logger.debug).toHaveBeenCalledWith(
      "SearXNG cannot express this date filter, searching without it",
      expect.objectContaining({ tbs, reason: "longer than a year" }),
    );
  });

  it("sends no time_range for a date range that ends before today", async () => {
    const tbs = "cdr:1,cd_min:01/01/2024,cd_max:12/31/2024";
    expect(await sentParams(tbs)).not.toHaveProperty("time_range");
    expect(logger.debug).toHaveBeenCalledWith(
      "SearXNG cannot express this date filter, searching without it",
      expect.objectContaining({ tbs, reason: "the range ends before today" }),
    );
  });

  it.each([
    undefined,
    "sbd:1",
    "qdr:x",
    "qdr:d0",
    "cdr:1",
    "cdr:1,cd_max:12/31/2026",
    "cdr:1,cd_min:02/30/2026",
  ])("sends no time_range for %s", async tbs => {
    expect(await sentParams(tbs)).not.toHaveProperty("time_range");
  });

  it.each([
    "cdr:1,cd_min:01/01/2027",
    "cdr:1,cd_min:12/31/2025,cd_max:01/01/2025",
  ])(
    "returns no results without querying SearXNG for the empty range %s",
    async tbs => {
      expect(
        await searxng_search("firecrawl", { num_results: 1, tbs }),
      ).toEqual({});
      expect(mocks.get).not.toHaveBeenCalled();
    },
  );
});
