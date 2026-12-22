import { deflateSync } from "node:zlib";
import { Headers as UndiciHeaders } from "undici";
import {
  classifyImage,
  computeImageVisualFingerprint,
  dedupeVisualImages,
  extractImageDimensions,
  fetchImageBytes,
  hammingDistance64,
  isPrivateOrLocalHost,
} from "./imageAnalysis";
import type { ExtractedImageCandidate } from "./extractImages";

// Helper to build a valid minimal RGBA PNG with arbitrary pixel generator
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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter None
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

// Helper to build an uncompressed 24-bit BMP
function makeBmp(
  width: number,
  height: number,
  pixelFn: (x: number, y: number) => [number, number, number],
): Buffer {
  const rowStride = Math.ceil((width * 3) / 4) * 4;
  const pixelBytes = rowStride * height;
  const buf = Buffer.alloc(54 + pixelBytes);
  buf[0] = 0x42;
  buf[1] = 0x4d;
  buf.writeUInt32LE(buf.length, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(0, 30);

  for (let y = 0; y < height; y++) {
    const dstY = height - 1 - y;
    const rowStart = 54 + dstY * rowStride;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixelFn(x, y);
      const off = rowStart + x * 3;
      buf[off] = b;
      buf[off + 1] = g;
      buf[off + 2] = r;
    }
  }
  return buf;
}

function makeStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

describe("extractImageDimensions", () => {
  it("extracts dimensions from PNG", () => {
    const png = makePng(120, 80, () => [100, 150, 200, 255]);
    expect(extractImageDimensions(png, "image/png")).toEqual({
      width: 120,
      height: 80,
    });
  });

  it("extracts dimensions from JPEG SOF0", () => {
    // Minimal SOI + APP0 + SOF0 (640x480) + EOI
    const jpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b,
      0x08, 0x01, 0xe0, 0x02, 0x80, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9,
    ]);
    expect(extractImageDimensions(jpeg, "image/jpeg")).toEqual({
      width: 640,
      height: 480,
    });
  });

  it("extracts dimensions from GIF", () => {
    const gif = Buffer.alloc(14);
    gif.write("GIF89a", 0, "ascii");
    gif.writeUInt16LE(320, 6);
    gif.writeUInt16LE(240, 8);
    expect(extractImageDimensions(gif, "image/gif")).toEqual({
      width: 320,
      height: 240,
    });
  });

  it("extracts dimensions from WebP VP8X, VP8L, and VP8", () => {
    // VP8X (1024x768)
    const vp8x = Buffer.alloc(30);
    vp8x.write("RIFF", 0, "ascii");
    vp8x.write("WEBPVP8X", 8, "ascii");
    const wMinus1 = 1024 - 1;
    const hMinus1 = 768 - 1;
    vp8x[24] = wMinus1 & 0xff;
    vp8x[25] = (wMinus1 >> 8) & 0xff;
    vp8x[26] = (wMinus1 >> 16) & 0xff;
    vp8x[27] = hMinus1 & 0xff;
    vp8x[28] = (hMinus1 >> 8) & 0xff;
    vp8x[29] = (hMinus1 >> 16) & 0xff;
    expect(extractImageDimensions(vp8x, "image/webp")).toEqual({
      width: 1024,
      height: 768,
    });

    // VP8L (500x300)
    const vp8l = Buffer.alloc(25);
    vp8l.write("RIFF", 0, "ascii");
    vp8l.write("WEBPVP8L", 8, "ascii");
    vp8l[20] = 0x2f;
    vp8l.writeUInt32LE((499 & 0x3f_ff) | ((299 & 0x3f_ff) << 14), 21);
    expect(extractImageDimensions(vp8l, "image/webp")).toEqual({
      width: 500,
      height: 300,
    });

    // VP8 lossy (800x600)
    const vp8 = Buffer.alloc(30);
    vp8.write("RIFF", 0, "ascii");
    vp8.write("WEBPVP8 ", 8, "ascii");
    vp8[23] = 0x9d;
    vp8[24] = 0x01;
    vp8[25] = 0x2a;
    vp8.writeUInt16LE(800, 26);
    vp8.writeUInt16LE(600, 28);
    expect(extractImageDimensions(vp8, "image/webp")).toEqual({
      width: 800,
      height: 600,
    });
  });

  it("extracts dimensions from BMP, ICO, SVG, AVIF, and TIFF", () => {
    const bmp = makeBmp(40, 30, () => [10, 20, 30]);
    expect(extractImageDimensions(bmp, "image/bmp")).toEqual({
      width: 40,
      height: 30,
    });

    // ICO with 16x16 and 64x64 entries -> picks largest (64x64)
    const ico = Buffer.alloc(6 + 32);
    ico[2] = 1;
    ico.writeUInt16LE(2, 4);
    ico[6] = 16;
    ico[7] = 16;
    ico[22] = 64;
    ico[23] = 64;
    expect(extractImageDimensions(ico, "image/x-icon")).toEqual({
      width: 64,
      height: 64,
    });

    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" stroke-width="2" viewBox="0 0 200 50"><rect/></svg>',
      "utf8",
    );
    expect(extractImageDimensions(svg, "image/svg+xml")).toEqual({
      width: 200,
      height: 50,
    });

    const svgWithStrokeAndSize = Buffer.from(
      '<svg stroke-width="2" max-width="999" width="24" height="24"><path/></svg>',
      "utf8",
    );
    expect(
      extractImageDimensions(svgWithStrokeAndSize, "image/svg+xml"),
    ).toEqual({
      width: 24,
      height: 24,
    });

    // Truncated range-probed AVIF meta box with thumbnail ispe (160x90) + primary ispe (1920x1080)
    const thumbIspe = Buffer.alloc(20);
    thumbIspe.writeUInt32BE(20, 0);
    thumbIspe.write("ispe", 4, "ascii");
    thumbIspe.writeUInt32BE(160, 12);
    thumbIspe.writeUInt32BE(90, 16);
    const ispe = Buffer.alloc(20);
    ispe.writeUInt32BE(20, 0);
    ispe.write("ispe", 4, "ascii");
    ispe.writeUInt32BE(1920, 12);
    ispe.writeUInt32BE(1080, 16);
    const ipco = Buffer.concat([
      Buffer.from([0, 0, 0, 48]),
      Buffer.from("ipco", "ascii"),
      thumbIspe,
      ispe,
    ]);
    const iprp = Buffer.concat([
      Buffer.from([0, 0, 0, 56]),
      Buffer.from("iprp", "ascii"),
      ipco,
    ]);
    // Declare meta box larger than the buffer (simulating a 64KB range probe truncating trailing EXIF)
    const meta = Buffer.concat([
      Buffer.from([0, 1, 0, 0]),
      Buffer.from("meta", "ascii"),
      Buffer.alloc(4), // FullBox version/flags
      iprp,
    ]);
    const ftyp = Buffer.concat([
      Buffer.from([0, 0, 0, 16]),
      Buffer.from("ftypavif", "ascii"),
      Buffer.alloc(4),
    ]);
    expect(
      extractImageDimensions(Buffer.concat([ftyp, meta]), "image/avif"),
    ).toEqual({ width: 1920, height: 1080 });

    // Little-endian TIFF (128x96)
    const tiff = Buffer.alloc(8 + 2 + 24);
    tiff.write("II", 0, "ascii");
    tiff.writeUInt16LE(42, 2);
    tiff.writeUInt32LE(8, 4);
    tiff.writeUInt16LE(2, 8);
    tiff.writeUInt16LE(256, 10); // ImageWidth
    tiff.writeUInt16LE(4, 12); // LONG
    tiff.writeUInt32LE(1, 14);
    tiff.writeUInt32LE(128, 18);
    tiff.writeUInt16LE(257, 22); // ImageLength
    tiff.writeUInt16LE(4, 24);
    tiff.writeUInt32LE(1, 26);
    tiff.writeUInt32LE(96, 30);
    expect(extractImageDimensions(tiff, "image/tiff")).toEqual({
      width: 128,
      height: 96,
    });
  });
});

function gradientScene(
  nx: number,
  ny: number,
): [number, number, number, number] {
  const r = Math.round(30 + 200 * nx);
  const g = Math.round(40 + 180 * ny);
  const b = Math.round(220 - 150 * nx * ny);
  return [r, g, b, 255];
}

function checkerboardScene(
  nx: number,
  ny: number,
): [number, number, number, number] {
  const dark = (Math.floor(nx * 4) + Math.floor(ny * 4)) % 2 === 0;
  return dark ? [20, 30, 40, 255] : [230, 240, 250, 255];
}

function baseCandidate(
  overrides: Partial<ExtractedImageCandidate>,
): ExtractedImageCandidate {
  return {
    url: "https://example.com/image.png",
    alt: null,
    source: "img",
    contextHints: {},
    ...overrides,
  };
}

describe("perceptual hashing and visual deduplication", () => {
  it("deduplicates resized copies of the same image and keeps the highest resolution", () => {
    const smallPng = makePng(36, 32, (x, y) => gradientScene(x / 36, y / 32));
    const largePng = makePng(144, 128, (x, y) =>
      gradientScene(x / 144, y / 128),
    );
    const otherPng = makePng(100, 100, (x, y) =>
      checkerboardScene(x / 100, y / 100),
    );

    const fpSmall = computeImageVisualFingerprint(smallPng, "image/png");
    const fpLarge = computeImageVisualFingerprint(largePng, "image/png");
    const fpOther = computeImageVisualFingerprint(otherPng, "image/png");

    expect(fpSmall.dHash).toBeDefined();
    expect(fpLarge.dHash).toBeDefined();
    expect(
      hammingDistance64(fpSmall.dHash!, fpLarge.dHash!),
    ).toBeLessThanOrEqual(4);
    expect(hammingDistance64(fpLarge.dHash!, fpOther.dHash!)).toBeGreaterThan(
      10,
    );

    const kept = dedupeVisualImages([
      {
        url: "https://cdn.example.com/thumb.png",
        alt: "Scenic view",
        width: 36,
        height: 32,
        byteLength: smallPng.length,
        fingerprint: fpSmall,
      },
      {
        url: "https://cdn.example.com/other.png",
        alt: "Checkerboard",
        width: 100,
        height: 100,
        byteLength: otherPng.length,
        fingerprint: fpOther,
      },
      {
        url: "https://cdn.example.com/hero.png",
        alt: null,
        width: 144,
        height: 128,
        byteLength: largePng.length,
        fingerprint: fpLarge,
      },
    ]);

    expect(kept).toHaveLength(2);
    // Cluster 1 keeps highest-res hero.png at the cluster's original position (0) and inherits non-null alt
    expect(kept[0].url).toBe("https://cdn.example.com/hero.png");
    expect(kept[0].alt).toBe("Scenic view");
    expect(kept[0].width).toBe(144);
    expect(kept[1].url).toBe("https://cdn.example.com/other.png");
  });

  it("does not collapse solid-color swatches or distinct colorways of the same gradient", () => {
    const redSwatch = makePng(64, 64, () => [220, 20, 20, 255]);
    const blueSwatch = makePng(64, 64, () => [20, 20, 220, 255]);

    const redGradient = makePng(64, 64, (x, y) => [
      Math.round(120 + (120 * x) / 64),
      Math.round(20 + (40 * y) / 64),
      20,
      255,
    ]);
    const blueGradient = makePng(64, 64, (x, y) => [
      20,
      Math.round(20 + (40 * y) / 64),
      Math.round(120 + (120 * x) / 64),
      255,
    ]);

    const swatches = dedupeVisualImages([
      {
        url: "https://shop.example.com/red.png",
        width: 64,
        height: 64,
        fingerprint: computeImageVisualFingerprint(redSwatch, "image/png"),
      },
      {
        url: "https://shop.example.com/blue.png",
        width: 64,
        height: 64,
        fingerprint: computeImageVisualFingerprint(blueSwatch, "image/png"),
      },
    ]);
    expect(swatches).toHaveLength(2);

    const colorways = dedupeVisualImages([
      {
        url: "https://shop.example.com/jacket-red.png",
        width: 64,
        height: 64,
        fingerprint: computeImageVisualFingerprint(redGradient, "image/png"),
      },
      {
        url: "https://shop.example.com/jacket-blue.png",
        width: 64,
        height: 64,
        fingerprint: computeImageVisualFingerprint(blueGradient, "image/png"),
      },
    ]);
    expect(colorways).toHaveLength(2);

    // Tiny (< 9x8) solid images must stay low-variance and never falsely collide across colors
    const tinyRed = makePng(4, 4, () => [220, 20, 20, 255]);
    const tinyBlue = makePng(4, 4, () => [20, 20, 220, 255]);
    const fpTinyRed = computeImageVisualFingerprint(tinyRed, "image/png");
    const fpTinyBlue = computeImageVisualFingerprint(tinyBlue, "image/png");
    expect(fpTinyRed.isLowVariance).toBe(true);
    expect(fpTinyBlue.isLowVariance).toBe(true);
    expect(
      dedupeVisualImages([
        {
          url: "https://shop.example.com/r4.png",
          width: 4,
          height: 4,
          fingerprint: fpTinyRed,
        },
        {
          url: "https://shop.example.com/b4.png",
          width: 4,
          height: 4,
          fingerprint: fpTinyBlue,
        },
      ]),
    ).toHaveLength(2);
  });

  it("deduplicates resized BMP and PNG of the same scene across formats", () => {
    const smallBmp = makeBmp(36, 32, (x, y) => {
      const [r, g, b] = gradientScene(x / 36, y / 32);
      return [r, g, b];
    });
    const largePng = makePng(108, 96, (x, y) => gradientScene(x / 108, y / 96));

    const kept = dedupeVisualImages([
      {
        url: "https://cdn.example.com/small.bmp",
        width: 36,
        height: 32,
        fingerprint: computeImageVisualFingerprint(smallBmp, "image/bmp"),
      },
      {
        url: "https://cdn.example.com/large.png",
        width: 108,
        height: 96,
        fingerprint: computeImageVisualFingerprint(largePng, "image/png"),
      },
    ]);

    expect(kept).toHaveLength(1);
    expect(kept[0].url).toBe("https://cdn.example.com/large.png");
  });

  it("uses resize-param canonicalization fallback for WebP without merging distinct IDs", () => {
    const kept = dedupeVisualImages([
      {
        url: "https://cdn.example.com/photo.webp?w=300&q=75",
        width: 300,
        height: 200,
      },
      {
        url: "https://cdn.example.com/photo.webp?w=1200&q=90",
        width: 1200,
        height: 800,
      },
      {
        url: "https://cdn.example.com/photo.webp?id=2&w=1200",
        width: 1200,
        height: 800,
      },
    ]);

    expect(kept.map(i => i.url)).toEqual([
      "https://cdn.example.com/photo.webp?w=1200&q=90",
      "https://cdn.example.com/photo.webp?id=2&w=1200",
    ]);
  });
});

describe("classifyImage", () => {
  it("classifies logos, wordmarks, icons, patterns, illustrations, graphics, and photography", () => {
    expect(
      classifyImage(
        baseCandidate({
          url: "https://example.com/assets/acme-logo.svg",
          alt: "Acme Logo",
          contextHints: {
            inHeaderOrNav: true,
            inLinkToHome: true,
            isSvg: true,
          },
        }),
        { width: 120, height: 120, contentType: "image/svg+xml" },
      ),
    ).toBe("logo");

    expect(
      classifyImage(
        baseCandidate({
          url: "https://example.com/assets/acme-logo.svg",
          alt: "Acme Logo",
          contextHints: {
            inHeaderOrNav: true,
            inLinkToHome: true,
            isSvg: true,
          },
        }),
        { width: 300, height: 48, contentType: "image/svg+xml" },
      ),
    ).toBe("wordmark");

    expect(
      classifyImage(
        baseCandidate({
          url: "https://example.com/favicon.ico",
          source: "link-icon",
        }),
        { width: 32, height: 32, contentType: "image/x-icon" },
      ),
    ).toBe("icon");

    expect(
      classifyImage(
        baseCandidate({
          url: "https://example.com/bg/dot-pattern.png",
          source: "background",
        }),
        { width: 64, height: 64, contentType: "image/png" },
      ),
    ).toBe("pattern");

    expect(
      classifyImage(
        baseCandidate({
          url: "https://example.com/hero-illustration.svg",
          alt: "Product illustration",
          contextHints: { isSvg: true },
        }),
        { width: 600, height: 400, contentType: "image/svg+xml" },
      ),
    ).toBe("illustration");

    expect(
      classifyImage(
        baseCandidate({
          url: "https://example.com/docs/architecture-diagram.png",
          alt: "System diagram",
        }),
        { width: 1000, height: 600, contentType: "image/png" },
      ),
    ).toBe("graphic");

    expect(
      classifyImage(
        baseCandidate({
          url: "https://example.com/media/12345.jpg",
          alt: "Mountain sunrise",
        }),
        { width: 1200, height: 800, contentType: "image/jpeg" },
      ),
    ).toBe("photography");
  });

  it("uses branding signals when available", () => {
    expect(
      classifyImage(
        baseCandidate({ url: "https://example.com/mark.png" }),
        { width: 200, height: 200, contentType: "image/png" },
        { logoUrl: "https://example.com/mark.png" },
      ),
    ).toBe("logo");

    expect(
      classifyImage(
        baseCandidate({ url: "https://example.com/fav.png" }),
        { width: 128, height: 128, contentType: "image/png" },
        { faviconUrl: "https://example.com/fav.png" },
      ),
    ).toBe("icon");
  });
});

describe("fetchImageBytes SSRF protection and bounds", () => {
  it("blocks private IP literals, localhost, credentials, and non-HTTP schemes", async () => {
    const fetchSpy = vi.fn();
    const blockedUrls = [
      "http://127.0.0.1/secret.png",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.5/internal.png",
      "http://192.168.1.10/router.png",
      "http://[::1]/local.png",
      "http://localhost:8080/a.png",
      "http://sub.localhost/a.png",
      "file:///etc/passwd",
      "ftp://example.com/a.png",
      "https://user:pass@example.com/a.png",
    ];

    for (const url of blockedUrls) {
      const res = await fetchImageBytes(url, {
        fetchImpl: fetchSpy,
        allowLocal: false,
      });
      expect(res).toBeNull();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(isPrivateOrLocalHost("169.254.169.254")).toBe(true);
    expect(isPrivateOrLocalHost("93.184.216.34")).toBe(false);
  });

  it("blocks DNS rebinding to private IPs and redirects to private targets", async () => {
    const fetchSpy = vi.fn(async () => ({
      status: 302,
      headers: new UndiciHeaders({
        location: "http://169.254.169.254/latest/meta-data/",
      }),
      body: makeStream(Buffer.alloc(0)),
    }));

    // DNS resolves directly to private IP -> blocked before fetch
    const dnsRebound = await fetchImageBytes("https://rebind.example/a.png", {
      fetchImpl: fetchSpy,
      lookupImpl: async () => [{ address: "169.254.169.254", family: 4 }],
      allowLocal: false,
    });
    expect(dnsRebound).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Public URL redirects to metadata IP -> second hop blocked
    const redirected = await fetchImageBytes("https://public.example/a.png", {
      fetchImpl: fetchSpy,
      lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
      allowLocal: false,
    });
    expect(redirected).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("enforces byte caps and rejects HTML error payloads", async () => {
    const bigPng = makePng(64, 64, (x, y) => [x * 4, y * 4, 100, 255]);
    const oversized = await fetchImageBytes("https://public.example/big.png", {
      maxBytes: 64,
      allowLocal: false,
      lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
      fetchImpl: async () => ({
        status: 200,
        headers: new UndiciHeaders({
          "content-type": "image/png",
          "content-length": String(bigPng.length),
        }),
        body: makeStream(bigPng),
      }),
    });
    expect(oversized).toBeNull();

    const htmlPayload = await fetchImageBytes(
      "https://public.example/404.png",
      {
        allowLocal: false,
        lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchImpl: async () => ({
          status: 200,
          headers: new UndiciHeaders({ "content-type": "image/png" }),
          body: makeStream(
            Buffer.from("<!-- comment --><html>Not Found</html>"),
          ),
        }),
      },
    );
    expect(htmlPayload).toBeNull();

    // Non-SVG data:image/svg+xml payload must be rejected
    expect(
      await fetchImageBytes("data:image/svg+xml,<script>alert(1)</script>", {
        allowLocal: false,
      }),
    ).toBeNull();
  });

  it("decodes inline data:image URIs without issuing network requests", async () => {
    const png = makePng(16, 16, () => [10, 20, 30, 255]);
    const dataUri = `data:image/png;base64,${png.toString("base64")}`;
    const fetchSpy = vi.fn();

    const result = await fetchImageBytes(dataUri, {
      fetchImpl: fetchSpy,
      allowLocal: false,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result?.contentType).toBe("image/png");
    expect(extractImageDimensions(result!.bytes, result!.contentType)).toEqual({
      width: 16,
      height: 16,
    });
  });
});
