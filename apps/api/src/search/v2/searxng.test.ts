const mocks = vi.hoisted(() => ({
  get: vi.fn(),
}));

vi.mock("axios", () => ({
  default: { get: mocks.get },
}));

import { config } from "../../config";
import { searxng_search } from "./searxng";

const originalEndpoint = config.SEARXNG_ENDPOINT;

beforeEach(() => {
  mocks.get.mockReset();
});

afterEach(() => {
  config.SEARXNG_ENDPOINT = originalEndpoint;
});

describe("searxng v2 search", () => {
  it("passes the configured timeout to the HTTP request", async () => {
    config.SEARXNG_ENDPOINT = "http://searxng.test/";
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

    const results = await searxng_search("firecrawl", {
      num_results: 1,
      timeout: 2500,
    });

    expect(results.web).toHaveLength(1);
    expect(mocks.get).toHaveBeenCalledWith(
      "http://searxng.test/search",
      expect.objectContaining({ timeout: 2500 }),
    );
  });
});
