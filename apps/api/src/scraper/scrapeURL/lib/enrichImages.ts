import type { Logger } from "winston";
import type {
  DetailedImage,
  ImageClassification,
  ImagesFormatWithOptions,
} from "../../../controllers/v2/types";
import { extractImageCandidates } from "./extractImages";
import type { ExtractedImageCandidate } from "./extractImages";
import {
  classifyImage,
  computeImageVisualFingerprint,
  dedupeVisualImages,
  DEFAULT_DIMENSION_PROBE_BYTES,
  DEFAULT_IMAGE_FETCH_TIMEOUT_MS,
  DEFAULT_IMAGE_MAX_BYTES,
  extractImageDimensions,
  fetchImageBytes,
} from "./imageAnalysis";
import type {
  BrandingImageSignals,
  ImageFetchDeps,
  ImageVisualFingerprint,
  VisualDedupeItem,
} from "./imageAnalysis";

const IMAGE_ENRICH_CONCURRENCY = 6;
const MAX_ENRICHED_FETCH_IMAGES = 50;
const MAX_CLASSIFIER_BUFFER_BYTES = 4 * 1024 * 1024;

function isVisualClassifierFormat(contentType: string): boolean {
  const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return mime === "image/png" || mime === "image/jpeg" || mime === "image/jpg";
}

export const IMAGE_FILE_ZDR_WARNING =
  "Image file hosting (enrich: 'file') is disabled under zero data retention or restricted scrape modes.";

export const IMAGE_FILE_UNCONFIGURED_WARNING =
  "Image file hosting (enrich: 'file') is not configured on this instance.";

function sanitizeUrlForLog(rawUrl: string): string {
  if (rawUrl.toLowerCase().startsWith("data:")) {
    return "[data-uri]";
  }
  try {
    return new URL(rawUrl).origin;
  } catch {
    return "[redacted]";
  }
}

export interface FetchedImageFileBuffer {
  bytes: Buffer;
  contentType: string;
}

declare module "../../../service/hooks" {
  interface ScrapeState {
    /** Per-scrape in-memory image buffers handed off from deriveImagesFromHTML to a downstream file-hosting hook and cleared in executeTransformers' finally block. */
    enrichedImageFiles?: Map<string, FetchedImageFileBuffer>;
    /** Image URLs already attempted during enrichImages so a downstream file-hosting hook does not re-fetch failed URLs. */
    enrichedImageAttemptedUrls?: Set<string>;
    /** Set to true by a downstream scrape.document.final file-hosting hook when it handled enrich: ["file"] (including ZDR/lockdown suppression), suppressing IMAGE_FILE_UNCONFIGURED_WARNING. */
    imageFileHostHandled?: boolean;
    /** Set to true by a downstream file-hosting hook that stored enrich: ["file"] images in zero data retention storage; without it, fileUrl is stripped under ZDR. */
    imageFileHostZdrHandled?: boolean;
  }
}

export type ImageFileUploader = (input: {
  url: string;
  bytes: Buffer;
  contentType: string;
}) => Promise<string | undefined>;

export interface EnrichImagesOptions extends ImageFetchDeps {
  html: string;
  baseUrl: string;
  format: ImagesFormatWithOptions;
  zeroDataRetention: boolean;
  /** When false (e.g. Safe Mode lockdown), only HTML attributes and inline data: URIs are inspected; no live HTTP requests are issued. */
  allowNetworkFetch?: boolean;
  /** When false (no downstream file-host hook or uploader), skips full-byte downloads and buffering for enrich: ["file"]. */
  enableFileBuffering?: boolean;
  skipTlsVerification?: boolean;
  signal?: AbortSignal;
  logger?: Logger;
  branding?: BrandingImageSignals;
  maxFetchedImages?: number;
  fetchTimeoutMs?: number;
  maxImageBytes?: number;
  uploadFile?: ImageFileUploader;
  /** Under zeroDataRetention, buffer image bytes in memory for a downstream ZDR-aware file-host hook instead of dropping enrich: ["file"]. uploadFile is never used under ZDR. */
  zdrFileBuffering?: boolean;
}

export interface EnrichImagesResult {
  images: Array<string>;
  imageDetails?: Array<DetailedImage>;
  fetchedFiles?: Map<string, FetchedImageFileBuffer>;
  attemptedUrls?: Set<string>;
  warnings: Array<string>;
}

interface AnalyzedImage extends VisualDedupeItem {
  candidate: ExtractedImageCandidate;
  alt: string | null;
  width?: number;
  height?: number;
  contentType?: string;
  classification?: ImageClassification;
  fileUrl?: string;
  fetchedBuffer?: FetchedImageFileBuffer;
}

export function isPlainImagesFormat(format: ImagesFormatWithOptions): boolean {
  return (
    format.detailed !== true &&
    (!format.enrich || format.enrich.length === 0) &&
    format.dedupe !== "visual"
  );
}

async function runWithConcurrency<T>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) {
    return;
  }
  let cursor = 0;
  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        await worker(items[idx], idx);
      }
    }),
  );
}

export async function enrichImages(
  options: EnrichImagesOptions,
): Promise<EnrichImagesResult> {
  const {
    html,
    baseUrl,
    format,
    zeroDataRetention,
    allowNetworkFetch = true,
    enableFileBuffering = true,
    skipTlsVerification = false,
    signal,
    logger,
    branding,
    fetchImpl,
    lookupImpl,
    allowLocal,
    uploadFile,
    zdrFileBuffering = false,
  } = options;

  const warnings: Array<string> = [];
  const enrichSet = new Set(format.enrich ?? []);
  const wantsDimensions = enrichSet.has("dimensions");
  const wantsClassification = enrichSet.has("classification");
  const wantsFileRequested = enrichSet.has("file");
  const wantsVisualDedupe = format.dedupe === "visual";
  const wantsDetailed =
    format.detailed === true ||
    enrichSet.size > 0 ||
    (wantsVisualDedupe && format.detailed !== false);

  const bufferForZdrFileHost =
    wantsFileRequested &&
    zeroDataRetention &&
    zdrFileBuffering &&
    enableFileBuffering &&
    allowNetworkFetch;
  let wantsFile = wantsFileRequested;
  if (wantsFileRequested && zeroDataRetention && !bufferForZdrFileHost) {
    wantsFile = false;
    warnings.push(IMAGE_FILE_ZDR_WARNING);
  }

  const candidates = extractImageCandidates(html, baseUrl);
  const analyzed: Array<AnalyzedImage> = candidates.map(candidate => ({
    url: candidate.url,
    alt: candidate.alt,
    width: candidate.htmlWidth,
    height: candidate.htmlHeight,
    candidate,
  }));

  const canHostFiles =
    bufferForZdrFileHost ||
    (wantsFile &&
      !zeroDataRetention &&
      (Boolean(uploadFile) || enableFileBuffering));
  // Hand off strictly in-memory buffers to downstream scrape.document.final hooks
  // (cleared in executeTransformers' finally block): all formats when file hosting
  // is active (ZDR only with zdrFileBuffering), or PNG/JPEG <= 4 MB for ZDR-safe
  // downstream visual classification hooks when classification is requested.
  const bufferForFileHost =
    bufferForZdrFileHost || (canHostFiles && !uploadFile);
  const bufferForVisualClassifier =
    !bufferForFileHost &&
    wantsClassification &&
    enableFileBuffering &&
    allowNetworkFetch;
  const shouldBufferForDownstream =
    bufferForFileHost || bufferForVisualClassifier;
  const needsFullBytes =
    wantsVisualDedupe || canHostFiles || wantsClassification;
  const needsAnyFetch = needsFullBytes || wantsDimensions;
  const attemptedUrls = new Set<string>();

  if (needsAnyFetch && analyzed.length > 0) {
    const maxAllowed = options.maxFetchedImages ?? MAX_ENRICHED_FETCH_IMAGES;
    const fetchLimit = Math.min(analyzed.length, maxAllowed);
    if (analyzed.length > fetchLimit) {
      warnings.push(
        `Only the first ${fetchLimit} images were fetched for enrichment; remaining images use HTML metadata only.`,
      );
    }
    const toFetch = analyzed.slice(0, fetchLimit);
    const rangeProbeOnly = wantsDimensions && !needsFullBytes;
    const fullMaxBytes = options.maxImageBytes ?? DEFAULT_IMAGE_MAX_BYTES;
    const timeoutMs = options.fetchTimeoutMs ?? DEFAULT_IMAGE_FETCH_TIMEOUT_MS;

    await runWithConcurrency(toFetch, IMAGE_ENRICH_CONCURRENCY, async item => {
      if (signal?.aborted) {
        return;
      }
      const isDataUri = item.url.toLowerCase().startsWith("data:");
      if (!allowNetworkFetch && !isDataUri) {
        return;
      }
      attemptedUrls.add(item.url);
      try {
        const fetched = await fetchImageBytes(item.url, {
          timeoutMs,
          // Inline data: URIs are decoded in memory; do not apply the HTTP range-probe byte cap to them.
          maxBytes:
            rangeProbeOnly && !isDataUri
              ? DEFAULT_DIMENSION_PROBE_BYTES
              : fullMaxBytes,
          rangeProbe: rangeProbeOnly && !isDataUri,
          skipTlsVerification,
          signal,
          fetchImpl,
          lookupImpl,
          allowLocal,
        });
        if (!fetched) {
          return;
        }

        item.contentType = fetched.contentType;
        item.byteLength = fetched.byteLength;

        const probedDims = extractImageDimensions(
          fetched.bytes,
          fetched.contentType,
        );
        if (probedDims) {
          item.width = probedDims.width;
          item.height = probedDims.height;
        }

        if ((wantsVisualDedupe || wantsClassification) && !fetched.isPartial) {
          const fingerprint: ImageVisualFingerprint =
            computeImageVisualFingerprint(fetched.bytes, fetched.contentType);
          item.fingerprint = fingerprint;
        }

        const retainBufferForClassifier =
          bufferForVisualClassifier &&
          isVisualClassifierFormat(fetched.contentType) &&
          fetched.bytes.length <= MAX_CLASSIFIER_BUFFER_BYTES;
        if ((canHostFiles || retainBufferForClassifier) && !fetched.isPartial) {
          item.fetchedBuffer = {
            bytes: fetched.bytes,
            contentType: fetched.contentType,
          };
        }
      } catch (error: unknown) {
        logger?.debug("Image enrichment fetch failed", {
          origin: sanitizeUrlForLog(item.url),
          error,
        });
      }
    });
  }

  const kept = wantsVisualDedupe ? dedupeVisualImages(analyzed) : analyzed;

  if (wantsClassification) {
    for (const item of kept) {
      item.classification = classifyImage(
        { ...item.candidate, alt: item.alt },
        {
          width: item.width,
          height: item.height,
          contentType: item.contentType,
          pixelStats: item.fingerprint?.pixelStats,
        },
        branding,
      );
    }
  }

  let fetchedFiles: Map<string, FetchedImageFileBuffer> | undefined;
  if (canHostFiles && uploadFile && !zeroDataRetention) {
    await runWithConcurrency(kept, IMAGE_ENRICH_CONCURRENCY, async item => {
      if (!item.fetchedBuffer || signal?.aborted) {
        return;
      }
      try {
        const uploadedUrl = await uploadFile({
          url: item.url,
          bytes: item.fetchedBuffer.bytes,
          contentType: item.fetchedBuffer.contentType,
        });
        if (uploadedUrl) {
          item.fileUrl = uploadedUrl;
        }
      } catch (error: unknown) {
        logger?.debug("Image file upload failed", {
          origin: sanitizeUrlForLog(item.url),
          error,
        });
      }
    });
  } else if (shouldBufferForDownstream) {
    const filesMap = new Map<string, FetchedImageFileBuffer>();
    for (const item of kept) {
      if (item.fetchedBuffer) {
        filesMap.set(item.url, item.fetchedBuffer);
      }
    }
    if (filesMap.size > 0) {
      fetchedFiles = filesMap;
    }
  }

  const images = kept.map(item => item.url);
  if (!wantsDetailed) {
    return { images, warnings };
  }

  const imageDetails: Array<DetailedImage> = kept.map(item => {
    const entry: DetailedImage = {
      url: item.url,
      alt: item.alt,
    };
    if (wantsDimensions) {
      if (item.width !== undefined) {
        entry.width = item.width;
      }
      if (item.height !== undefined) {
        entry.height = item.height;
      }
    }
    if (wantsClassification && item.classification !== undefined) {
      entry.classification = item.classification;
    }
    if (wantsFile && !zeroDataRetention && item.fileUrl !== undefined) {
      entry.fileUrl = item.fileUrl;
    }
    return entry;
  });

  return {
    images,
    imageDetails,
    fetchedFiles,
    attemptedUrls:
      shouldBufferForDownstream && attemptedUrls.size > 0
        ? attemptedUrls
        : undefined,
    warnings,
  };
}
