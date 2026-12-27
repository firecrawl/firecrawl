import { z } from "zod";
import { parseMarkdown } from "../../../lib/html-to-markdown";
import type { Meta } from "..";
import type { Document } from "../../../controllers/v2/types";
import { htmlTransform } from "../lib/removeUnwantedElements";
import { extractLinks, extractLinksWithText } from "../lib/extractLinks";
import { isMarkdownContentType } from "../lib/extractLinksFromMarkdown";
import { extractImages } from "../lib/extractImages";
import {
  enrichImages,
  IMAGE_FILE_UNCONFIGURED_WARNING,
  IMAGE_FILE_ZDR_WARNING,
  isPlainImagesFormat,
} from "../lib/enrichImages";
import { extractMetadata } from "../lib/extractMetadata";
import {
  performLLMExtract,
  performSummary,
  performCleanContent,
} from "./llmExtract";
import { performQuery } from "./query";
import { removeBase64Images } from "./removeBase64Images";
import { performAttributes } from "./performAttributes";
import { performContacts } from "./performContacts";
import { performParse } from "./performParse";
import { performPromptInjectionGuard } from "./promptInjectionGuard";
import { hasFormatOfType } from "../../../lib/format-utils";
import { ScrapeJobTimeoutError } from "../../../lib/error";
import { AbortManagerThrownError } from "../lib/abortManager";
import type { AbortManager } from "../lib/abortManager";
import { scrapeHooks, toScrapeMeta } from "../hooks";
import { withStep } from "../../../lib/request-steps";
import {
  applyMarkdownFormatOptions,
  isDirectMarkdownContentType,
  isRawBase64Only,
  requiresMarkdownDirectOnly,
} from "../lib/markdownOptions";
import { MarkdownNotAvailableError } from "../error";

type Transformer = (
  meta: Meta,
  document: Document,
) => Document | Promise<Document>;

function isExchangeDocument(meta: Meta, document: Document): boolean {
  return (
    String(meta.winnerEngine) === "exchange" ||
    ("provider" in document.metadata &&
      document.metadata.provider !== undefined)
  );
}

const HTML_METADATA_MEDIA_TYPES = new Set([
  "text/html",
  "application/xhtml+xml",
]);

function isHtmlMetadataContentType(contentType?: string): boolean {
  if (!contentType) {
    return true;
  }
  const mediaType = contentType.split(";")[0]?.trim().toLowerCase();
  return mediaType !== undefined && HTML_METADATA_MEDIA_TYPES.has(mediaType);
}

async function deriveMetadataFromRawHTML(
  meta: Meta,
  document: Document,
): Promise<Document> {
  if (document.rawHtml === undefined) {
    throw new Error(
      "rawHtml is undefined -- this transformer is being called out of order",
    );
  }

  if (
    !isExchangeDocument(meta, document) &&
    !isHtmlMetadataContentType(document.metadata.contentType)
  ) {
    document.metadata = {
      scrapeId: meta.id,
      ...document.metadata,
    };
    return document;
  }

  const baseUrl =
    document.metadata.url ??
    document.metadata.sourceURL ??
    meta.rewrittenUrl ??
    meta.url;

  document.metadata = {
    ...(await extractMetadata(meta, document.rawHtml, baseUrl)),
    ...document.metadata,
  };
  return document;
}

async function deriveHTMLFromRawHTML(
  meta: Meta,
  document: Document,
): Promise<Document> {
  if (document.rawHtml === undefined) {
    throw new Error(
      "rawHtml is undefined -- this transformer is being called out of order",
    );
  }

  const targetUrl =
    document.metadata.url ??
    document.metadata.sourceURL ??
    meta.rewrittenUrl ??
    meta.url;

  const hooks = scrapeHooks();
  if (hooks?.has("scrape.html.clean")) {
    const cleaning = await hooks.transform(
      "scrape.html.clean",
      {
        url: targetUrl,
        rawHtml: document.rawHtml,
        includeTags: (meta.options.includeTags ?? [])
          .map(x => x.trim())
          .filter(x => x.length !== 0),
        excludeTags: (meta.options.excludeTags ?? [])
          .map(x => x.trim())
          .filter(x => x.length !== 0),
        onlyMainContent: meta.options.onlyMainContent,
      },
      toScrapeMeta(meta),
    );
    if (cleaning.html !== undefined) {
      document.html = cleaning.html;
      return document;
    }
    document.html = await htmlTransform(document.rawHtml, cleaning.url, {
      ...meta.options,
      includeTags: cleaning.includeTags,
      excludeTags: cleaning.excludeTags,
      onlyMainContent: cleaning.onlyMainContent,
    });
    return document;
  }

  document.html = await htmlTransform(
    document.rawHtml,
    targetUrl,
    meta.options,
  );
  return document;
}

function requireRawHtml(document: Document): string {
  if (document.rawHtml === undefined) {
    throw new Error(
      "rawHtml is undefined -- this transformer is being called out of order",
    );
  }
  return document.rawHtml;
}

async function deriveMarkdownFromHTML(
  meta: Meta,
  document: Document,
): Promise<Document> {
  if (document.html === undefined) {
    throw new Error(
      "html is undefined -- this transformer is being called out of order",
    );
  }

  const hasMarkdown = hasFormatOfType(meta.options.formats, "markdown");
  const hasJson = hasFormatOfType(meta.options.formats, "json");
  const hasSummary = hasFormatOfType(meta.options.formats, "summary");
  const hasQuestion = hasFormatOfType(meta.options.formats, "question");
  const hasQuery = hasFormatOfType(meta.options.formats, "query");
  if (
    !meta.needsMarkdown &&
    !hasMarkdown &&
    !hasJson &&
    !hasSummary &&
    !hasQuestion &&
    !hasQuery &&
    !meta.options.checkPromptInjection &&
    !meta.options.onlyCleanContent
  ) {
    return document;
  }

  // Media types are case-insensitive per RFC, so normalize before matching.
  const contentType = document.metadata.contentType?.toLowerCase();
  const isFromExchange = isExchangeDocument(meta, document);
  const isDirectMarkdown =
    !isFromExchange &&
    isDirectMarkdownContentType(document.metadata.contentType);

  if (requiresMarkdownDirectOnly(meta.options.formats) && !isDirectMarkdown) {
    throw new MarkdownNotAvailableError(document.metadata.contentType);
  }

  // Skip markdown derivation if the engine or a postprocessor already set it.
  if (document.markdown !== undefined) {
    if (isDirectMarkdown) {
      document.metadata.markdownSource = "markdown-direct";
    }
    meta.logger.debug(
      "Skipping markdown derivation - document already has markdown",
      { postprocessorsUsed: document.metadata.postprocessorsUsed },
    );
    return document;
  }

  if (isDirectMarkdown) {
    document.markdown = requireRawHtml(document);
    document.metadata.markdownSource = "markdown-direct";
    return document;
  }

  if (contentType?.includes("application/json")) {
    document.markdown = "```json\n" + requireRawHtml(document) + "\n```";
    return document;
  }

  // text/plain responses (e.g. llms.txt) are already plain text/markdown.
  // Running them through the HTML-to-markdown converter escapes markdown
  // punctuation like "_", which corrupts underscores inside link URLs. Pass
  // the raw body through untouched instead.
  if (contentType?.includes("text/plain")) {
    document.markdown = requireRawHtml(document);
    return document;
  }

  // Use scrape ID or crawl ID as request_id for tracing
  const requestId = meta.id || meta.internalOptions.crawlId;
  document.markdown = await parseMarkdown(document.html, {
    logger: meta.logger,
    requestId,
    zeroDataRetention: meta.internalOptions.zeroDataRetention,
  });

  if (
    meta.options.onlyMainContent === true &&
    (!document.markdown || document.markdown.trim().length === 0)
  ) {
    meta.logger.info(
      "Main content extraction resulted in empty markdown, falling back to full content extraction",
    );

    const fallbackMeta = {
      ...meta,
      options: {
        ...meta.options,
        onlyMainContent: false,
      },
    };

    document = await deriveHTMLFromRawHTML(fallbackMeta, document);
    document.markdown = await parseMarkdown(document.html, {
      logger: meta.logger,
      requestId,
      zeroDataRetention: meta.internalOptions.zeroDataRetention,
    });

    meta.logger.info("Fallback to full content extraction completed", {
      markdownLength: document.markdown?.length || 0,
    });
  }

  document.metadata.markdownSource = "html-conversion";
  return document;
}

// NUL is never meaningful text, and storage such as PostgreSQL text columns rejects it.
function stripNulCharacters(_meta: Meta, document: Document): Document {
  if (document.markdown?.includes("\u0000")) {
    document.markdown = document.markdown.replaceAll("\u0000", "");
  }
  if (document.html?.includes("\u0000")) {
    document.html = document.html.replaceAll("\u0000", "");
  }
  if (document.rawHtml?.includes("\u0000")) {
    document.rawHtml = document.rawHtml.replaceAll("\u0000", "");
  }
  return document;
}

async function deriveLinksFromHTML(
  meta: Meta,
  document: Document,
): Promise<Document> {
  const isMarkdown = isMarkdownContentType(document.metadata.contentType);
  let source: string;

  if (isMarkdown) {
    source = document.markdown ?? document.rawHtml ?? "";
  } else if (document.html === undefined) {
    throw new Error(
      "html is undefined -- this transformer is being called out of order",
    );
  } else {
    source = document.html;
  }

  const requiresLinks = !!hasFormatOfType(meta.options.formats, "links");

  if (!requiresLinks) {
    return document;
  }

  const includeLinkText = meta.options.formats.some(
    format => format.type === "links" && format.includeText === true,
  );
  const baseUrl =
    document.metadata.url ??
    document.metadata.sourceURL ??
    meta.rewrittenUrl ??
    meta.url;

  if (includeLinkText) {
    const linksWithText = extractLinksWithText(
      source,
      baseUrl,
      document.metadata.contentType,
    );
    document.links = linksWithText.map(link => link.url);
    document.linksWithText = linksWithText;
    return document;
  }

  // Engines that carry markdown natively (exchange) put synthetic metadata in
  // rawHtml, so the markdown field is the only place their links live.
  document.links = await extractLinks(
    source,
    baseUrl,
    document.metadata.contentType,
  );

  return document;
}

const optionLockdownSchema = z.object({ lockdown: z.literal(true) });

function isLockdownOrIndexOnly(meta: Meta): boolean {
  return (
    meta.ctx?.lockdown === true ||
    meta.internalOptions.agentIndexOnly === true ||
    optionLockdownSchema.safeParse(meta.options).success
  );
}

function appendDocumentWarning(document: Document, message: string): void {
  if (!document.warning) {
    document.warning = message;
  } else if (!document.warning.includes(message)) {
    document.warning = `${document.warning} ${message}`;
  }
}

async function deriveImagesFromHTML(
  meta: Meta,
  document: Document,
): Promise<Document> {
  const imagesFormat = hasFormatOfType(meta.options.formats, "images");
  if (!imagesFormat) {
    return document;
  }

  if (document.html === undefined) {
    throw new Error(
      "html is undefined -- this transformer is being called out of order",
    );
  }

  const targetUrl =
    document.metadata.url ??
    document.metadata.sourceURL ??
    meta.rewrittenUrl ??
    meta.url;

  if (isPlainImagesFormat(imagesFormat)) {
    document.images = await extractImages(document.html, targetUrl);
    return document;
  }

  const lockdown = isLockdownOrIndexOnly(meta);
  const zeroDataRetention =
    lockdown ||
    meta.internalOptions.zeroDataRetention === true ||
    meta.ctx?.zeroDataRetention === true;

  const hasFileHostHook = scrapeHooks()?.has("scrape.document.final") === true;

  const enriched = await enrichImages({
    html: document.html,
    baseUrl: targetUrl,
    format: imagesFormat,
    zeroDataRetention,
    allowNetworkFetch: !lockdown,
    enableFileBuffering: hasFileHostHook,
    skipTlsVerification: meta.options.skipTlsVerification,
    signal: meta.abort.asSignal(),
    logger: meta.logger,
  });

  document.images = enriched.images;
  if (enriched.imageDetails !== undefined) {
    document.imageDetails = enriched.imageDetails;
  }
  if (!lockdown) {
    if (enriched.fetchedFiles) {
      meta.state.enrichedImageFiles = enriched.fetchedFiles;
    }
    if (enriched.attemptedUrls) {
      meta.state.enrichedImageAttemptedUrls = enriched.attemptedUrls;
    }
  }
  for (const warning of enriched.warnings) {
    appendDocumentWarning(document, warning);
  }

  return document;
}

function coerceFieldsToFormats(meta: Meta, document: Document): Document {
  const hasMarkdown = hasFormatOfType(meta.options.formats, "markdown");
  const hasRawHtml = hasFormatOfType(meta.options.formats, "rawHtml");
  const hasRawBase64 = hasFormatOfType(meta.options.formats, "rawBase64");
  const hasHtml = hasFormatOfType(meta.options.formats, "html");
  const hasLinks = hasFormatOfType(meta.options.formats, "links");
  const hasLinksWithText = meta.options.formats.some(
    format => format.type === "links" && format.includeText === true,
  );
  const hasImages = hasFormatOfType(meta.options.formats, "images");
  const hasEmails = hasFormatOfType(meta.options.formats, "emails");
  const hasPhoneNumbers = hasFormatOfType(meta.options.formats, "phoneNumbers");
  const hasParse = hasFormatOfType(meta.options.formats, "parse");
  const hasJson = hasFormatOfType(meta.options.formats, "json");
  const hasScreenshot = hasFormatOfType(meta.options.formats, "screenshot");
  const hasSummary = hasFormatOfType(meta.options.formats, "summary");
  const hasQuestionFormat = hasFormatOfType(meta.options.formats, "question");
  const hasLegacyQueryFormat = hasFormatOfType(meta.options.formats, "query");
  const hasAnswerFormat = hasQuestionFormat || hasLegacyQueryFormat;
  const hasNetwork = hasFormatOfType(meta.options.formats, "network");

  if (!hasMarkdown && document.markdown !== undefined) {
    delete document.markdown;
    delete document.metadata.markdownSource;
  } else if (!hasMarkdown && document.metadata.markdownSource !== undefined) {
    delete document.metadata.markdownSource;
  } else if (hasMarkdown && document.markdown === undefined) {
    meta.logger.warn(
      "Request had format: markdown, but there was no markdown field in the result.",
    );
  }

  if (!hasRawHtml && document.rawHtml !== undefined) {
    delete document.rawHtml;
  } else if (hasRawHtml && document.rawHtml === undefined) {
    meta.logger.warn(
      "Request had format: rawHtml, but there was no rawHtml field in the result.",
    );
  }

  if (!hasRawBase64 && document.rawBase64 !== undefined) {
    delete document.rawBase64;
  } else if (hasRawBase64 && document.rawBase64 === undefined) {
    meta.logger.warn(
      "Request had format: rawBase64, but there was no rawBase64 field in the result.",
    );
  }

  if (!hasHtml && document.html !== undefined) {
    delete document.html;
  } else if (hasHtml && document.html === undefined) {
    meta.logger.warn(
      "Request had format: html, but there was no html field in the result.",
    );
  }

  if (!hasScreenshot && document.screenshot !== undefined) {
    meta.logger.warn(
      "Removed screenshot from Document because it wasn't in formats -- this is very wasteful and indicates a bug.",
    );
    delete document.screenshot;
  } else if (hasScreenshot && document.screenshot === undefined) {
    meta.logger.warn(
      "Request had format: screenshot / screenshot@fullPage, but there was no screenshot field in the result.",
    );
  }

  if (!hasLinks && document.links !== undefined) {
    meta.logger.warn(
      "Removed links from Document because it wasn't in formats -- this is wasteful and indicates a bug.",
    );
    delete document.links;
  } else if (hasLinks && document.links === undefined) {
    meta.logger.warn(
      "Request had format: links, but there was no links field in the result.",
    );
  }

  if (!hasLinksWithText && document.linksWithText !== undefined) {
    meta.logger.warn(
      "Removed linksWithText from Document because links.includeText wasn't requested -- this is wasteful and indicates a bug.",
    );
    delete document.linksWithText;
  } else if (hasLinksWithText && document.linksWithText === undefined) {
    meta.logger.warn(
      "Request had format: links with includeText, but there was no linksWithText field in the result.",
    );
  }

  if (!hasImages && document.images !== undefined) {
    meta.logger.warn(
      "Removed images from Document because it wasn't in formats -- this is wasteful and indicates a bug.",
      { hasImages, hasImagesField: document.images !== undefined },
    );
    delete document.images;
  } else if (hasImages && document.images === undefined) {
    meta.logger.warn(
      "Request had format: images, but there was no images field in the result.",
      { hasImages, hasImagesField: document.images !== undefined },
    );
  }

  const wantsImageDetails =
    hasImages !== undefined &&
    !isPlainImagesFormat(hasImages) &&
    !(
      hasImages.detailed === false &&
      (!hasImages.enrich || hasImages.enrich.length === 0)
    );

  if (!wantsImageDetails && document.imageDetails !== undefined) {
    delete document.imageDetails;
  } else if (hasImages && document.imageDetails !== undefined) {
    const zeroDataRetention =
      isLockdownOrIndexOnly(meta) ||
      meta.internalOptions.zeroDataRetention === true ||
      meta.ctx?.zeroDataRetention === true;
    const wantsFile = hasImages.enrich?.includes("file") === true;
    if (zeroDataRetention) {
      for (const detail of document.imageDetails) {
        if (detail.fileUrl !== undefined) {
          delete detail.fileUrl;
        }
      }
      if (wantsFile) {
        appendDocumentWarning(document, IMAGE_FILE_ZDR_WARNING);
      }
    } else if (
      wantsFile &&
      document.imageDetails.length > 0 &&
      !meta.state.imageFileHostHandled &&
      !document.imageDetails.some(detail => detail.fileUrl !== undefined)
    ) {
      appendDocumentWarning(document, IMAGE_FILE_UNCONFIGURED_WARNING);
    }
  }

  if (meta.state.enrichedImageFiles !== undefined) {
    delete meta.state.enrichedImageFiles;
  }
  if (meta.state.enrichedImageAttemptedUrls !== undefined) {
    delete meta.state.enrichedImageAttemptedUrls;
  }

  if (!hasEmails && document.emails !== undefined) {
    meta.logger.warn(
      "Removed emails from Document because it wasn't in formats -- this is wasteful and indicates a bug.",
    );
    delete document.emails;
  } else if (hasEmails && document.emails === undefined) {
    meta.logger.warn(
      "Request had format: emails, but there was no emails field in the result.",
    );
  }

  if (!hasPhoneNumbers && document.phoneNumbers !== undefined) {
    meta.logger.warn(
      "Removed phoneNumbers from Document because it wasn't in formats -- this is wasteful and indicates a bug.",
    );
    delete document.phoneNumbers;
  } else if (hasPhoneNumbers && document.phoneNumbers === undefined) {
    meta.logger.warn(
      "Request had format: phoneNumbers, but there was no phoneNumbers field in the result.",
    );
  }

  if (!hasParse && document.parsed !== undefined) {
    meta.logger.warn(
      "Removed parsed from Document because it wasn't in formats -- this is wasteful and indicates a bug.",
    );
    delete document.parsed;
  } else if (hasParse && document.parsed === undefined) {
    meta.logger.warn(
      "Request had format: parse, but there was no parsed field in the result.",
    );
  }

  // Handle v1 backward compatibility - don't delete fields based on v1OriginalFormat
  const shouldKeepExtract = meta.internalOptions.v1OriginalFormat === "extract";
  const shouldKeepJson = meta.internalOptions.v1OriginalFormat === "json";

  // Debug logging for v1 format investigation
  if (meta.internalOptions.v1OriginalFormat) {
    meta.logger.debug("coerceFieldsToFormats v1 format debug", {
      v1OriginalFormat: meta.internalOptions.v1OriginalFormat,
      hasJson: !!hasJson,
      shouldKeepExtract,
      shouldKeepJson,
      hasExtractField: document.extract !== undefined,
      hasJsonField: document.json !== undefined,
    });
  }

  const keepJson = !!hasJson || meta.keepDocumentFields?.has("json") === true;
  if (
    !keepJson &&
    (document.extract !== undefined || document.json !== undefined)
  ) {
    // For v1 API, keep the field specified by v1OriginalFormat
    if (!shouldKeepExtract && document.extract !== undefined) {
      meta.logger.warn(
        "Removed extract from Document because it wasn't in formats -- this is extremely wasteful and indicates a bug.",
      );
      delete document.extract;
    }
    if (!shouldKeepJson && document.json !== undefined) {
      meta.logger.warn(
        "Removed json from Document because it wasn't in formats -- this is extremely wasteful and indicates a bug.",
      );
      delete document.json;
    }
  } else if (
    hasJson &&
    document.extract === undefined &&
    document.json === undefined
  ) {
    meta.logger.warn(
      "Request had format json, but there was no json field in the result.",
    );
  }

  if (!hasSummary && document.summary !== undefined) {
    meta.logger.warn(
      "Removed summary from Document because it wasn't in formats -- this is wasteful and indicates a bug.",
    );
    delete document.summary;
  } else if (hasSummary && document.summary === undefined) {
    meta.logger.warn(
      "Request had format summary, but there was no summary field in the result.",
    );
  }

  if (!hasAnswerFormat && document.answer !== undefined) {
    meta.logger.warn(
      "Removed answer from Document because question/query wasn't in formats -- this is wasteful and indicates a bug.",
    );
    delete document.answer;
  } else if (hasAnswerFormat && document.answer === undefined) {
    meta.logger.warn(
      "Request had format question/query, but there was no answer field in the result.",
    );
  }

  if (!hasNetwork && document.network !== undefined) {
    meta.logger.warn(
      "Removed network from Document because it wasn't in formats -- this is wasteful and indicates a bug.",
    );
    delete document.network;
  } else if (hasNetwork && document.network === undefined) {
    meta.logger.warn(
      "Request had format: network, but there was no network field in the result.",
    );
  }

  if (meta.options.actions === undefined || meta.options.actions.length === 0) {
    delete document.actions;
  } else if (document.actions) {
    // Check if all action arrays are empty
    const hasScreenshots =
      document.actions.screenshots && document.actions.screenshots.length > 0;
    const hasScrapes =
      document.actions.scrapes && document.actions.scrapes.length > 0;
    const hasJsReturns =
      document.actions.javascriptReturns &&
      document.actions.javascriptReturns.length > 0;
    const hasPdfs = document.actions.pdfs && document.actions.pdfs.length > 0;
    const hasOutcomes =
      document.actions.outcomes && document.actions.outcomes.length > 0;

    if (
      !hasScreenshots &&
      !hasScrapes &&
      !hasJsReturns &&
      !hasPdfs &&
      !hasOutcomes
    ) {
      delete document.actions;
    }
  }

  return document;
}

function applyMarkdownOptions(meta: Meta, document: Document): Document {
  if (document.markdown === undefined) {
    return document;
  }
  const markdownFormat = hasFormatOfType(meta.options.formats, "markdown");
  if (
    !markdownFormat ||
    (markdownFormat.includeLinks !== false &&
      markdownFormat.includeImages !== false)
  ) {
    return document;
  }

  document.markdown = applyMarkdownFormatOptions(document.markdown, {
    includeLinks: markdownFormat.includeLinks,
    includeImages: markdownFormat.includeImages,
  });
  return document;
}

type DocumentHookName =
  | "scrape.document.markdown"
  | "scrape.document.derived"
  | "scrape.document.extracted"
  | "scrape.document.final";

type TransformerStep =
  | { kind: "fn"; name: string; fn: Transformer; secondary?: boolean }
  | { kind: "hook"; hook: DocumentHookName; secondary?: boolean };

function isRecognizedAbortError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted && error === signal.reason) {
    return true;
  }
  if (error instanceof Error) {
    if (error.name === "AbortError" || error.name === "TimeoutError") {
      return true;
    }
    if (error.cause !== undefined && error.cause !== error) {
      return isRecognizedAbortError(error.cause, signal);
    }
  }
  return false;
}

function isScrapeTimeoutError(error: unknown, abort: AbortManager): boolean {
  if (abort.abortedTier() === "external") {
    return false;
  }
  if (error instanceof AbortManagerThrownError) {
    return error.tier === "scrape";
  }
  if (error instanceof ScrapeJobTimeoutError) {
    return true;
  }
  return (
    abort.abortedTier() === "scrape" &&
    isRecognizedAbortError(error, abort.asSignal())
  );
}

const extensionDocumentFieldsSchema = z.object({
  branding: z.unknown().optional(),
  product: z.unknown().optional(),
  menu: z.unknown().optional(),
  highlights: z.unknown().optional(),
  changeTracking: z.unknown().optional(),
  audio: z.unknown().optional(),
  video: z.unknown().optional(),
  videos: z.unknown().optional(),
});

type ExtensionDocumentField = keyof z.infer<
  typeof extensionDocumentFieldsSchema
>;

function hasExtensionDocumentField(
  document: Document,
  field: ExtensionDocumentField,
): boolean {
  const parsed = extensionDocumentFieldsSchema.safeParse(document);
  return parsed.success && parsed.data[field] !== undefined;
}

function hasSurvivingRequestedContent(meta: Meta, document: Document): boolean {
  const hasType = (type: string) =>
    meta.options.formats.some(format => format.type === type);

  return (
    (hasType("markdown") && document.markdown !== undefined) ||
    (hasType("html") && document.html !== undefined) ||
    (hasType("rawHtml") && document.rawHtml !== undefined) ||
    (hasType("links") && document.links !== undefined) ||
    (hasType("images") && document.images !== undefined) ||
    (hasType("screenshot") && document.screenshot !== undefined) ||
    (hasType("json") &&
      (document.json !== undefined || document.extract !== undefined)) ||
    (hasType("summary") && document.summary !== undefined) ||
    ((hasType("question") || hasType("query")) &&
      document.answer !== undefined) ||
    (hasType("attributes") && document.attributes !== undefined) ||
    (hasType("highlights") &&
      hasExtensionDocumentField(document, "highlights")) ||
    (hasType("branding") && hasExtensionDocumentField(document, "branding"))
  );
}

function cloneDocumentForRace(document: Document): Document {
  const metadata: Document["metadata"] = { ...document.metadata };
  if (document.metadata.timedOutFormats) {
    metadata.timedOutFormats = [...document.metadata.timedOutFormats];
  }
  return {
    ...document,
    metadata,
  };
}

function requestedFormatsForSecondaryStep(
  step: TransformerStep,
  meta: Meta,
  document: Document,
): Array<string> {
  const hasType = (type: string) =>
    meta.options.formats.some(format => format.type === type);

  if (step.kind === "fn") {
    if (step.name === "performLLMExtract") {
      return hasType("json") &&
        document.json === undefined &&
        document.extract === undefined
        ? ["json"]
        : [];
    }
    if (step.name === "performSummary") {
      return hasType("summary") && document.summary === undefined
        ? ["summary"]
        : [];
    }
    if (step.name === "performQuery") {
      const missing: Array<string> = [];
      if (hasType("question") && document.answer === undefined) {
        missing.push("question");
      }
      if (hasType("query") && document.answer === undefined) {
        missing.push("query");
      }
      return missing;
    }
    if (step.name === "performAttributes") {
      return hasType("attributes") && document.attributes === undefined
        ? ["attributes"]
        : [];
    }
    return [];
  }

  if (step.hook === "scrape.document.extracted") {
    const missing: Array<string> = [];
    if (
      hasType("highlights") &&
      !hasExtensionDocumentField(document, "highlights")
    ) {
      missing.push("highlights");
    }
    if (hasType("deterministicJson") && document.json === undefined) {
      missing.push("deterministicJson");
    }
    return missing;
  }
  return [];
}

async function runWithAbortRace<T>(
  fn: () => Promise<T> | T,
  abort: AbortManager,
): Promise<T> {
  abort.throwIfAborted();
  const signal = abort.asSignal();
  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      reject(
        signal.reason ??
          new AbortManagerThrownError(
            abort.abortedTier() ?? "scrape",
            new ScrapeJobTimeoutError("Scrape timed out"),
          ),
      );
    };
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });

  let stepPromise: Promise<T>;
  try {
    stepPromise = Promise.resolve(fn());
  } catch (error) {
    if (onAbort) {
      signal.removeEventListener("abort", onAbort);
    }
    throw error;
  }
  // Suppress unhandled rejection if abortPromise wins the race before fn settles.
  stepPromise.catch(() => {});

  try {
    return await Promise.race([stepPromise, abortPromise]);
  } finally {
    if (onAbort) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

// TODO: allow some of these to run in parallel
const transformerStack: Array<TransformerStep> = [
  { kind: "fn", name: "deriveHTMLFromRawHTML", fn: deriveHTMLFromRawHTML },
  { kind: "fn", name: "deriveMarkdownFromHTML", fn: deriveMarkdownFromHTML },
  { kind: "fn", name: "stripNulCharacters", fn: stripNulCharacters },
  { kind: "fn", name: "performCleanContent", fn: performCleanContent },
  { kind: "hook", hook: "scrape.document.markdown" },
  {
    kind: "fn",
    name: "performPromptInjectionGuard",
    fn: performPromptInjectionGuard,
  },
  { kind: "fn", name: "deriveLinksFromHTML", fn: deriveLinksFromHTML },
  { kind: "fn", name: "deriveImagesFromHTML", fn: deriveImagesFromHTML },
  {
    kind: "fn",
    name: "deriveMetadataFromRawHTML",
    fn: deriveMetadataFromRawHTML,
  },
  { kind: "hook", hook: "scrape.document.derived" },
  {
    kind: "fn",
    name: "performLLMExtract",
    fn: performLLMExtract,
    secondary: true,
  },
  { kind: "fn", name: "performSummary", fn: performSummary, secondary: true },
  { kind: "fn", name: "performQuery", fn: performQuery, secondary: true },
  {
    kind: "fn",
    name: "performAttributes",
    fn: performAttributes,
    secondary: true,
  },
  { kind: "fn", name: "performParse", fn: performParse },
  { kind: "fn", name: "performContacts", fn: performContacts },
  { kind: "hook", hook: "scrape.document.extracted", secondary: true },
  { kind: "fn", name: "applyMarkdownOptions", fn: applyMarkdownOptions },
  { kind: "fn", name: "removeBase64Images", fn: removeBase64Images },
  // Never mark scrape.document.final as secondary/skippable: privacy and safety
  // hooks (such as PII redaction and final URL validation) must always run.
  { kind: "hook", hook: "scrape.document.final" },
  { kind: "fn", name: "coerceFieldsToFormats", fn: coerceFieldsToFormats },
];

export async function executeTransformers(
  meta: Meta,
  document: Document,
): Promise<Document> {
  if (meta.internalOptions.teamId === "sitemap") {
    document.metadata.scrapeId = meta.id;
    const hooks = scrapeHooks();
    if (hooks?.has("scrape.document.derived")) {
      const childLogger = meta.logger.child({
        method: "executeTransformers/scrape.document.derived",
      });
      const input = document;
      document = await withStep("transform.scrape.document.derived", () =>
        hooks.transform(
          "scrape.document.derived",
          input,
          toScrapeMeta(meta, childLogger),
        ),
      );
    }
    return coerceFieldsToFormats(meta, document);
  }

  if (isRawBase64Only(meta.options.formats)) {
    const hooks = scrapeHooks();
    if (hooks?.has("scrape.document.final")) {
      const childLogger = meta.logger.child({
        method: "executeTransformers/scrape.document.final",
      });
      const input = document;
      document = await withStep("transform.scrape.document.final", () =>
        hooks.transform(
          "scrape.document.final",
          input,
          toScrapeMeta(meta, childLogger),
        ),
      );
    }
    return coerceFieldsToFormats(meta, document);
  }

  const executions: Array<[string, number]> = [];
  const returnPartial = meta.options.timeoutBehavior === "return-partial";
  const newlyTimedOutFormats = new Set<string>();

  try {
    for (const step of transformerStack) {
      const isSecondary = step.secondary === true;
      const canReturnPartial =
        returnPartial &&
        isSecondary &&
        hasSurvivingRequestedContent(meta, document);

      if (step.kind === "hook") {
        const hooks = scrapeHooks();
        if (!hooks?.has(step.hook)) {
          continue;
        }
        if (canReturnPartial && meta.abort.abortedTier() === "scrape") {
          const missing = requestedFormatsForSecondaryStep(
            step,
            meta,
            document,
          );
          for (const fmt of missing) {
            newlyTimedOutFormats.add(fmt);
          }
          if (missing.length > 0 || step.hook === "scrape.document.extracted") {
            meta.logger.warn(
              "Skipping secondary document hook after scrape timeout (timeoutBehavior=return-partial)",
              { hook: step.hook, timedOutFormats: missing },
            );
            continue;
          }
        }
        const childLogger = meta.logger.child({
          method: "executeTransformers/" + step.hook,
        });
        const start = Date.now();
        try {
          if (canReturnPartial) {
            const racedCopy = cloneDocumentForRace(document);
            document = await runWithAbortRace(
              () =>
                withStep(`transform.${step.hook}`, () =>
                  hooks.transform(
                    step.hook,
                    racedCopy,
                    toScrapeMeta(meta, childLogger),
                  ),
                ),
              meta.abort,
            );
          } else {
            const input = document;
            document = await withStep(`transform.${step.hook}`, () =>
              hooks.transform(
                step.hook,
                input,
                toScrapeMeta(meta, childLogger),
              ),
            );
          }
        } catch (error: unknown) {
          if (canReturnPartial && isScrapeTimeoutError(error, meta.abort)) {
            const missing = requestedFormatsForSecondaryStep(
              step,
              meta,
              document,
            );
            for (const fmt of missing) {
              newlyTimedOutFormats.add(fmt);
            }
            meta.logger.warn(
              "Secondary document hook timed out; returning partial result",
              { hook: step.hook, timedOutFormats: missing },
            );
          } else {
            throw error;
          }
        }
        executions.push([step.hook, Date.now() - start]);
        continue;
      }

      if (canReturnPartial && meta.abort.abortedTier() === "scrape") {
        const missing = requestedFormatsForSecondaryStep(step, meta, document);
        for (const fmt of missing) {
          newlyTimedOutFormats.add(fmt);
        }
        if (missing.length > 0) {
          meta.logger.warn(
            "Skipping secondary transformer after scrape timeout (timeoutBehavior=return-partial)",
            { transformer: step.name, timedOutFormats: missing },
          );
        }
        continue;
      }

      const _meta = {
        ...meta,
        logger: meta.logger.child({
          method: "executeTransformers/" + step.name,
        }),
      };
      const start = Date.now();
      try {
        if (canReturnPartial) {
          const racedCopy = cloneDocumentForRace(document);
          document = await runWithAbortRace(
            () =>
              withStep(`transform.${step.name}`, () =>
                step.fn(_meta, racedCopy),
              ),
            meta.abort,
          );
        } else {
          const input = document;
          document = await withStep(`transform.${step.name}`, () =>
            step.fn(_meta, input),
          );
        }
      } catch (error: unknown) {
        if (canReturnPartial && isScrapeTimeoutError(error, meta.abort)) {
          const missing = requestedFormatsForSecondaryStep(
            step,
            meta,
            document,
          );
          for (const fmt of missing) {
            newlyTimedOutFormats.add(fmt);
          }
          meta.logger.warn(
            "Secondary transformer timed out; returning partial result",
            { transformer: step.name, timedOutFormats: missing },
          );
        } else {
          throw error;
        }
      }
      executions.push([step.name, Date.now() - start]);
    }
  } finally {
    if (meta.state.enrichedImageFiles !== undefined) {
      delete meta.state.enrichedImageFiles;
    }
    if (meta.state.enrichedImageAttemptedUrls !== undefined) {
      delete meta.state.enrichedImageAttemptedUrls;
    }
  }

  if (newlyTimedOutFormats.size > 0) {
    const priorTimedOut = new Set(document.metadata.timedOutFormats ?? []);
    const allTimedOut = [
      ...new Set([...priorTimedOut, ...newlyTimedOutFormats]),
    ];
    document.metadata.partial = true;
    document.metadata.timedOutFormats = allTimedOut;
    const formattedList = [...newlyTimedOutFormats].join(", ");
    appendDocumentWarning(
      document,
      `Partial result returned: timed out while generating ${formattedList}.`,
    );
  }

  meta.logger.debug("Executed transformers.", { executions });

  return document;
}
