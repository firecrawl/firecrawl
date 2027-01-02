import { deflateSync } from "node:zlib";
import { Headers as UndiciHeaders } from "undici";
import { createLogger } from "winston";
import {
  applyScrapeOptionsDefaults,
  batchScrapeRequestSchema,
  crawlRequestSchema,
  parseRequestSchema,
  scrapeOptions,
  scrapeRequestSchema,
  searchRequestSchema,
} from "../../../controllers/v2/types";
import type { Document } from "../../../controllers/v2/types";
import { CostTracking } from "../../../lib/cost-tracking";
import type { Meta } from "..";
import { executeTransformers } from "../transformers";
import { AbortManager } from "./abortManager";
import {
  enrichImages,
  IMAGE_FILE_UNCONFIGURED_WARNING,
  IMAGE_FILE_ZDR_WARNING,
} from "./enrichImages";

function makePng(
  width: number,
  height: number,
  pixelFn: (x: number, y: number) => [number, number, number, number],
): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Uint8Array): number => {
    let c = 0xff_ff_ff_ff;
    for (const byte of buf) {
      c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xff_ff_ff_ff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const typeBuf = Buffer.from(type, "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixelFn(x, y);
      const off = rowStart + 1 + x * 4;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
      raw[off + 3] = a;
    }
  }
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function makeStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function makeMeta(overrides: {
  formats: Meta["options"]["formats"];
  zeroDataRetention?: boolean;
}): Meta {
  const parsed = applyScrapeOptionsDefaults(scrapeOptions.parse({}));
  return {
    id: "test-scrape-images",
    url: "https://example.com/page",
    ctx: {
      teamId: "test-team",
      zeroDataRetention: overrides.zeroDataRetention ?? false,
    },
    state: {},
    options: {
      ...parsed,
      formats: overrides.formats,
      onlyMainContent: false,
    },
    internalOptions: {
      teamId: "test-team",
      orgId: null,
      zeroDataRetention: overrides.zeroDataRetention ?? false,
    },
    logger: createLogger({ silent: true }),
    abort: new AbortManager(),
    featureFlags: new Set(),
    mock: null,
    imageOcrEnabled: async () => false,
    pdfPrefetch: undefined,
    documentPrefetch: undefined,
    imagePrefetch: undefined,
    fetchPrefetch: undefined,
    costTracking: new CostTracking(),
    threatDecisions: [],
  };
}

describe("images format schema validation", () => {
  it("keeps plain 'images' and accepts enriched image format options", () => {
    const plain = scrapeRequestSchema.parse({
      url: "https://example.com",
      formats: ["images"],
    });
    expect(plain.formats).toEqual([{ type: "images" }]);

    const enriched = scrapeRequestSchema.parse({
      url: "https://example.com",
      formats: [
        {
          type: "images",
          detailed: true,
          enrich: ["dimensions", "classification", "file", "dimensions"],
          dedupe: "visual",
        },
      ],
    });
    expect(enriched.formats).toEqual([
      {
        type: "images",
        detailed: true,
        enrich: ["dimensions", "classification", "file"],
        dedupe: "visual",
      },
    ]);

    const searchRes = searchRequestSchema.parse({
      query: "firecrawl",
      scrapeOptions: {
        formats: [{ type: "images", detailed: true, dedupe: "visual" }],
      },
    });
    expect(searchRes.scrapeOptions?.formats).toEqual([
      { type: "images", detailed: true, dedupe: "visual" },
    ]);
  });

  it("rejects incompatible options and duplicate images formats, and accepts ZDR + file hosting", () => {
    expect(
      scrapeRequestSchema.safeParse({
        url: "https://example.com",
        formats: [{ type: "images", detailed: false, enrich: ["dimensions"] }],
      }).success,
    ).toBe(false);

    expect(
      scrapeRequestSchema.safeParse({
        url: "https://example.com",
        formats: ["images", { type: "images", detailed: true }],
      }).success,
    ).toBe(false);

    // enrich: ["file"] is accepted under ZDR; the file-host hook decides where it is stored
    expect(
      scrapeRequestSchema.safeParse({
        url: "https://example.com",
        zeroDataRetention: true,
        formats: [{ type: "images", enrich: ["file"] }],
      }).success,
    ).toBe(true);

    expect(
      batchScrapeRequestSchema.safeParse({
        urls: ["https://example.com"],
        zeroDataRetention: true,
        formats: [{ type: "images", enrich: ["dimensions", "file"] }],
      }).success,
    ).toBe(true);

    expect(
      crawlRequestSchema.safeParse({
        url: "https://example.com",
        zeroDataRetention: true,
        scrapeOptions: {
          formats: [{ type: "images", enrich: ["file"] }],
        },
      }).success,
    ).toBe(true);

    expect(
      parseRequestSchema.safeParse({
        zeroDataRetention: true,
        formats: [{ type: "images", enrich: ["file"] }],
        file: { buffer: Buffer.from("<html></html>"), filename: "test.html" },
      }).success,
    ).toBe(true);

    expect(
      scrapeRequestSchema.safeParse({
        url: "https://example.com",
        zeroDataRetention: true,
        formats: [
          {
            type: "images",
            enrich: ["dimensions", "classification"],
            dedupe: "visual",
          },
        ],
      }).success,
    ).toBe(true);
  });
});

describe("enrichImages", () => {
  const sampleHtml = `
    <html>
      <head>
        <link rel="icon" href="/favicon.ico" sizes="32x32" />
      </head>
      <body>
        <header>
          <a href="/"><img src="/assets/brand-logo.png" alt="Acme Logo" /></a>
        </header>
        <main>
          <img src="/photos/hero-small.png" alt="Mountain sunset" />
          <img src="/photos/hero-large.png" />
          <img src="http://169.254.169.254/latest/meta-data/" alt="Blocked" />
        </main>
      </body>
    </html>
  `;

  it("returns detailed objects with url and alt without network calls when only detailed: true is set", async () => {
    const fetchSpy = vi.fn();
    const res = await enrichImages({
      html: sampleHtml,
      baseUrl: "https://example.com/page",
      format: { type: "images", detailed: true },
      zeroDataRetention: false,
      fetchImpl: fetchSpy,
      allowLocal: false,
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res.images).toEqual([
      "https://example.com/assets/brand-logo.png",
      "https://example.com/photos/hero-small.png",
      "https://example.com/photos/hero-large.png",
      "http://169.254.169.254/latest/meta-data/",
      "https://example.com/favicon.ico",
    ]);
    expect(res.imageDetails).toEqual([
      { url: "https://example.com/assets/brand-logo.png", alt: "Acme Logo" },
      {
        url: "https://example.com/photos/hero-small.png",
        alt: "Mountain sunset",
      },
      { url: "https://example.com/photos/hero-large.png", alt: null },
      { url: "http://169.254.169.254/latest/meta-data/", alt: "Blocked" },
      { url: "https://example.com/favicon.ico", alt: null },
    ]);
  });

  it("probes dimensions, classifies, deduplicates visually keeping largest copy, and hosts files", async () => {
    const logoPng = makePng(120, 120, (x, y) =>
      x < 60 && y < 60 ? [10, 80, 200, 255] : [255, 255, 255, 0],
    );
    const heroSmallPng = makePng(40, 30, (x, y) => [
      Math.round(30 + (200 * x) / 40),
      Math.round(50 + (150 * y) / 30),
      Math.round(220 - (140 * x * y) / 1200),
      255,
    ]);
    const heroLargePng = makePng(160, 120, (x, y) => [
      Math.round(30 + (200 * x) / 160),
      Math.round(50 + (150 * y) / 120),
      Math.round(220 - (140 * x * y) / 19_200),
      255,
    ]);

    const fixtureByUrl = new Map<string, { bytes: Buffer; type: string }>([
      [
        "https://example.com/assets/brand-logo.png",
        { bytes: logoPng, type: "image/png" },
      ],
      [
        "https://example.com/photos/hero-small.png",
        { bytes: heroSmallPng, type: "image/png" },
      ],
      [
        "https://example.com/photos/hero-large.png",
        { bytes: heroLargePng, type: "image/png" },
      ],
    ]);

    const fetchedUrls: Array<string> = [];
    const uploadedUrls: Array<string> = [];

    const res = await enrichImages({
      html: sampleHtml,
      baseUrl: "https://example.com/page",
      format: {
        type: "images",
        enrich: ["dimensions", "classification", "file"],
        dedupe: "visual",
      },
      zeroDataRetention: false,
      allowLocal: false,
      lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
      fetchImpl: async url => {
        fetchedUrls.push(url);
        const fixture = fixtureByUrl.get(url);
        if (!fixture) {
          return {
            status: 404,
            headers: new UndiciHeaders(),
            body: makeStream(Buffer.alloc(0)),
          };
        }
        return {
          status: 200,
          headers: new UndiciHeaders({
            "content-type": fixture.type,
            "content-length": String(fixture.bytes.length),
          }),
          body: makeStream(fixture.bytes),
        };
      },
      uploadFile: async ({ url }) => {
        uploadedUrls.push(url);
        return `https://storage.googleapis.com/media-bucket/${encodeURIComponent(url)}?X-Goog-Expires=86400`;
      },
    });

    // Metadata IP must never be fetched
    expect(fetchedUrls).not.toContain(
      "http://169.254.169.254/latest/meta-data/",
    );

    // Visual dedupe collapsed hero-small into hero-large
    expect(res.images).toContain("https://example.com/photos/hero-large.png");
    expect(res.images).not.toContain(
      "https://example.com/photos/hero-small.png",
    );

    const heroDetail = res.imageDetails?.find(
      d => d.url === "https://example.com/photos/hero-large.png",
    );
    expect(heroDetail).toEqual({
      url: "https://example.com/photos/hero-large.png",
      alt: "Mountain sunset", // inherited from lower-res duplicate
      width: 160,
      height: 120,
      classification: "photography",
      fileUrl:
        "https://storage.googleapis.com/media-bucket/https%3A%2F%2Fexample.com%2Fphotos%2Fhero-large.png?X-Goog-Expires=86400",
    });

    const logoDetail = res.imageDetails?.find(
      d => d.url === "https://example.com/assets/brand-logo.png",
    );
    expect(logoDetail?.classification).toBe("logo");
    expect(logoDetail?.width).toBe(120);
    expect(logoDetail?.height).toBe(120);

    // Lower-res duplicate was not uploaded
    expect(uploadedUrls).not.toContain(
      "https://example.com/photos/hero-small.png",
    );
  });

  it("enforces zeroDataRetention by skipping file uploads, omitting fileUrl, and emitting a warning", async () => {
    const logoPng = makePng(64, 64, () => [10, 20, 30, 255]);
    const uploadSpy = vi.fn();

    const res = await enrichImages({
      html: `<img src="data:image/png;base64,${logoPng.toString("base64")}" alt="Inline" />`,
      baseUrl: "https://example.com/page",
      format: { type: "images", enrich: ["dimensions", "file"] },
      zeroDataRetention: true,
      uploadFile: uploadSpy,
    });

    expect(uploadSpy).not.toHaveBeenCalled();
    expect(res.fetchedFiles).toBeUndefined();
    expect(res.warnings).toContain(IMAGE_FILE_ZDR_WARNING);
    expect(res.imageDetails).toEqual([
      {
        url: `data:image/png;base64,${logoPng.toString("base64")}`,
        alt: "Inline",
        width: 64,
        height: 64,
      },
    ]);
  });

  it("buffers bytes for a ZDR file-host hook without calling uploadFile when zdrFileBuffering is set", async () => {
    const logoPng = makePng(64, 64, () => [10, 20, 30, 255]);
    const dataUri = `data:image/png;base64,${logoPng.toString("base64")}`;
    const uploadSpy = vi.fn();

    const res = await enrichImages({
      html: `<img src="${dataUri}" alt="Inline" />`,
      baseUrl: "https://example.com/page",
      format: { type: "images", enrich: ["dimensions", "file"] },
      zeroDataRetention: true,
      zdrFileBuffering: true,
      uploadFile: uploadSpy,
    });

    expect(uploadSpy).not.toHaveBeenCalled();
    expect(res.warnings).not.toContain(IMAGE_FILE_ZDR_WARNING);
    expect(res.fetchedFiles?.get(dataUri)?.bytes.equals(logoPng)).toBe(true);
    expect(res.imageDetails?.[0]?.fileUrl).toBeUndefined();
  });
});

describe("executeTransformers images backwards compatibility and ZDR guards", () => {
  const inlinePng = makePng(32, 24, () => [100, 150, 200, 255]);
  const dataUri = `data:image/png;base64,${inlinePng.toString("base64")}`;

  it("keeps plain formats: ['images'] returning string[] with no imageDetails", async () => {
    const meta = makeMeta({ formats: [{ type: "images" }] });
    const doc: Document = {
      rawHtml: `<html><body><img src="https://example.com/pic.jpg" alt="Pic" /></body></html>`,
      metadata: {
        url: "https://example.com/page",
        sourceURL: "https://example.com/page",
        statusCode: 200,
        proxyUsed: "basic",
      },
    };

    const result = await executeTransformers(meta, doc);
    expect(result.images).toEqual(["https://example.com/pic.jpg"]);
    expect(result.imageDetails).toBeUndefined();
  });

  it("populates imageDetails for enriched images and warns when file hosting is unconfigured", async () => {
    const meta = makeMeta({
      formats: [{ type: "images", enrich: ["dimensions", "file"] }],
      zeroDataRetention: false,
    });
    const doc: Document = {
      rawHtml: `<html><body><img src="${dataUri}" alt="Sample" /></body></html>`,
      metadata: {
        url: "https://example.com/page",
        sourceURL: "https://example.com/page",
        statusCode: 200,
        proxyUsed: "basic",
      },
    };

    const result = await executeTransformers(meta, doc);
    expect(result.images).toEqual([dataUri]);
    expect(result.imageDetails).toEqual([
      { url: dataUri, alt: "Sample", width: 32, height: 24 },
    ]);
    expect(result.warning).toContain(IMAGE_FILE_UNCONFIGURED_WARNING);
    expect(meta.state.enrichedImageFiles).toBeUndefined();
  });

  it("blocks file hosting and emits ZDR warning in executeTransformers under zeroDataRetention", async () => {
    const meta = makeMeta({
      formats: [{ type: "images", enrich: ["dimensions", "file"] }],
      zeroDataRetention: true,
    });
    const doc: Document = {
      rawHtml: `<html><body><img src="${dataUri}" alt="Sample" /></body></html>`,
      metadata: {
        url: "https://example.com/page",
        sourceURL: "https://example.com/page",
        statusCode: 200,
        proxyUsed: "basic",
      },
    };

    const result = await executeTransformers(meta, doc);
    expect(result.imageDetails?.[0]?.fileUrl).toBeUndefined();
    expect(result.warning).toContain(IMAGE_FILE_ZDR_WARNING);
    expect(meta.state.enrichedImageFiles).toBeUndefined();
  });

  it("skips live outbound fetches and omits unconfigured warning under lockdown", async () => {
    const meta = makeMeta({
      formats: [{ type: "images", enrich: ["dimensions", "file"] }],
      zeroDataRetention: false,
    });
    meta.ctx = {
      teamId: "test-team",
      zeroDataRetention: false,
      lockdown: true,
    };
    const doc: Document = {
      rawHtml: `<html><body><img src="https://example.com/live.png" width="320" height="240" alt="Cached" /></body></html>`,
      metadata: {
        url: "https://example.com/page",
        sourceURL: "https://example.com/page",
        statusCode: 200,
        proxyUsed: "basic",
      },
    };

    const result = await executeTransformers(meta, doc);
    expect(result.imageDetails).toEqual([
      {
        url: "https://example.com/live.png",
        alt: "Cached",
        width: 320,
        height: 240,
      },
    ]);
    expect(result.warning).toContain(IMAGE_FILE_ZDR_WARNING);
    expect(result.warning).not.toContain(IMAGE_FILE_UNCONFIGURED_WARNING);
    expect(meta.state.enrichedImageFiles).toBeUndefined();
    expect(meta.state.enrichedImageAttemptedUrls).toBeUndefined();
  });
});
