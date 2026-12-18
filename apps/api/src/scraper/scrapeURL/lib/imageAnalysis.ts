import crypto from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { isIP } from "node:net";
import { inflateSync } from "node:zlib";
import {
  Agent,
  Headers as UndiciHeaders,
  ProxyAgent,
  fetch as undiciFetch,
} from "undici";
import type { Dispatcher } from "undici";
import { config } from "../../../config";
import type { ImageClassification } from "../../../controllers/v2/types";
import { sniffImageContentType } from "../../../lib/image-formats";
import { isIPPrivate } from "../engines/utils/safeFetch";
import type { ExtractedImageCandidate } from "./extractImages";

export const DEFAULT_IMAGE_FETCH_TIMEOUT_MS = 8000;
export const DEFAULT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const DEFAULT_DIMENSION_PROBE_BYTES = 64 * 1024;
const MAX_IMAGE_REDIRECTS = 5;
const MAX_DECODE_PIXELS = 16_777_216; // 4096 x 4096
const MAX_PNG_INFLATE_BYTES = 32 * 1024 * 1024;
const DHASH_WIDTH = 9;
const DHASH_HEIGHT = 8;
const DHASH_MAX_HAMMING = 6;

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface ImagePixelStats {
  uniqueQuantizedColors: number;
  transparentRatio: number;
}

export interface ImageVisualFingerprint {
  contentHash: string;
  dHash?: bigint;
  isLowVariance?: boolean;
  meanRgb?: [number, number, number];
  pixelStats?: ImagePixelStats;
}

export interface FetchedImageBytes {
  bytes: Buffer;
  contentType: string;
  finalUrl: string;
  byteLength: number;
  isPartial: boolean;
}

interface StreamReadStep {
  done: boolean;
  value?: unknown;
}

export interface ImageFetchResponse {
  status: number;
  headers: { get(name: string): string | null };
  body: {
    getReader(): {
      read(): Promise<StreamReadStep>;
      cancel(): Promise<void>;
    };
    cancel(): Promise<void>;
  } | null;
}

export interface ImageFetchDeps {
  fetchImpl?: (
    input: string,
    init?: {
      method?: string;
      headers?: UndiciHeaders;
      redirect?: "manual";
      signal?: AbortSignal;
      dispatcher?: Dispatcher;
    },
  ) => Promise<ImageFetchResponse>;
  lookupImpl?: (hostname: string) => Promise<Array<LookupAddress>>;
  allowLocal?: boolean;
}

export interface FetchImageOptions extends ImageFetchDeps {
  timeoutMs?: number;
  maxBytes?: number;
  rangeProbe?: boolean;
  skipTlsVerification?: boolean;
  signal?: AbortSignal;
  /** Refuses plain http:// hops while PROXY_SERVER is set. */
  zeroDataRetention?: boolean;
}

export interface BrandingImageSignals {
  logoUrl?: string | null;
  faviconUrl?: string | null;
}

const RESIZE_QUERY_PARAMS = new Set([
  "w",
  "width",
  "h",
  "height",
  "q",
  "quality",
  "dpr",
  "imwidth",
  "impolicy",
  "resize",
  "size",
  "auto",
  "format",
  "fm",
]);

let sharedProxyAgent: ProxyAgent | undefined;
let sharedProxyKey: string | undefined;

function stripBrackets(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname;
}

export function isPrivateOrLocalHost(hostname: string): boolean {
  const cleaned = stripBrackets(hostname).toLowerCase();
  if (!cleaned) {
    return true;
  }
  if (/(^|\.)localhost\.?$/.test(cleaned)) {
    return true;
  }
  if (isIP(cleaned) !== 0) {
    return isIPPrivate(cleaned);
  }
  return false;
}

async function raceWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) {
    void promise.catch(() => undefined);
    throw new Error("Image DNS lookup aborted");
  }
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(new Error("Image DNS lookup aborted"));
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } catch (error: unknown) {
    void promise.catch(() => undefined);
    throw error;
  } finally {
    if (onAbort) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

async function resolveVerifiedRecords(
  hostname: string,
  allowLocal: boolean,
  signal: AbortSignal,
  lookupImpl?: (hostname: string) => Promise<Array<LookupAddress>>,
): Promise<Array<LookupAddress> | null> {
  const cleaned = stripBrackets(hostname);
  if (!cleaned) {
    return null;
  }
  if (!allowLocal && /(^|\.)localhost\.?$/i.test(cleaned)) {
    return null;
  }

  const ipVersion = isIP(cleaned);
  if (ipVersion !== 0) {
    if (!allowLocal && isIPPrivate(cleaned)) {
      return null;
    }
    return [{ address: cleaned, family: ipVersion }];
  }

  let records: Array<LookupAddress>;
  try {
    const lookupPromise = lookupImpl
      ? lookupImpl(cleaned)
      : dnsLookup(cleaned, { all: true, verbatim: true });
    records = await raceWithAbort(lookupPromise, signal);
  } catch {
    return null;
  }

  if (records.length === 0) {
    return null;
  }

  if (!allowLocal) {
    for (const record of records) {
      if (isIPPrivate(record.address)) {
        return null;
      }
    }
  }

  return records;
}

function sniffExtendedImageContentType(bytes: Uint8Array): string | null {
  const magic = sniffImageContentType(bytes);
  if (magic) {
    return magic;
  }

  // ICO (00 00 01 00) or CUR (00 00 02 00)
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    (bytes[2] === 0x01 || bytes[2] === 0x02) &&
    bytes[3] === 0x00
  ) {
    return "image/x-icon";
  }

  // SVG detection from leading UTF-8 bytes (strip optional UTF-8 BOM)
  const head = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 512)))
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimStart();
  if (
    head.startsWith("<svg") ||
    (head.startsWith("<?xml") && /<svg[\s>]/i.test(head))
  ) {
    return "image/svg+xml";
  }

  return null;
}

function decodeDataImageUri(
  url: string,
  maxBytes: number,
): FetchedImageBytes | null {
  if (!url.toLowerCase().startsWith("data:")) {
    return null;
  }
  const commaIdx = url.indexOf(",");
  if (commaIdx === -1) {
    return null;
  }

  const headerParts = url
    .slice(5, commaIdx)
    .split(";")
    .map(part => part.trim().toLowerCase())
    .filter(Boolean);
  const contentType = headerParts[0] ?? "";
  if (!/^image\/[a-z0-9.+-]+$/.test(contentType)) {
    return null;
  }
  const isBase64 = headerParts.slice(1).includes("base64");
  const payload = url.slice(commaIdx + 1);

  if (isBase64) {
    // Base64 expands bytes by 4/3; reject oversized payloads before allocating
    if (Math.ceil((payload.length * 3) / 4) > maxBytes) {
      return null;
    }
    const bytes = Buffer.from(payload, "base64");
    if (bytes.length === 0 || bytes.length > maxBytes) {
      return null;
    }
    const verified = sniffExtendedImageContentType(bytes);
    if (!verified) {
      return null;
    }
    return {
      bytes,
      contentType: verified,
      finalUrl: url,
      byteLength: bytes.length,
      isPartial: false,
    };
  }

  if (contentType === "image/svg+xml") {
    // Percent-encoding expands each byte at most 3x; reject oversized payloads before decoding
    if (payload.length > maxBytes * 3) {
      return null;
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(payload);
    } catch {
      decoded = payload;
    }
    const bytes = Buffer.from(decoded, "utf8");
    if (bytes.length === 0 || bytes.length > maxBytes) {
      return null;
    }
    if (sniffExtendedImageContentType(bytes) !== "image/svg+xml") {
      return null;
    }
    return {
      bytes,
      contentType: "image/svg+xml",
      finalUrl: url,
      byteLength: bytes.length,
      isPartial: false,
    };
  }

  return null;
}

async function readBoundedStream(
  response: Pick<ImageFetchResponse, "headers" | "body">,
  maxBytes: number,
  allowTruncate: boolean,
): Promise<{ buffer: Buffer; truncated: boolean } | null> {
  const declaredRaw = response.headers.get("content-length");
  if (!allowTruncate && declaredRaw !== null) {
    const declared = Number(declaredRaw);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
  }

  if (!response.body) {
    return { buffer: Buffer.alloc(0), truncated: false };
  }

  const chunks: Array<Uint8Array> = [];
  let totalBytes = 0;
  let truncated = false;
  const reader = response.body.getReader();

  try {
    while (true) {
      const next: StreamReadStep = await reader.read();
      if (next.done) {
        break;
      }
      const chunk = next.value;
      if (!(chunk instanceof Uint8Array)) {
        continue;
      }
      if (totalBytes + chunk.byteLength > maxBytes) {
        if (allowTruncate) {
          const remaining = maxBytes - totalBytes;
          if (remaining > 0) {
            chunks.push(chunk.subarray(0, remaining));
            totalBytes += remaining;
          }
          truncated = true;
          await reader.cancel().catch(() => undefined);
          break;
        }
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(chunk);
      totalBytes += chunk.byteLength;
    }
  } catch {
    return null;
  }

  return { buffer: Buffer.concat(chunks, totalBytes), truncated };
}

function getProxyAgent(skipTlsVerification: boolean): ProxyAgent {
  const rawServer = config.PROXY_SERVER ?? "";
  const uri = rawServer.includes("://") ? rawServer : `http://${rawServer}`;
  const token = config.PROXY_USERNAME
    ? `Basic ${Buffer.from(`${config.PROXY_USERNAME}:${config.PROXY_PASSWORD ?? ""}`).toString("base64")}`
    : undefined;
  const key = `${uri}|${token ?? ""}|${String(skipTlsVerification)}`;
  if (!sharedProxyAgent || sharedProxyKey !== key) {
    sharedProxyAgent = new ProxyAgent({
      uri,
      token,
      requestTls: { rejectUnauthorized: !skipTlsVerification },
    });
    sharedProxyKey = key;
  }
  return sharedProxyAgent;
}

/**
 * SSRF-safe, byte-bounded image fetcher with manual redirect verification and
 * DNS-pinned connections (protecting against private IPs and DNS rebinding).
 */
export async function fetchImageBytes(
  url: string,
  options: FetchImageOptions = {},
): Promise<FetchedImageBytes | null> {
  const maxBytes =
    options.maxBytes ??
    (options.rangeProbe
      ? DEFAULT_DIMENSION_PROBE_BYTES
      : DEFAULT_IMAGE_MAX_BYTES);

  if (url.toLowerCase().startsWith("data:")) {
    return decodeDataImageUri(url, maxBytes);
  }

  const allowLocal = options.allowLocal ?? config.ALLOW_LOCAL_WEBHOOKS === true;
  const timeoutMs = options.timeoutMs ?? DEFAULT_IMAGE_FETCH_TIMEOUT_MS;
  const skipTlsVerification = options.skipTlsVerification ?? false;

  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
  const combinedSignal = options.signal
    ? AbortSignal.any([options.signal, timeoutController.signal])
    : timeoutController.signal;

  try {
    let currentUrl = url;

    for (let hop = 0; hop <= MAX_IMAGE_REDIRECTS; hop++) {
      let parsed: URL;
      try {
        parsed = new URL(currentUrl);
      } catch {
        return null;
      }

      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      if (
        options.zeroDataRetention === true &&
        config.PROXY_SERVER &&
        parsed.protocol !== "https:"
      ) {
        return null;
      }
      if (!parsed.hostname || parsed.username || parsed.password) {
        return null;
      }
      if (!allowLocal && isPrivateOrLocalHost(parsed.hostname)) {
        return null;
      }

      // Always validate hop DNS resolves strictly to public IPs before any direct or proxied request.
      const records = await resolveVerifiedRecords(
        parsed.hostname,
        allowLocal,
        combinedSignal,
        options.lookupImpl,
      );
      if (!records) {
        return null;
      }

      let agentToClose: Agent | undefined;
      let dispatcher: Dispatcher | undefined;
      if (!options.fetchImpl) {
        if (config.PROXY_SERVER) {
          dispatcher = getProxyAgent(skipTlsVerification);
        } else {
          const agent = new Agent({
            connect: {
              rejectUnauthorized: !skipTlsVerification,
              lookup: (_host, lookupOpts, callback) => {
                if (
                  lookupOpts &&
                  typeof lookupOpts === "object" &&
                  lookupOpts.all
                ) {
                  callback(null, records);
                  return;
                }
                const primary = records[0];
                callback(null, primary.address, primary.family);
              },
            },
          });
          dispatcher = agent;
          agentToClose = agent;
        }
      }

      try {
        const headers = new UndiciHeaders({
          Accept: "image/*,*/*;q=0.8",
          "User-Agent": "Firecrawl-ImageProbe/1.0",
        });
        if (options.rangeProbe) {
          headers.set("Range", `bytes=0-${maxBytes - 1}`);
        }

        const response = options.fetchImpl
          ? await options.fetchImpl(currentUrl, {
              method: "GET",
              headers,
              redirect: "manual",
              signal: combinedSignal,
              dispatcher,
            })
          : await undiciFetch(currentUrl, {
              method: "GET",
              headers,
              redirect: "manual",
              signal: combinedSignal,
              dispatcher,
            });

        if (
          response.status >= 300 &&
          response.status < 400 &&
          response.headers.get("location")
        ) {
          const location = response.headers.get("location") ?? "";
          await response.body?.cancel().catch(() => undefined);
          if (hop >= MAX_IMAGE_REDIRECTS) {
            return null;
          }
          try {
            currentUrl = new URL(location, currentUrl).href;
          } catch {
            return null;
          }
          continue;
        }

        if (response.status !== 200 && response.status !== 206) {
          await response.body?.cancel().catch(() => undefined);
          return null;
        }

        const readResult = await readBoundedStream(
          response,
          maxBytes,
          Boolean(options.rangeProbe),
        );
        if (!readResult || readResult.buffer.length === 0) {
          return null;
        }

        const contentType = sniffExtendedImageContentType(readResult.buffer);
        if (!contentType) {
          return null;
        }

        const contentRange = response.headers.get("content-range");
        const totalFromRange = contentRange
          ? /\/(\d+)$/.exec(contentRange)?.[1]
          : undefined;
        const declaredLength = response.headers.get("content-length");
        const byteLength = totalFromRange
          ? Number.parseInt(totalFromRange, 10)
          : declaredLength && Number.isFinite(Number(declaredLength))
            ? Number.parseInt(declaredLength, 10)
            : readResult.buffer.length;

        return {
          bytes: readResult.buffer,
          contentType,
          finalUrl: currentUrl,
          byteLength:
            Number.isFinite(byteLength) && byteLength > 0
              ? byteLength
              : readResult.buffer.length,
          isPartial: response.status === 206 || readResult.truncated,
        };
      } finally {
        if (agentToClose) {
          await agentToClose.close().catch(() => undefined);
        }
      }
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Image dimension probing (PNG, JPEG, GIF, WebP, BMP, ICO, SVG, AVIF, TIFF)
// ---------------------------------------------------------------------------

function validDims(width: number, height: number): ImageDimensions | null {
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    return null;
  }
  const roundedW = Math.round(width);
  const roundedH = Math.round(height);
  if (
    roundedW <= 0 ||
    roundedH <= 0 ||
    roundedW > 65_536 ||
    roundedH > 65_536
  ) {
    return null;
  }
  return { width: roundedW, height: roundedH };
}

function parsePngDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (
    bytes.length < 24 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // IHDR chunk starts at byte 12 ("IHDR") -> width at 16, height at 20
  if (
    bytes[12] !== 0x49 ||
    bytes[13] !== 0x48 ||
    bytes[14] !== 0x44 ||
    bytes[15] !== 0x52
  ) {
    return null;
  }
  return validDims(view.getUint32(16, false), view.getUint32(20, false));
}

function parseGifDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (
    bytes.length < 10 ||
    bytes[0] !== 0x47 ||
    bytes[1] !== 0x49 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x38
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return validDims(view.getUint16(6, true), view.getUint16(8, true));
}

function parseJpegDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= bytes.length) {
      break;
    }
    const marker = bytes[offset++];
    // Standalone markers with no length field
    if (
      marker === 0x00 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd9)
    ) {
      if (marker === 0xd9) {
        break;
      }
      continue;
    }
    if (offset + 2 > bytes.length) {
      break;
    }
    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2) {
      break;
    }
    // SOF0..SOF15 except DHT (0xC4), JPG (0xC8), DAC (0xCC)
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isSof) {
      if (offset + 7 > bytes.length) {
        break;
      }
      const height = view.getUint16(offset + 3, false);
      const width = view.getUint16(offset + 5, false);
      return validDims(width, height);
    }
    offset += segmentLength;
  }
  return null;
}

function parseWebpDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (
    bytes.length < 25 ||
    bytes[0] !== 0x52 ||
    bytes[1] !== 0x49 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x46 ||
    bytes[8] !== 0x57 ||
    bytes[9] !== 0x45 ||
    bytes[10] !== 0x42 ||
    bytes[11] !== 0x50
  ) {
    return null;
  }
  const chunkTag = Buffer.from(bytes.subarray(12, 16)).toString("ascii");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (chunkTag === "VP8X" && bytes.length >= 30) {
    const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    return validDims(width, height);
  }
  if (chunkTag === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
    const bits = view.getUint32(21, true);
    const width = (bits & 0x3f_ff) + 1;
    const height = ((bits >>> 14) & 0x3f_ff) + 1;
    return validDims(width, height);
  }
  if (
    chunkTag === "VP8 " &&
    bytes.length >= 30 &&
    bytes[23] === 0x9d &&
    bytes[24] === 0x01 &&
    bytes[25] === 0x2a
  ) {
    const width = view.getUint16(26, true) & 0x3f_ff;
    const height = view.getUint16(28, true) & 0x3f_ff;
    return validDims(width, height);
  }
  return null;
}

function parseBmpDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 26 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dibHeaderSize = view.getUint32(14, true);
  if (dibHeaderSize === 12 && bytes.length >= 22) {
    return validDims(view.getUint16(18, true), view.getUint16(20, true));
  }
  return validDims(
    Math.abs(view.getInt32(18, true)),
    Math.abs(view.getInt32(22, true)),
  );
}

function parseIcoDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (
    bytes.length < 22 ||
    bytes[0] !== 0x00 ||
    bytes[1] !== 0x00 ||
    (bytes[2] !== 0x01 && bytes[2] !== 0x02) ||
    bytes[3] !== 0x00
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(4, true);
  let best: ImageDimensions | null = null;
  let bestArea = 0;
  for (let i = 0; i < count; i++) {
    const entryOffset = 6 + i * 16;
    if (entryOffset + 2 > bytes.length) {
      break;
    }
    const w = bytes[entryOffset] === 0 ? 256 : bytes[entryOffset];
    const h = bytes[entryOffset + 1] === 0 ? 256 : bytes[entryOffset + 1];
    if (w * h > bestArea) {
      bestArea = w * h;
      best = { width: w, height: h };
    }
  }
  return best;
}

function parseTiffDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 16) {
    return null;
  }
  const littleEndian = bytes[0] === 0x49 && bytes[1] === 0x49;
  const bigEndian = bytes[0] === 0x4d && bytes[1] === 0x4d;
  if (!littleEndian && !bigEndian) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(2, littleEndian) !== 42) {
    return null;
  }
  const ifdOffset = view.getUint32(4, littleEndian);
  if (ifdOffset + 2 > bytes.length) {
    return null;
  }
  const numEntries = view.getUint16(ifdOffset, littleEndian);
  let width: number | undefined;
  let height: number | undefined;

  for (let i = 0; i < numEntries; i++) {
    const entryOffset = ifdOffset + 2 + i * 12;
    if (entryOffset + 12 > bytes.length) {
      break;
    }
    const tag = view.getUint16(entryOffset, littleEndian);
    const type = view.getUint16(entryOffset + 2, littleEndian);
    const value =
      type === 3
        ? view.getUint16(entryOffset + 8, littleEndian)
        : type === 4
          ? view.getUint32(entryOffset + 8, littleEndian)
          : undefined;
    if (tag === 256 && value !== undefined) {
      width = value;
    } else if (tag === 257 && value !== undefined) {
      height = value;
    }
    if (width !== undefined && height !== undefined) {
      return validDims(width, height);
    }
  }
  return null;
}

function parseIsoBmffDimensions(bytes: Uint8Array): ImageDimensions | null {
  // Check ftyp box (AVIF/HEIF)
  if (
    bytes.length < 24 ||
    bytes[4] !== 0x66 ||
    bytes[5] !== 0x74 ||
    bytes[6] !== 0x79 ||
    bytes[7] !== 0x70
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let best: ImageDimensions | null = null;
  let bestArea = 0;

  const scanBoxes = (start: number, end: number): void => {
    let offset = start;
    while (offset + 8 <= end) {
      let size = view.getUint32(offset, false);
      const type = Buffer.from(bytes.subarray(offset + 4, offset + 8)).toString(
        "ascii",
      );
      let headerSize = 8;
      if (size === 1) {
        if (offset + 16 > end) {
          break;
        }
        size = Number(view.getBigUint64(offset + 8, false));
        headerSize = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < headerSize) {
        break;
      }
      const boxEnd = Math.min(end, offset + size);
      if (type === "ispe" && boxEnd >= offset + headerSize + 12) {
        const width = view.getUint32(offset + headerSize + 4, false);
        const height = view.getUint32(offset + headerSize + 8, false);
        const dims = validDims(width, height);
        if (dims && dims.width * dims.height > bestArea) {
          bestArea = dims.width * dims.height;
          best = dims;
        }
      } else if (type === "meta") {
        // FullBox: 4-byte version/flags before child boxes; allow truncated range probes
        if (offset + headerSize + 4 < boxEnd) {
          scanBoxes(offset + headerSize + 4, boxEnd);
        }
      } else if (type === "iprp" || type === "ipco") {
        scanBoxes(offset + headerSize, boxEnd);
      }
      if (offset + size > end) {
        break;
      }
      offset += size;
    }
  };

  scanBoxes(0, bytes.length);
  return best;
}

function parseSvgNumericAttr(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }
  const match = /^\s*(\d+(?:\.\d+)?)\s*(px)?\s*$/i.exec(value);
  if (!match) {
    return undefined;
  }
  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function parseSvgDimensions(bytes: Uint8Array): ImageDimensions | null {
  const head = Buffer.from(
    bytes.subarray(0, Math.min(bytes.length, 4096)),
  ).toString("utf8");
  const svgTagMatch = /<svg\b([^>]*)>/i.exec(head);
  if (!svgTagMatch) {
    return null;
  }
  const attrs = svgTagMatch[1];
  const widthAttr = /(?:^|\s)width\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
  const heightAttr = /(?:^|\s)height\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
  const width = parseSvgNumericAttr(widthAttr);
  const height = parseSvgNumericAttr(heightAttr);
  if (width !== undefined && height !== undefined) {
    return validDims(width, height);
  }
  const viewBox = /(?:^|\s)viewBox\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
  if (viewBox) {
    const parts = viewBox
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite)) {
      const vbW = parts[2];
      const vbH = parts[3];
      if (width !== undefined && vbW > 0 && vbH > 0) {
        return validDims(width, (width * vbH) / vbW);
      }
      if (height !== undefined && vbW > 0 && vbH > 0) {
        return validDims((height * vbW) / vbH, height);
      }
      return validDims(vbW, vbH);
    }
  }
  return null;
}

export function extractImageDimensions(
  bytes: Uint8Array,
  contentType?: string | null,
): ImageDimensions | null {
  if (bytes.length === 0) {
    return null;
  }
  if (contentType === "image/svg+xml") {
    return parseSvgDimensions(bytes);
  }
  return (
    parsePngDimensions(bytes) ??
    parseJpegDimensions(bytes) ??
    parseGifDimensions(bytes) ??
    parseWebpDimensions(bytes) ??
    parseBmpDimensions(bytes) ??
    parseIcoDimensions(bytes) ??
    parseIsoBmffDimensions(bytes) ??
    parseTiffDimensions(bytes) ??
    parseSvgDimensions(bytes)
  );
}

// ---------------------------------------------------------------------------
// Perceptual Hashing (64-bit dHash) & Lightweight Pixel Analysis
// ---------------------------------------------------------------------------

interface DHashResult {
  dHash: bigint;
  isLowVariance: boolean;
}

function finalizeDHashBins(
  bins: Float64Array,
  counts: Uint32Array,
): DHashResult {
  let sum = 0;
  let sumSq = 0;
  const totalBins = DHASH_WIDTH * DHASH_HEIGHT;
  for (let i = 0; i < totalBins; i++) {
    if (counts[i] > 0) {
      bins[i] /= counts[i];
    }
    sum += bins[i];
    sumSq += bins[i] * bins[i];
  }

  const mean = sum / totalBins;
  const variance = sumSq / totalBins - mean * mean;

  let hash = 0n;
  let bit = 0n;
  for (let y = 0; y < DHASH_HEIGHT; y++) {
    for (let x = 0; x < DHASH_WIDTH - 1; x++) {
      const left = bins[y * DHASH_WIDTH + x];
      const right = bins[y * DHASH_WIDTH + x + 1];
      if (left > right) {
        hash |= 1n << bit;
      }
      bit++;
    }
  }

  return { dHash: hash, isLowVariance: variance < 16 };
}

function computeDHashFromGrayGrid(
  gray: Float64Array,
  width: number,
  height: number,
): DHashResult {
  const bins = new Float64Array(DHASH_WIDTH * DHASH_HEIGHT);
  const counts = new Uint32Array(DHASH_WIDTH * DHASH_HEIGHT);

  for (let by = 0; by < DHASH_HEIGHT; by++) {
    const yStart = Math.floor((by * height) / DHASH_HEIGHT);
    const yEnd = Math.min(
      height,
      Math.max(Math.floor(((by + 1) * height) / DHASH_HEIGHT), yStart + 1),
    );
    for (let bx = 0; bx < DHASH_WIDTH; bx++) {
      const xStart = Math.floor((bx * width) / DHASH_WIDTH);
      const xEnd = Math.min(
        width,
        Math.max(Math.floor(((bx + 1) * width) / DHASH_WIDTH), xStart + 1),
      );
      const idx = by * DHASH_WIDTH + bx;
      for (let y = yStart; y < yEnd; y++) {
        const rowOffset = y * width;
        for (let x = xStart; x < xEnd; x++) {
          bins[idx] += gray[rowOffset + x];
          counts[idx]++;
        }
      }
    }
  }

  return finalizeDHashBins(bins, counts);
}

interface DecodedRasterSummary {
  dHash: bigint;
  isLowVariance: boolean;
  meanRgb?: [number, number, number];
  pixelStats?: ImagePixelStats;
}

// Streaming pixel accumulator: computes 9x8 dHash, mean RGB, and quantized color
// stats directly during row/pixel decoding using O(1) memory (never allocates
// full-resolution RGBA or Float64 luminance buffers).
class RasterDHashAccumulator {
  private readonly width: number;
  private readonly height: number;
  private readonly bins = new Float64Array(DHASH_WIDTH * DHASH_HEIGHT);
  private readonly counts = new Uint32Array(DHASH_WIDTH * DHASH_HEIGHT);
  private readonly sampleStepX: number;
  private readonly sampleStepY: number;
  private readonly quantizedColors = new Set<number>();
  private rSum = 0;
  private gSum = 0;
  private bSum = 0;
  private opaqueCount = 0;
  private transparentCount = 0;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.sampleStepX = Math.max(1, Math.floor(width / 64));
    this.sampleStepY = Math.max(1, Math.floor(height / 64));
  }

  addPixel(
    x: number,
    y: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): void {
    const alpha = a / 255;
    const cr = r * alpha + 255 * (1 - alpha);
    const cg = g * alpha + 255 * (1 - alpha);
    const cb = b * alpha + 255 * (1 - alpha);
    const lum = 0.299 * cr + 0.587 * cg + 0.114 * cb;

    if (this.width >= DHASH_WIDTH && this.height >= DHASH_HEIGHT) {
      const bx = Math.min(
        DHASH_WIDTH - 1,
        Math.floor((x * DHASH_WIDTH) / this.width),
      );
      const by = Math.min(
        DHASH_HEIGHT - 1,
        Math.floor((y * DHASH_HEIGHT) / this.height),
      );
      const idx = by * DHASH_WIDTH + bx;
      this.bins[idx] += lum;
      this.counts[idx]++;
    } else {
      // Populate every target bin whose source range covers (x, y) for small images (< 9x8)
      for (let by = 0; by < DHASH_HEIGHT; by++) {
        const yStart = Math.floor((by * this.height) / DHASH_HEIGHT);
        const yEnd = Math.min(
          this.height,
          Math.max(
            Math.floor(((by + 1) * this.height) / DHASH_HEIGHT),
            yStart + 1,
          ),
        );
        if (y < yStart || y >= yEnd) {
          continue;
        }
        for (let bx = 0; bx < DHASH_WIDTH; bx++) {
          const xStart = Math.floor((bx * this.width) / DHASH_WIDTH);
          const xEnd = Math.min(
            this.width,
            Math.max(
              Math.floor(((bx + 1) * this.width) / DHASH_WIDTH),
              xStart + 1,
            ),
          );
          if (x < xStart || x >= xEnd) {
            continue;
          }
          const idx = by * DHASH_WIDTH + bx;
          this.bins[idx] += lum;
          this.counts[idx]++;
        }
      }
    }

    if (a < 128) {
      this.transparentCount++;
    } else {
      this.rSum += r;
      this.gSum += g;
      this.bSum += b;
      this.opaqueCount++;
      if (y % this.sampleStepY === 0 && x % this.sampleStepX === 0) {
        const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
        this.quantizedColors.add(key);
      }
    }
  }

  finish(): DecodedRasterSummary {
    const { dHash, isLowVariance } = finalizeDHashBins(this.bins, this.counts);
    const meanRgb: [number, number, number] =
      this.opaqueCount > 0
        ? [
            Math.round(this.rSum / this.opaqueCount),
            Math.round(this.gSum / this.opaqueCount),
            Math.round(this.bSum / this.opaqueCount),
          ]
        : [255, 255, 255];
    const pixelCount = this.width * this.height;
    return {
      dHash,
      isLowVariance,
      meanRgb,
      pixelStats: {
        uniqueQuantizedColors: this.quantizedColors.size,
        transparentRatio:
          pixelCount > 0 ? this.transparentCount / pixelCount : 0,
      },
    };
  }
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) {
    return a;
  }
  return pb <= pc ? b : c;
}

function decodePngSummary(bytes: Uint8Array): DecodedRasterSummary | null {
  if (
    bytes.length < 33 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idatChunks: Array<Uint8Array> = [];

  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = Buffer.from(bytes.subarray(offset + 4, offset + 8)).toString(
      "ascii",
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) {
      break;
    }

    if (type === "IHDR" && length >= 13) {
      width = view.getUint32(dataStart, false);
      height = view.getUint32(dataStart + 4, false);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      interlace = bytes[dataStart + 12];
    } else if (type === "PLTE") {
      palette = bytes.subarray(dataStart, dataEnd);
    } else if (type === "tRNS") {
      trns = bytes.subarray(dataStart, dataEnd);
    } else if (type === "IDAT") {
      idatChunks.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }

    offset = dataEnd + 4;
  }

  if (
    width <= 0 ||
    height <= 0 ||
    width * height > MAX_DECODE_PIXELS ||
    interlace !== 0 ||
    (bitDepth !== 8 && bitDepth !== 16) ||
    idatChunks.length === 0
  ) {
    return null;
  }

  const channels =
    colorType === 0
      ? 1
      : colorType === 2
        ? 3
        : colorType === 3
          ? 1
          : colorType === 4
            ? 2
            : colorType === 6
              ? 4
              : 0;
  if (channels === 0 || (colorType === 3 && (!palette || bitDepth !== 8))) {
    return null;
  }

  const bytesPerSample = bitDepth / 8;
  const bpp = channels * bytesPerSample;
  const rowBytes = width * bpp;
  const expectedLength = height * (1 + rowBytes);
  if (expectedLength > MAX_PNG_INFLATE_BYTES) {
    return null;
  }

  let inflated: Buffer;
  try {
    inflated = inflateSync(Buffer.concat(idatChunks), {
      maxOutputLength: MAX_PNG_INFLATE_BYTES,
    });
  } catch {
    return null;
  }

  if (inflated.length < expectedLength) {
    return null;
  }

  const prevRow = new Uint8Array(rowBytes);
  const currRow = new Uint8Array(rowBytes);
  const acc = new RasterDHashAccumulator(width, height);

  for (let y = 0; y < height; y++) {
    const srcRowStart = y * (1 + rowBytes);
    const filter = inflated[srcRowStart];

    for (let i = 0; i < rowBytes; i++) {
      const raw = inflated[srcRowStart + 1 + i];
      const a = i >= bpp ? currRow[i - bpp] : 0;
      const b = prevRow[i];
      const c = i >= bpp ? prevRow[i - bpp] : 0;
      let recon: number;
      switch (filter) {
        case 0:
          recon = raw;
          break;
        case 1:
          recon = (raw + a) & 0xff;
          break;
        case 2:
          recon = (raw + b) & 0xff;
          break;
        case 3:
          recon = (raw + ((a + b) >> 1)) & 0xff;
          break;
        case 4:
          recon = (raw + paethPredictor(a, b, c)) & 0xff;
          break;
        default:
          return null;
      }
      currRow[i] = recon;
    }

    for (let x = 0; x < width; x++) {
      const inOff = x * bpp;
      if (colorType === 6) {
        acc.addPixel(
          x,
          y,
          currRow[inOff],
          currRow[inOff + bytesPerSample],
          currRow[inOff + 2 * bytesPerSample],
          currRow[inOff + 3 * bytesPerSample],
        );
      } else if (colorType === 2) {
        acc.addPixel(
          x,
          y,
          currRow[inOff],
          currRow[inOff + bytesPerSample],
          currRow[inOff + 2 * bytesPerSample],
          255,
        );
      } else if (colorType === 0) {
        const g = currRow[inOff];
        acc.addPixel(x, y, g, g, g, 255);
      } else if (colorType === 4) {
        const g = currRow[inOff];
        acc.addPixel(x, y, g, g, g, currRow[inOff + bytesPerSample]);
      } else if (colorType === 3 && palette) {
        const idx = currRow[inOff];
        const pOff = idx * 3;
        acc.addPixel(
          x,
          y,
          pOff + 2 < palette.length ? palette[pOff] : 0,
          pOff + 2 < palette.length ? palette[pOff + 1] : 0,
          pOff + 2 < palette.length ? palette[pOff + 2] : 0,
          trns && idx < trns.length ? trns[idx] : 255,
        );
      }
    }

    prevRow.set(currRow);
  }

  return acc.finish();
}

function decodeBmpSummary(bytes: Uint8Array): DecodedRasterSummary | null {
  if (bytes.length < 54 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pixelOffset = view.getUint32(10, true);
  const rawWidth = view.getInt32(18, true);
  const rawHeight = view.getInt32(22, true);
  const bitsPerPixel = view.getUint16(28, true);
  const compression = view.getUint32(30, true);
  const width = Math.abs(rawWidth);
  const height = Math.abs(rawHeight);
  const topDown = rawHeight < 0;

  if (
    width <= 0 ||
    height <= 0 ||
    width * height > MAX_DECODE_PIXELS ||
    compression !== 0 ||
    (bitsPerPixel !== 24 && bitsPerPixel !== 32)
  ) {
    return null;
  }

  const bytesPerPixel = bitsPerPixel / 8;
  const rowStride = Math.ceil((width * bytesPerPixel) / 4) * 4;
  if (pixelOffset + rowStride * height > bytes.length) {
    return null;
  }

  const acc = new RasterDHashAccumulator(width, height);
  for (let y = 0; y < height; y++) {
    const srcY = topDown ? y : height - 1 - y;
    const srcRow = pixelOffset + srcY * rowStride;
    for (let x = 0; x < width; x++) {
      const inOff = srcRow + x * bytesPerPixel;
      // For BI_RGB (compression === 0), the 4th byte of 32-bit BMPs is unused
      // padding (often 0), so treat it as opaque.
      acc.addPixel(x, y, bytes[inOff + 2], bytes[inOff + 1], bytes[inOff], 255);
    }
  }

  return acc.finish();
}

function decodeGifSummary(bytes: Uint8Array): DecodedRasterSummary | null {
  if (
    bytes.length < 14 ||
    bytes[0] !== 0x47 ||
    bytes[1] !== 0x49 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x38
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const screenWidth = view.getUint16(6, true);
  const screenHeight = view.getUint16(8, true);
  if (
    screenWidth <= 0 ||
    screenHeight <= 0 ||
    screenWidth * screenHeight > MAX_DECODE_PIXELS
  ) {
    return null;
  }

  const packed = bytes[10];
  const hasGct = (packed & 0x80) !== 0;
  const gctSize = hasGct ? 1 << ((packed & 0x07) + 1) : 0;
  let offset = 13;
  let gct: Uint8Array | null = null;
  if (hasGct) {
    if (offset + gctSize * 3 > bytes.length) {
      return null;
    }
    gct = bytes.subarray(offset, offset + gctSize * 3);
    offset += gctSize * 3;
  }

  let transparentIndex: number | null = null;

  while (offset < bytes.length) {
    const introducer = bytes[offset++];
    if (introducer === 0x3b) {
      return null; // Trailer before image
    }
    if (introducer === 0x21) {
      if (offset >= bytes.length) {
        return null;
      }
      const label = bytes[offset++];
      if (label === 0xf9 && offset + 5 <= bytes.length && bytes[offset] === 4) {
        const gcePacked = bytes[offset + 1];
        if ((gcePacked & 0x01) !== 0) {
          transparentIndex = bytes[offset + 4];
        }
      }
      while (offset < bytes.length) {
        const blockSize = bytes[offset++];
        if (blockSize === 0) {
          break;
        }
        offset += blockSize;
      }
      continue;
    }
    if (introducer === 0x2c) {
      if (offset + 9 > bytes.length) {
        return null;
      }
      const frameW = view.getUint16(offset + 4, true);
      const frameH = view.getUint16(offset + 6, true);
      const imgPacked = bytes[offset + 8];
      offset += 9;

      const interlaced = (imgPacked & 0x40) !== 0;
      if (
        interlaced ||
        frameW <= 0 ||
        frameH <= 0 ||
        frameW * frameH > MAX_DECODE_PIXELS
      ) {
        return null;
      }

      let colorTable = gct;
      if ((imgPacked & 0x80) !== 0) {
        const lctSize = 1 << ((imgPacked & 0x07) + 1);
        if (offset + lctSize * 3 > bytes.length) {
          return null;
        }
        colorTable = bytes.subarray(offset, offset + lctSize * 3);
        offset += lctSize * 3;
      }
      if (!colorTable || offset >= bytes.length) {
        return null;
      }

      const minCodeSize = bytes[offset++];
      if (minCodeSize < 2 || minCodeSize > 8) {
        return null;
      }

      const subBlocks: Array<Uint8Array> = [];
      let totalSubBytes = 0;
      while (offset < bytes.length) {
        const blockSize = bytes[offset++];
        if (blockSize === 0) {
          break;
        }
        if (offset + blockSize > bytes.length) {
          return null;
        }
        subBlocks.push(bytes.subarray(offset, offset + blockSize));
        totalSubBytes += blockSize;
        offset += blockSize;
      }
      const lzwData = Buffer.concat(subBlocks, totalSubBytes);
      const pixelCount = frameW * frameH;
      const acc = new RasterDHashAccumulator(frameW, frameH);

      const clearCode = 1 << minCodeSize;
      const eoiCode = clearCode + 1;
      const prefix = new Int32Array(4096);
      const suffix = new Uint8Array(4096);
      const stack = new Uint8Array(4096);

      let codeSize = minCodeSize + 1;
      let nextCode = eoiCode + 1;
      let bitPos = 0;
      const totalBits = lzwData.length * 8;

      const readCode = (): number => {
        if (bitPos + codeSize > totalBits) {
          return eoiCode;
        }
        let val = 0;
        for (let b = 0; b < codeSize; b++) {
          const byteIdx = (bitPos + b) >> 3;
          const bitIdx = (bitPos + b) & 7;
          if ((lzwData[byteIdx] >> bitIdx) & 1) {
            val |= 1 << b;
          }
        }
        bitPos += codeSize;
        return val;
      };

      let outPos = 0;
      let prevCode = -1;
      let firstChar = 0;

      while (outPos < pixelCount) {
        const code = readCode();
        if (code === eoiCode) {
          break;
        }
        if (code === clearCode) {
          codeSize = minCodeSize + 1;
          nextCode = eoiCode + 1;
          prevCode = -1;
          continue;
        }

        let inCode = code;
        let stackLen = 0;
        if (code >= nextCode) {
          if (prevCode === -1 || code > nextCode) {
            break;
          }
          stack[stackLen++] = firstChar;
          inCode = prevCode;
        }
        while (inCode >= clearCode && stackLen < 4096) {
          stack[stackLen++] = suffix[inCode];
          inCode = prefix[inCode];
        }
        firstChar = inCode & 0xff;
        stack[stackLen++] = firstChar;

        for (let s = stackLen - 1; s >= 0 && outPos < pixelCount; s--) {
          const cIdx = stack[s];
          const cOff = cIdx * 3;
          const px = outPos % frameW;
          const py = Math.floor(outPos / frameW);
          acc.addPixel(
            px,
            py,
            cOff + 2 < colorTable.length ? colorTable[cOff] : 0,
            cOff + 2 < colorTable.length ? colorTable[cOff + 1] : 0,
            cOff + 2 < colorTable.length ? colorTable[cOff + 2] : 0,
            transparentIndex !== null && cIdx === transparentIndex ? 0 : 255,
          );
          outPos++;
        }

        if (prevCode !== -1 && nextCode < 4096) {
          prefix[nextCode] = prevCode;
          suffix[nextCode] = firstChar;
          nextCode++;
          if (nextCode === 1 << codeSize && codeSize < 12) {
            codeSize++;
          }
        }
        prevCode = code;
      }

      if (outPos < pixelCount) {
        return null;
      }

      return acc.finish();
    }
    return null;
  }

  return null;
}

// JPEG DC-coefficient luminance + chroma summary decoder for SOF0/SOF1/SOF2.
// Every 8x8 DCT block's DC luminance coefficient is proportional to the block's
// exact average luminance, giving an accurate downsampled grid for 64-bit dHash
// without a full IDCT.
interface JpegHuffmanTable {
  codes: Map<number, number>; // (bitLength << 16) | code -> symbol
  maxBits: number;
}

function buildJpegHuffmanTable(
  counts: Uint8Array,
  symbols: Uint8Array,
): JpegHuffmanTable {
  const codes = new Map<number, number>();
  let code = 0;
  let symIdx = 0;
  let maxBits = 0;
  for (let bits = 1; bits <= 16; bits++) {
    const count = counts[bits - 1];
    for (let i = 0; i < count && symIdx < symbols.length; i++) {
      codes.set((bits << 16) | code, symbols[symIdx++]);
      code++;
      maxBits = bits;
    }
    code <<= 1;
  }
  return { codes, maxBits };
}

function extendJpegSign(value: number, bits: number): number {
  if (bits === 0) {
    return 0;
  }
  const half = 1 << (bits - 1);
  return value < half ? value - ((1 << bits) - 1) : value;
}

function decodeJpegDcSummary(bytes: Uint8Array): DecodedRasterSummary | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dcTables = new Map<number, JpegHuffmanTable>();
  const acTables = new Map<number, JpegHuffmanTable>();
  const quantDc = new Map<number, number>();

  let width = 0;
  let height = 0;
  let isProgressive = false;
  let restartInterval = 0;
  const components: Array<{
    id: number;
    h: number;
    v: number;
    qTable: number;
  }> = [];

  let offset = 2;
  while (offset + 2 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= bytes.length) {
      break;
    }
    const marker = bytes[offset++];
    if (marker === 0xd9) {
      break;
    }
    if (
      marker === 0x00 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd8)
    ) {
      continue;
    }
    if (offset + 2 > bytes.length) {
      break;
    }
    const segLen = view.getUint16(offset, false);
    if (segLen < 2 || offset + segLen > bytes.length) {
      break;
    }

    if (marker === 0xdb) {
      // DQT
      let p = offset + 2;
      const segEnd = offset + segLen;
      while (p < segEnd) {
        const pqTq = bytes[p++];
        const precision = pqTq >> 4;
        const tableId = pqTq & 0x0f;
        const entrySize = precision === 0 ? 1 : 2;
        if (p + 64 * entrySize > segEnd) {
          break;
        }
        quantDc.set(
          tableId,
          precision === 0 ? bytes[p] : view.getUint16(p, false),
        );
        p += 64 * entrySize;
      }
    } else if (marker === 0xc4) {
      // DHT
      let p = offset + 2;
      const segEnd = offset + segLen;
      while (p + 17 <= segEnd) {
        const tcTh = bytes[p++];
        const tableClass = tcTh >> 4; // 0 = DC, 1 = AC
        const tableId = tcTh & 0x0f;
        const counts = bytes.subarray(p, p + 16);
        p += 16;
        let totalSyms = 0;
        for (let i = 0; i < 16; i++) {
          totalSyms += counts[i];
        }
        if (p + totalSyms > segEnd) {
          break;
        }
        const symbols = bytes.subarray(p, p + totalSyms);
        p += totalSyms;
        const table = buildJpegHuffmanTable(counts, symbols);
        if (tableClass === 0) {
          dcTables.set(tableId, table);
        } else {
          acTables.set(tableId, table);
        }
      }
    } else if (marker === 0xdd && segLen >= 4) {
      restartInterval = view.getUint16(offset + 2, false);
    } else if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      isProgressive = marker === 0xc2;
      const precision = bytes[offset + 2];
      if (precision !== 8) {
        return null;
      }
      height = view.getUint16(offset + 3, false);
      width = view.getUint16(offset + 5, false);
      const numComps = bytes[offset + 7];
      if (
        width <= 0 ||
        height <= 0 ||
        width * height > MAX_DECODE_PIXELS ||
        numComps < 1 ||
        numComps > 4 ||
        offset + 8 + numComps * 3 > offset + segLen
      ) {
        return null;
      }
      components.length = 0;
      for (let i = 0; i < numComps; i++) {
        const cOff = offset + 8 + i * 3;
        const id = bytes[cOff];
        const hv = bytes[cOff + 1];
        const h = hv >> 4;
        const v = hv & 0x0f;
        const qTable = bytes[cOff + 2];
        if (h === 0 || v === 0) {
          return null;
        }
        components.push({ id, h, v, qTable });
      }
    } else if (marker === 0xda && components.length > 0) {
      // SOS (Start of Scan)
      const ns = bytes[offset + 2];
      if (offset + 3 + ns * 2 + 3 > offset + segLen) {
        return null;
      }
      const scanComps: Array<{
        compIdx: number;
        dcTableId: number;
        acTableId: number;
      }> = [];
      for (let i = 0; i < ns; i++) {
        const cs = bytes[offset + 3 + i * 2];
        const tdTa = bytes[offset + 4 + i * 2];
        const compIdx = components.findIndex(c => c.id === cs);
        if (compIdx === -1) {
          return null;
        }
        scanComps.push({
          compIdx,
          dcTableId: tdTa >> 4,
          acTableId: tdTa & 0x0f,
        });
      }
      const ss = bytes[offset + 3 + ns * 2];
      const se = bytes[offset + 4 + ns * 2];
      const ahAl = bytes[offset + 5 + ns * 2];
      const ah = ahAl >> 4;
      const al = ahAl & 0x0f;

      // Only decode initial DC scan (baseline full scan Ss=0,Se=63 or progressive DC first scan Ss=0,Se=0,Ah=0)
      if (ss !== 0 || ah !== 0 || (!isProgressive && se !== 63)) {
        offset += segLen;
        continue;
      }

      const hasY = scanComps.some(sc => sc.compIdx === 0);
      if (!hasY) {
        offset += segLen;
        continue;
      }

      const hMax = Math.max(...components.map(c => c.h));
      const vMax = Math.max(...components.map(c => c.v));
      const isSingleCompScan = scanComps.length === 1;

      const yComp = components[0];
      const mcuCols = isSingleCompScan
        ? Math.ceil(width / 8)
        : Math.ceil(width / (8 * hMax));
      const mcuRows = isSingleCompScan
        ? Math.ceil(height / 8)
        : Math.ceil(height / (8 * vMax));
      const gridW = isSingleCompScan ? mcuCols : mcuCols * yComp.h;
      const gridH = isSingleCompScan ? mcuRows : mcuRows * yComp.v;
      if (gridW <= 0 || gridH <= 0 || gridW * gridH > 1_048_576) {
        return null;
      }

      const grayGrid = new Float64Array(gridW * gridH);
      let scanPos = offset + segLen;
      let bitBuf = 0;
      let bitCount = 0;

      const ensureBits = (n: number): boolean => {
        while (bitCount < n) {
          if (scanPos >= bytes.length) {
            return false;
          }
          const b = bytes[scanPos++];
          if (b === 0xff) {
            if (scanPos >= bytes.length) {
              return false;
            }
            const next = bytes[scanPos++];
            if (next !== 0x00) {
              // Marker encountered inside entropy stream
              scanPos -= 2;
              return false;
            }
          }
          bitBuf = (bitBuf << 8) | b;
          bitCount += 8;
        }
        return true;
      };

      const readBits = (n: number): number | null => {
        if (n === 0) {
          return 0;
        }
        if (!ensureBits(n)) {
          return null;
        }
        bitCount -= n;
        return (bitBuf >>> bitCount) & ((1 << n) - 1);
      };

      const decodeHuff = (table: JpegHuffmanTable): number | null => {
        let code = 0;
        for (let len = 1; len <= table.maxBits; len++) {
          const bit = readBits(1);
          if (bit === null) {
            return null;
          }
          code = (code << 1) | bit;
          const sym = table.codes.get((len << 16) | code);
          if (sym !== undefined) {
            return sym;
          }
        }
        return null;
      };

      const dcPred = new Int32Array(components.length);
      const yQuant = quantDc.get(yComp.qTable) ?? 16;
      const cbQuant =
        components.length >= 3 ? (quantDc.get(components[1].qTable) ?? 16) : 16;
      const crQuant =
        components.length >= 3 ? (quantDc.get(components[2].qTable) ?? 16) : 16;

      let ySum = 0;
      let yCount = 0;
      let cbSum = 0;
      let cbCount = 0;
      let crSum = 0;
      let crCount = 0;
      let mcusSinceRestart = 0;

      for (let my = 0; my < mcuRows; my++) {
        for (let mx = 0; mx < mcuCols; mx++) {
          if (restartInterval > 0 && mcusSinceRestart === restartInterval) {
            // Skip to next RSTn marker and reset predictors
            bitBuf = 0;
            bitCount = 0;
            while (scanPos + 1 < bytes.length) {
              if (
                bytes[scanPos] === 0xff &&
                bytes[scanPos + 1] >= 0xd0 &&
                bytes[scanPos + 1] <= 0xd7
              ) {
                scanPos += 2;
                break;
              }
              scanPos++;
            }
            dcPred.fill(0);
            mcusSinceRestart = 0;
          }

          for (const sc of scanComps) {
            const comp = components[sc.compIdx];
            const dcTable = dcTables.get(sc.dcTableId);
            const acTable = se > 0 ? acTables.get(sc.acTableId) : undefined;
            if (!dcTable || (se > 0 && !acTable)) {
              return null;
            }
            const blocksH = isSingleCompScan ? 1 : comp.h;
            const blocksV = isSingleCompScan ? 1 : comp.v;

            for (let bv = 0; bv < blocksV; bv++) {
              for (let bh = 0; bh < blocksH; bh++) {
                const cat = decodeHuff(dcTable);
                if (cat === null || cat > 11) {
                  return null;
                }
                const bits = readBits(cat);
                if (bits === null) {
                  return null;
                }
                const diff = extendJpegSign(bits, cat);
                dcPred[sc.compIdx] += diff;
                const dcVal = dcPred[sc.compIdx] << al;

                if (sc.compIdx === 0) {
                  // DCT DC coefficient / 8 + 128 equals block average luminance
                  const lum = Math.max(
                    0,
                    Math.min(255, (dcVal * yQuant) / 8 + 128),
                  );
                  const gx = mx * blocksH + bh;
                  const gy = my * blocksV + bv;
                  grayGrid[gy * gridW + gx] = lum;
                  ySum += lum;
                  yCount++;
                } else if (sc.compIdx === 1) {
                  cbSum += Math.max(
                    0,
                    Math.min(255, (dcVal * cbQuant) / 8 + 128),
                  );
                  cbCount++;
                } else if (sc.compIdx === 2) {
                  crSum += Math.max(
                    0,
                    Math.min(255, (dcVal * crQuant) / 8 + 128),
                  );
                  crCount++;
                }

                // Skip AC coefficients for baseline/sequential scans
                if (se > 0 && acTable) {
                  let k = 1;
                  while (k <= se) {
                    const rs = decodeHuff(acTable);
                    if (rs === null) {
                      return null;
                    }
                    if (rs === 0x00) {
                      break; // EOB
                    }
                    const run = rs >> 4;
                    const size = rs & 0x0f;
                    if (size === 0) {
                      if (run === 15) {
                        k += 16; // ZRL
                        continue;
                      }
                      break;
                    }
                    if (readBits(size) === null) {
                      return null;
                    }
                    k += run + 1;
                  }
                }
              }
            }
          }
          mcusSinceRestart++;
        }
      }

      const { dHash, isLowVariance } = computeDHashFromGrayGrid(
        grayGrid,
        gridW,
        gridH,
      );

      let meanRgb: [number, number, number] | undefined;
      if (yCount > 0) {
        const yMean = ySum / yCount;
        if (cbCount > 0 && crCount > 0) {
          const cb = cbSum / cbCount - 128;
          const cr = crSum / crCount - 128;
          meanRgb = [
            Math.max(0, Math.min(255, Math.round(yMean + 1.402 * cr))),
            Math.max(
              0,
              Math.min(255, Math.round(yMean - 0.344136 * cb - 0.714136 * cr)),
            ),
            Math.max(0, Math.min(255, Math.round(yMean + 1.772 * cb))),
          ];
        } else if (components.length === 1) {
          const g = Math.round(yMean);
          meanRgb = [g, g, g];
        }
      }

      return { dHash, isLowVariance, meanRgb };
    }

    offset += segLen;
  }

  return null;
}

export function computeImageVisualFingerprint(
  bytes: Uint8Array,
  contentType?: string | null,
): ImageVisualFingerprint {
  let contentHash: string;
  if (contentType === "image/svg+xml") {
    const normalized = Buffer.from(bytes)
      .toString("utf8")
      .replaceAll(/<!--[\s\S]*?-->/g, "")
      .replaceAll(/\s+/g, " ")
      .trim();
    contentHash = crypto.createHash("sha256").update(normalized).digest("hex");
    return { contentHash };
  }

  contentHash = crypto.createHash("sha256").update(bytes).digest("hex");

  let decoded: DecodedRasterSummary | null = null;
  try {
    if (
      contentType === "image/png" ||
      (bytes[0] === 0x89 && bytes[1] === 0x50)
    ) {
      decoded = decodePngSummary(bytes);
    } else if (
      contentType === "image/jpeg" ||
      (bytes[0] === 0xff && bytes[1] === 0xd8)
    ) {
      decoded = decodeJpegDcSummary(bytes);
    } else if (
      contentType === "image/gif" ||
      (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46)
    ) {
      decoded = decodeGifSummary(bytes);
    } else if (
      contentType === "image/bmp" ||
      (bytes[0] === 0x42 && bytes[1] === 0x4d)
    ) {
      decoded = decodeBmpSummary(bytes);
    }
  } catch {
    decoded = null;
  }

  if (!decoded) {
    return { contentHash };
  }

  return {
    contentHash,
    dHash: decoded.dHash,
    isLowVariance: decoded.isLowVariance,
    meanRgb: decoded.meanRgb,
    pixelStats: decoded.pixelStats,
  };
}

export function hammingDistance64(a: bigint, b: bigint): number {
  let diff = a ^ b;
  let count = 0;
  while (diff !== 0n) {
    diff &= diff - 1n;
    count++;
  }
  return count;
}

function rgbDistance(
  a: [number, number, number],
  b: [number, number, number],
): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function aspectRatiosCompatible(
  a: { width?: number; height?: number },
  b: { width?: number; height?: number },
  maxRatioDelta = 1.18,
): boolean {
  if (!a.width || !a.height || !b.width || !b.height) {
    return true;
  }
  const ra = a.width / a.height;
  const rb = b.width / b.height;
  return Math.max(ra / rb, rb / ra) <= maxRatioDelta;
}

function canonicalizeResizeUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const entries: Array<[string, string]> = [];
    for (const [key, value] of parsed.searchParams.entries()) {
      if (!RESIZE_QUERY_PARAMS.has(key.toLowerCase())) {
        entries.push([key, value]);
      }
    }
    entries.sort(([a], [b]) => a.localeCompare(b));
    const keptQuery = new URLSearchParams(entries).toString();
    return `${parsed.origin}${parsed.pathname}${keptQuery ? `?${keptQuery}` : ""}`;
  } catch {
    return null;
  }
}

export interface VisualDedupeItem {
  url: string;
  alt?: string | null;
  width?: number;
  height?: number;
  byteLength?: number;
  fingerprint?: ImageVisualFingerprint;
}

function areVisuallyDuplicate(
  a: VisualDedupeItem,
  b: VisualDedupeItem,
): boolean {
  if (a.url === b.url) {
    return true;
  }

  const fa = a.fingerprint;
  const fb = b.fingerprint;

  if (fa && fb) {
    if (fa.contentHash === fb.contentHash) {
      return true;
    }

    if (fa.dHash !== undefined && fb.dHash !== undefined) {
      if (!aspectRatiosCompatible(a, b, 1.18)) {
        return false;
      }

      // Flat / solid-color images (e.g. product color swatches) have near-zero
      // spatial gradient and all produce similar dHashes; require close mean RGB.
      if (fa.isLowVariance || fb.isLowVariance) {
        if (!fa.isLowVariance || !fb.isLowVariance) {
          return false;
        }
        if (fa.meanRgb && fb.meanRgb) {
          return rgbDistance(fa.meanRgb, fb.meanRgb) <= 15;
        }
        return false;
      }

      if (hammingDistance64(fa.dHash, fb.dHash) <= DHASH_MAX_HAMMING) {
        // Avoid merging distinct colorways of the exact same product silhouette
        if (
          fa.meanRgb &&
          fb.meanRgb &&
          rgbDistance(fa.meanRgb, fb.meanRgb) > 65
        ) {
          return false;
        }
        return true;
      }
      return false;
    }
  }

  // Fallback for formats without decoded dHash (e.g. WebP/AVIF): match only when
  // the URL differs purely by standard resize/quality query params and aspect ratios match.
  const canA = canonicalizeResizeUrl(a.url);
  const canB = canonicalizeResizeUrl(b.url);
  if (
    canA &&
    canB &&
    canA === canB &&
    a.url !== b.url &&
    aspectRatiosCompatible(a, b, 1.15)
  ) {
    return true;
  }

  return false;
}

function resolutionScore(item: VisualDedupeItem): number {
  if (item.width && item.height) {
    return item.width * item.height;
  }
  return 0;
}

/**
 * Visually deduplicates an ordered list of images, keeping the highest-resolution
 * copy from each visual cluster while preserving original document order.
 */
export function dedupeVisualImages<T extends VisualDedupeItem>(
  items: ReadonlyArray<T>,
): Array<T> {
  if (items.length <= 1) {
    return [...items];
  }

  const clusters: Array<{ members: Array<{ item: T; index: number }> }> = [];
  type Cluster = (typeof clusters)[number];
  const byUrl = new Map<string, Cluster>();
  const byContentHash = new Map<string, Cluster>();
  const byCanonicalUrl = new Map<string, Array<Cluster>>();
  const dHashClusters: Array<Cluster> = [];

  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    const candidates = new Set<Cluster>();

    const exactUrlCluster = byUrl.get(item.url);
    if (exactUrlCluster) {
      candidates.add(exactUrlCluster);
    }
    const contentHash = item.fingerprint?.contentHash;
    if (contentHash) {
      const hashCluster = byContentHash.get(contentHash);
      if (hashCluster) {
        candidates.add(hashCluster);
      }
    }
    const canonical = canonicalizeResizeUrl(item.url);
    if (canonical) {
      const canonicalMatches = byCanonicalUrl.get(canonical);
      if (canonicalMatches) {
        for (const c of canonicalMatches) {
          candidates.add(c);
        }
      }
    }
    if (item.fingerprint?.dHash !== undefined) {
      for (const c of dHashClusters) {
        candidates.add(c);
      }
    }

    // Complete-linkage clustering prevents transitive chaining of near-threshold images.
    let matchedCluster: Cluster | null = null;
    for (const cluster of candidates) {
      if (cluster.members.every(m => areVisuallyDuplicate(m.item, item))) {
        matchedCluster = cluster;
        break;
      }
    }

    if (matchedCluster) {
      matchedCluster.members.push({ item, index });
      byUrl.set(item.url, matchedCluster);
      if (contentHash) {
        byContentHash.set(contentHash, matchedCluster);
      }
      if (canonical) {
        const list = byCanonicalUrl.get(canonical);
        if (list) {
          if (!list.includes(matchedCluster)) {
            list.push(matchedCluster);
          }
        } else {
          byCanonicalUrl.set(canonical, [matchedCluster]);
        }
      }
      if (
        item.fingerprint?.dHash !== undefined &&
        !dHashClusters.includes(matchedCluster)
      ) {
        dHashClusters.push(matchedCluster);
      }
    } else {
      const nextCluster: Cluster = { members: [{ item, index }] };
      clusters.push(nextCluster);
      byUrl.set(item.url, nextCluster);
      if (contentHash) {
        byContentHash.set(contentHash, nextCluster);
      }
      if (canonical) {
        const list = byCanonicalUrl.get(canonical);
        if (list) {
          list.push(nextCluster);
        } else {
          byCanonicalUrl.set(canonical, [nextCluster]);
        }
      }
      if (item.fingerprint?.dHash !== undefined) {
        dHashClusters.push(nextCluster);
      }
    }
  }

  const winners: Array<{ item: T; order: number }> = [];
  for (const cluster of clusters) {
    let best = cluster.members[0];
    for (let i = 1; i < cluster.members.length; i++) {
      const candidate = cluster.members[i];
      const bestArea = resolutionScore(best.item);
      const candArea = resolutionScore(candidate.item);
      if (
        candArea > bestArea ||
        (candArea === bestArea &&
          (candidate.item.byteLength ?? 0) > (best.item.byteLength ?? 0))
      ) {
        best = candidate;
      }
    }

    // Preserve first-seen cluster position so output order stays stable
    const clusterOrder = cluster.members[0].index;
    let winningItem = best.item;
    if (winningItem.alt === null || winningItem.alt === undefined) {
      const altDonor = cluster.members.find(
        m => typeof m.item.alt === "string" && m.item.alt.trim().length > 0,
      );
      if (altDonor) {
        winningItem = { ...winningItem, alt: altDonor.item.alt };
      }
    }
    winners.push({ item: winningItem, order: clusterOrder });
  }

  winners.sort((a, b) => a.order - b.order);
  return winners.map(w => w.item);
}

// ---------------------------------------------------------------------------
// Lightweight Image Classification
// ---------------------------------------------------------------------------

const WORDMARK_RE = /\b(wordmark|logotype|brand[-_ ]?text|text[-_ ]?logo)\b/i;
const LOGO_RE =
  /\b(logo|brand[-_ ]?mark|brandmark|site[-_ ]?logo|company[-_ ]?logo)\b/i;
const ICON_RE =
  /(?:^|[/_.-])(favicon|apple-touch-icon|icon|icons|ico|glyph|emoji|sprite|checkmark|chevron|arrow|social[-_]|badge[-_]icon)(?:$|[/_.-])/i;
const PATTERN_RE =
  /\b(pattern|tile|texture|noise|grid[-_ ]?bg|dots[-_ ]?bg|seamless|wallpaper|hatch|stripe[-_ ]?bg)\b/i;
const ILLUSTRATION_RE =
  /\b(illustration|illust|artwork|drawing|sketch|cartoon|mascot|doodle|clipart|character|vector[-_ ]?art)\b/i;
const GRAPHIC_RE =
  /\b(chart|graph|diagram|infographic|screenshot|mockup|wireframe|flowchart|qr[-_ ]?code|barcode|banner|badge|sticker|ribbon|map)\b/i;
const PHOTO_RE =
  /\b(photo|photograph|portrait|headshot|gallery|camera|lifestyle|editorial|product|unsplash|pexels|shutterstock|getty)\b/i;

function getUrlPathAndFilename(rawUrl: string): string {
  if (rawUrl.startsWith("data:")) {
    return "";
  }
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.hostname}${parsed.pathname}`.toLowerCase();
  } catch {
    return rawUrl.toLowerCase();
  }
}

export function classifyImage(
  candidate: ExtractedImageCandidate,
  details: {
    width?: number;
    height?: number;
    contentType?: string | null;
    pixelStats?: ImagePixelStats;
  },
  branding?: BrandingImageSignals,
): ImageClassification {
  const width = details.width ?? candidate.htmlWidth;
  const height = details.height ?? candidate.htmlHeight;
  const maxDim =
    width !== undefined && height !== undefined
      ? Math.max(width, height)
      : undefined;
  const minDim =
    width !== undefined && height !== undefined
      ? Math.min(width, height)
      : undefined;
  const aspect =
    width !== undefined && height !== undefined && height > 0
      ? width / height
      : undefined;

  const urlText = getUrlPathAndFilename(candidate.url);
  const metaText = [
    candidate.alt ?? "",
    candidate.contextHints.className ?? "",
    candidate.contextHints.id ?? "",
    candidate.contextHints.ariaLabel ?? "",
    candidate.contextHints.role ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  const combinedText = `${urlText} ${metaText}`;

  const contentType = details.contentType?.toLowerCase() ?? "";
  const isSvg =
    candidate.contextHints.isSvg === true || contentType === "image/svg+xml";
  const isIco =
    contentType === "image/x-icon" ||
    contentType === "image/vnd.microsoft.icon" ||
    urlText.endsWith(".ico");

  // 1. Branding signals (strongest when available)
  if (branding?.faviconUrl && candidate.url === branding.faviconUrl) {
    return "icon";
  }
  if (branding?.logoUrl && candidate.url === branding.logoUrl) {
    if (
      WORDMARK_RE.test(combinedText) ||
      (aspect !== undefined && aspect >= 2.5)
    ) {
      return "wordmark";
    }
    return "logo";
  }

  // 2. Link-icon tags & ICO files
  if (candidate.source === "link-icon" || isIco) {
    return "icon";
  }

  // 3. Explicit wordmark / logo cues
  if (WORDMARK_RE.test(combinedText)) {
    return "wordmark";
  }
  if (
    LOGO_RE.test(combinedText) ||
    (candidate.contextHints.inHeaderOrNav &&
      candidate.contextHints.inLinkToHome &&
      (maxDim === undefined || maxDim <= 500) &&
      (height === undefined || height <= 250))
  ) {
    if (
      aspect !== undefined &&
      aspect >= 2.5 &&
      (height === undefined || height <= 160)
    ) {
      return "wordmark";
    }
    return "logo";
  }

  // 4. Patterns & repeating backgrounds
  if (
    PATTERN_RE.test(combinedText) ||
    (candidate.source === "background" && maxDim !== undefined && maxDim <= 256)
  ) {
    return "pattern";
  }

  // 5. Icons (small dimensions or explicit icon cues)
  if (
    ICON_RE.test(combinedText) ||
    (maxDim !== undefined && maxDim <= 64) ||
    (maxDim !== undefined &&
      maxDim <= 96 &&
      aspect !== undefined &&
      aspect >= 0.75 &&
      aspect <= 1.33 &&
      (isSvg || contentType === "image/png" || contentType === "image/gif"))
  ) {
    return "icon";
  }

  // 6. Explicit illustration / graphic / photography cues
  if (ILLUSTRATION_RE.test(combinedText)) {
    return "illustration";
  }
  if (GRAPHIC_RE.test(combinedText)) {
    return "graphic";
  }
  if (PHOTO_RE.test(combinedText)) {
    return "photography";
  }

  // 7. Format & pixel statistics cues
  if (isSvg) {
    if (maxDim !== undefined && maxDim <= 96) {
      return "icon";
    }
    return "graphic";
  }

  if (contentType === "image/jpeg" && (minDim === undefined || minDim >= 100)) {
    return "photography";
  }

  if (details.pixelStats) {
    const { uniqueQuantizedColors, transparentRatio } = details.pixelStats;
    if (
      uniqueQuantizedColors >= 256 &&
      transparentRatio < 0.05 &&
      (minDim === undefined || minDim >= 120)
    ) {
      return "photography";
    }
    if (uniqueQuantizedColors <= 32) {
      if (maxDim !== undefined && maxDim <= 96) {
        return "icon";
      }
      return "graphic";
    }
    if (transparentRatio > 0.25) {
      return "graphic";
    }
    if (
      uniqueQuantizedColors >= 128 &&
      (minDim === undefined || minDim >= 120)
    ) {
      return "photography";
    }
    return "illustration";
  }

  // 8. Format / extension fallback
  if (
    contentType === "image/webp" ||
    contentType === "image/avif" ||
    /\.(jpe?g|webp|avif)$/.test(urlText)
  ) {
    if (minDim === undefined || minDim >= 100) {
      return "photography";
    }
  }

  if (candidate.source === "video-poster") {
    return "photography";
  }

  return "other";
}
