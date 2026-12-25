import { v7 as uuidv7 } from "uuid";
import type { Logger } from "winston";
import type {
  Document,
  ScrapeOptions,
  TeamFlags,
} from "../controllers/v2/types";
import { CostTracking } from "../lib/cost-tracking";
import { resolveJobPriority } from "../lib/limits";
import { service } from "../service";
import type { NuQJob } from "../services/worker/nuq";
import { processJobInternal } from "../services/worker/scrape-worker";
import type { ScrapeJobData } from "../types";
import { z } from "zod";
import type { SearchV2Response, WebSearchResult } from "../lib/entities";
import type { BillingMetadata } from "../lib/billing-types";
import type { InternalOptions } from "../scraper/scrapeURL";
import {
  contextThreatProtection,
  requestContext,
} from "../lib/request-context";
import type { ScrapeUrlAdmitInput } from "../service/modules";
import type { RequestContext } from "../service/request-context";

export interface DocumentWithCostTracking {
  document: Document;
  costTracking: ReturnType<typeof CostTracking.prototype.toJSON>;
}

interface ScrapeJobInput {
  url: string;
  title: string;
  description: string;
}

type SearchResultItem =
  | WebSearchResult
  | NonNullable<SearchV2Response["news"]>[number]
  | NonNullable<SearchV2Response["images"]>[number];

interface ScrapeItem {
  item: SearchResultItem;
  type: "web" | "news" | "image";
  index: number;
  scrapeInput: ScrapeJobInput;
}

interface ScrapeSearchOptions {
  teamId: string;
  orgId?: string | null;
  origin: string;
  timeout: number;
  scrapeOptions: ScrapeOptions;
  bypassBilling?: boolean;
  apiKeyId: number | null;
  zeroDataRetention?: boolean;
  requestId?: string;
  billing?: BillingMetadata;
  agentIndexOnly?: boolean;
  keylessReserved?: boolean;
  workContactOnly?: boolean;
  concurrencyLimit?: number;
  rateLimitMultiplier?: number;
  ctx?: RequestContext;
}

type SearchScrapeOptions = ScrapeOptions & {
  maxAge?: number;
  lockdown?: boolean;
};

async function scrapeSearchResultDirect(
  searchResult: ScrapeJobInput,
  options: ScrapeSearchOptions,
  logger: Logger,
  flags: TeamFlags,
  ctx: RequestContext,
  jobPriority: number,
): Promise<DocumentWithCostTracking> {
  const jobId = uuidv7();
  const zeroDataRetention = ctx.zeroDataRetention;
  const threatProtection = contextThreatProtection(ctx);

  logger.debug("Starting direct scrape for search result", {
    scrapeId: jobId,
    url: searchResult.url,
    teamId: options.teamId,
    origin: options.origin,
    zeroDataRetention,
  });

  try {
    const internalOptions: InternalOptions = {
      ctx,
      teamId: options.teamId,
      orgId: options.orgId ?? null,
      bypassBilling: options.bypassBilling ?? true,
      zeroDataRetention: ctx.zeroDataRetention,
      teamFlags: flags,
      agentIndexOnly: options.agentIndexOnly ?? false,
    };
    if (options.workContactOnly) {
      internalOptions.workContactOnly = true;
    }
    if (threatProtection !== undefined) {
      // Rolling-deploy compatibility dual-write alongside the ctx fallback.
      internalOptions.threatProtection = threatProtection;
    }

    const scrapeOptions: SearchScrapeOptions = {
      ...options.scrapeOptions,
      maxAge: 3 * 24 * 60 * 60 * 1000, // 3 days
    };
    if (ctx.lockdown === true) {
      scrapeOptions.lockdown = true;
    }

    const job: NuQJob<ScrapeJobData> = {
      id: jobId,
      status: "active",
      createdAt: new Date(),
      priority: jobPriority,
      data: {
        url: searchResult.url,
        mode: "single_urls",
        ctx,
        team_id: options.teamId,
        scrapeOptions,
        internalOptions,
        skipNuq: true,
        origin: options.origin,
        is_scrape: false,
        startTime: Date.now(),
        zeroDataRetention,
        apiKeyId: options.apiKeyId,
        keylessReserved: options.keylessReserved ?? false,
        requestId: options.requestId,
        billing: options.billing,
      },
    };

    const doc = await processJobInternal(job);

    logger.debug("Direct scrape completed for search result", {
      scrapeId: jobId,
      url: searchResult.url,
    });

    const document: Document = {
      title: searchResult.title,
      description: searchResult.description,
      url: searchResult.url,
      ...doc,
      metadata: doc?.metadata ?? {
        statusCode: 200,
        proxyUsed: "basic",
      },
    };

    return {
      document,
      costTracking: new CostTracking().toJSON(),
    };
  } catch (error: unknown) {
    logger.error("Error in scrapeSearchResultDirect", {
      error,
      url: searchResult.url,
      teamId: options.teamId,
      scrapeId: jobId,
    });

    const errorMessage = error instanceof Error ? error.message : String(error);
    const document: Document = {
      title: searchResult.title,
      description: searchResult.description,
      url: searchResult.url,
      metadata: {
        statusCode: 500,
        error: errorMessage,
        proxyUsed: "basic",
      },
    };

    return {
      document,
      costTracking: new CostTracking().toJSON(),
    };
  }
}

const forcedScrapeZdrFlagsSchema = z.union([
  z.object({ scrapeZDR: z.literal("forced") }),
  z.object({ forceZDR: z.literal(true) }),
  z.object({ allowZDR: z.literal("forced") }),
]);

function hasForcedScrapeZdr(flags: TeamFlags | null | undefined): boolean {
  return forcedScrapeZdrFlagsSchema.safeParse(flags).success;
}

export async function getItemsToScrape(
  searchResponse: SearchV2Response,
  flags: TeamFlags,
  context?: {
    team_id?: string | null;
    org_id?: string | null;
    origin?: string | null;
    zeroDataRetention?: boolean;
    safeMode?: boolean;
    ctx?: RequestContext;
    scrapeOptions?: ScrapeOptions;
  },
): Promise<Array<ScrapeItem>> {
  const candidates: Array<ScrapeItem> = [];

  if (searchResponse.web) {
    for (const [index, item] of searchResponse.web.entries()) {
      candidates.push({
        item,
        type: "web",
        index,
        scrapeInput: {
          url: item.url,
          title: item.title,
          description: item.description,
        },
      });
    }
  }

  if (searchResponse.news) {
    for (const [index, item] of searchResponse.news.entries()) {
      if (item.url) {
        candidates.push({
          item,
          type: "news",
          index,
          scrapeInput: {
            url: item.url,
            title: item.title || "",
            description: item.snippet || "",
          },
        });
      }
    }
  }

  if (searchResponse.images) {
    for (const [index, item] of searchResponse.images.entries()) {
      if (item.url) {
        candidates.push({
          item,
          type: "image",
          index,
          scrapeInput: {
            url: item.url,
            title: item.title || "",
            description: "",
          },
        });
      }
    }
  }

  if (candidates.length === 0) {
    return [];
  }

  const forcedScrapeZdr =
    hasForcedScrapeZdr(context?.ctx?.flags) || hasForcedScrapeZdr(flags);
  const blockZeroDataRetention =
    (context?.ctx?.zeroDataRetention ?? false) ||
    context?.ctx?.lockdown === true ||
    context?.zeroDataRetention === true ||
    forcedScrapeZdr;
  const blockCtx = context?.ctx
    ? blockZeroDataRetention === context.ctx.zeroDataRetention
      ? context.ctx
      : { ...context.ctx, zeroDataRetention: blockZeroDataRetention }
    : requestContext({
        teamId: context?.team_id ?? "",
        zeroDataRetention: blockZeroDataRetention,
        flags,
        orgId: context?.org_id ?? null,
      });
  const blockOptions =
    context === undefined
      ? { record: false }
      : { origin: context.origin ?? null };

  const policy = service.modules.policy;
  if (typeof policy.admitScrapeUrl === "function") {
    const allowed = await Promise.all(
      candidates.map(async candidate => {
        const input: ScrapeUrlAdmitInput = {
          url: candidate.scrapeInput.url,
          ctx: blockCtx,
          ...blockOptions,
        };
        if (context?.scrapeOptions !== undefined) {
          input.scrapeOptions = context.scrapeOptions;
        }
        try {
          return (await policy.admitScrapeUrl?.(input)) === true;
        } catch {
          return false;
        }
      }),
    );
    return candidates.filter((_, index) => allowed[index]);
  }

  return candidates.filter(
    candidate =>
      !service.modules.blocklist.isBlocked(
        candidate.scrapeInput.url,
        blockCtx,
        blockOptions,
      ),
  );
}

export async function scrapeSearchResults(
  items: Array<ScrapeJobInput>,
  options: ScrapeSearchOptions,
  logger: Logger,
  flags: TeamFlags,
): Promise<Array<DocumentWithCostTracking>> {
  if (items.length === 0) {
    return [];
  }

  const parentCtx =
    options.ctx ??
    requestContext({
      teamId: options.teamId,
      zeroDataRetention: options.zeroDataRetention ?? false,
      flags,
      orgId: options.orgId ?? null,
      apiKeyId: options.apiKeyId,
      billing: options.billing,
      concurrencyLimit: options.concurrencyLimit,
      rateLimitMultiplier: options.rateLimitMultiplier,
    });
  const childZeroDataRetention =
    parentCtx.zeroDataRetention ||
    parentCtx.lockdown === true ||
    Boolean(options.zeroDataRetention) ||
    hasForcedScrapeZdr(parentCtx.flags) ||
    hasForcedScrapeZdr(flags);
  const childCtx: RequestContext =
    childZeroDataRetention === parentCtx.zeroDataRetention
      ? parentCtx
      : { ...parentCtx, zeroDataRetention: childZeroDataRetention };
  const childLogger = childZeroDataRetention
    ? logger.child({ zeroDataRetention: true })
    : logger;

  const jobPriority = await resolveJobPriority(childCtx, 10, error => {
    childLogger.error("Failed to determine job priority", { error });
  });

  childLogger.info(
    `Starting ${items.length} concurrent scrapes for search results`,
  );

  const results = await Promise.all(
    items.map(item =>
      scrapeSearchResultDirect(
        item,
        options,
        childLogger,
        flags,
        childCtx,
        jobPriority,
      ),
    ),
  );

  childLogger.info(
    `Completed ${results.length} concurrent scrapes for search results`,
  );

  return results;
}

export function mergeScrapedContent(
  searchResponse: SearchV2Response,
  items: Array<ScrapeItem>,
  docs: Array<DocumentWithCostTracking>,
): void {
  // Promise.all keeps documents in scrape-job input order. Match each document
  // to the original source and position instead of the URL, which may be shared
  // by more than one result (including results that were not scheduled).
  const resultsMap = {
    web: new Map<number, Document>(),
    news: new Map<number, Document>(),
    image: new Map<number, Document>(),
  };
  items.forEach((item, index) => {
    const document = docs[index]?.document;
    if (document) {
      resultsMap[item.type].set(item.index, document);
    }
  });

  if (searchResponse.web?.length) {
    searchResponse.web = searchResponse.web.map((item, index) => ({
      ...item,
      ...resultsMap.web.get(index),
    }));
  }
  if (searchResponse.news?.length) {
    searchResponse.news = searchResponse.news.map((item, index) => ({
      ...item,
      ...resultsMap.news.get(index),
    }));
  }
  if (searchResponse.images?.length) {
    searchResponse.images = searchResponse.images.map((item, index) => ({
      ...item,
      ...resultsMap.image.get(index),
    }));
  }
}
