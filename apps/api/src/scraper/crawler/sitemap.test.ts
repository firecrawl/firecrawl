const { fetchFileToBuffer, gunzipBounded, processSitemap, scrapeURL } =
  vi.hoisted(() => ({
    fetchFileToBuffer: vi.fn(),
    gunzipBounded: vi.fn(),
    processSitemap: vi.fn(),
    scrapeURL: vi.fn(),
  }));

vi.mock("../scrapeURL/engines/utils/downloadFile", () => ({
  fetchFileToBuffer,
}));
vi.mock("../scrapeURL/engines/utils/gunzip", () => ({
  gunzipBounded,
  MAX_GUNZIPPED_FILE_SIZE: 50 * 1024 * 1024,
}));
vi.mock("@mendable/firecrawl-rs", () => ({ processSitemap }));
vi.mock("../scrapeURL", () => ({ scrapeURL }));
vi.mock("../../service/service", () => ({ installedService: () => undefined }));
vi.mock("../../lib/cost-tracking", () => ({ CostTracking: class {} }));
vi.mock("../../controllers/v2/types", () => {
  const scrapeOptions = { parse: (x: unknown) => x };
  return {
    scrapeOptions,
    getV2RequestSchemas: () => ({ scrapeOptions }),
  };
});
vi.mock("../../lib/logger", () => {
  const mk = (): Record<string, unknown> => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => mk(),
  });
  return { logger: mk() };
});

import { SitemapError } from "../../lib/error";
import { scrapeSitemap, SITEMAP_FETCH_TIMEOUT_MS } from "./sitemap";

const base = {
  maxAge: 0,
  zeroDataRetention: false,
  location: undefined,
  crawlId: "crawl-1",
};

describe("scrapeSitemap fetch deadline", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    gunzipBounded.mockResolvedValue(Buffer.from("<urlset/>"));
    processSitemap.mockResolvedValue({ instructions: [] });
    scrapeURL.mockResolvedValue({
      success: true,
      document: {
        rawHtml: "<urlset/>",
        metadata: { statusCode: 200 },
      },
    });
  });

  it("uses the same budget /map gives a sitemap fetch", () => {
    expect(SITEMAP_FETCH_TIMEOUT_MS).toBe(120_000);
  });

  describe("gzipped sitemaps", () => {
    const url = "https://example.com/sitemap.xml.gz";

    it("passes the abort signal to the download", async () => {
      fetchFileToBuffer.mockResolvedValue({ buffer: Buffer.from("gz") });
      const abort = new AbortController().signal;
      await scrapeSitemap({ ...base, url, abort });
      expect(fetchFileToBuffer).toHaveBeenCalledTimes(1);
      const [, , init] = fetchFileToBuffer.mock.calls[0];
      expect(init).toEqual({ signal: abort });
    });

    it("still downloads without init when no signal is given", async () => {
      fetchFileToBuffer.mockResolvedValue({ buffer: Buffer.from("gz") });
      await scrapeSitemap({ ...base, url });
      expect(fetchFileToBuffer.mock.calls[0][2]).toBeUndefined();
    });

    it("turns a download that dies after the deadline into a SitemapError", async () => {
      const controller = new AbortController();
      fetchFileToBuffer.mockImplementation(async () => {
        controller.abort();
        throw new DOMException("The operation timed out", "TimeoutError");
      });
      const error = await scrapeSitemap({
        ...base,
        url,
        abort: controller.signal,
      }).catch((e) => e);
      expect(error).toBeInstanceOf(SitemapError);
      expect(error.message).toMatch(/time limit/);
    });

    it("leaves other download errors alone when the signal has not fired", async () => {
      const failure = new Error("connection reset");
      fetchFileToBuffer.mockRejectedValue(failure);
      await expect(
        scrapeSitemap({
          ...base,
          url,
          abort: new AbortController().signal,
        }),
      ).rejects.toBe(failure);
    });
  });

  describe("plain xml sitemaps", () => {
    const url = "https://example.com/sitemap.xml";

    it("hands the signal to scrapeURL as an external abort", async () => {
      const abort = new AbortController().signal;
      await scrapeSitemap({ ...base, url, abort });
      const options = scrapeURL.mock.calls[0][3];
      expect(options.externalAbort.signal).toBe(abort);
      expect(options.externalAbort.tier).toBe("external");
      expect(options.externalAbort.throwable()).toBeInstanceOf(Error);
    });

    it("sets no external abort when no signal is given", async () => {
      await scrapeSitemap({ ...base, url });
      expect(scrapeURL.mock.calls[0][3].externalAbort).toBeUndefined();
    });
  });
});
