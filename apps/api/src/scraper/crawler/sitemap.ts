import type { Logger } from "winston";
import type { ScrapeOptions } from "../../controllers/v2/types";
import { getV2RequestSchemas, scrapeOptions } from "../../controllers/v2/types";
import { logger as _logger } from "../../lib/logger";
import type { Engine } from "../scrapeURL/engines";
import type { DataPolicy, RequestContext } from "../../service/request-context";
import { installedService } from "../../service/service";
import { scrapeURL } from "../scrapeURL";
import { CostTracking } from "../../lib/cost-tracking";
import type { SitemapProcessingResult } from "@mendable/firecrawl-rs";
import { processSitemap } from "@mendable/firecrawl-rs";
import { fetchFileToBuffer } from "../scrapeURL/engines/utils/downloadFile";
import {
  gunzipBounded,
  MAX_GUNZIPPED_FILE_SIZE,
} from "../scrapeURL/engines/utils/gunzip";
import { SitemapError } from "../../lib/error";

type SitemapScrapeOptions = {
  url: string;
  maxAge: number;
  zeroDataRetention: boolean;
  usOnly?: boolean;
  dataPolicy?: DataPolicy;
  location: ScrapeOptions["location"];
  headers?: Record<string, string>;
  crawlId: string;
  logger?: Logger;
  isPreCrawl?: boolean;
};

type SitemapData = {
  urls: Array<URL>;
  sitemaps: Array<URL>;
};

interface SitemapScrapeOptionsInput {
  formats: Array<string>;
  maxAge?: number;
  location?: ScrapeOptions["location"];
  headers?: Record<string, string>;
}

async function _getSitemapXMLGZ(
  options: SitemapScrapeOptions,
): Promise<string> {
  const { buffer } = await fetchFileToBuffer(
    options.url,
    false,
    options.headers ? { headers: options.headers } : undefined,
    MAX_GUNZIPPED_FILE_SIZE,
  );
  let decompressed: Buffer;
  try {
    decompressed = await gunzipBounded(buffer);
  } catch (error) {
    throw new SitemapError(
      error instanceof RangeError
        ? "The gzipped sitemap inflates past the 50 MB limit."
        : "The gzipped sitemap could not be decompressed.",
      error,
    );
  }
  return decompressed.toString("utf8");
}

async function getSitemapXML(options: SitemapScrapeOptions): Promise<string> {
  if (options.url.toLowerCase().endsWith(".gz")) {
    return await _getSitemapXMLGZ(options);
  }

  const forceEngine: Array<Engine> = ["fetch"];
  const parentCtx: RequestContext = {
    teamId: "sitemap",
    zeroDataRetention: options.zeroDataRetention,
  };
  if (options.usOnly) {
    parentCtx.usOnly = true;
  }
  if (options.dataPolicy !== undefined) {
    parentCtx.dataPolicy = options.dataPolicy;
  }
  const systemCtx =
    installedService()?.modules.policy.system("sitemap", parentCtx) ??
    parentCtx;

  const schema = getV2RequestSchemas().scrapeOptions;
  const rawScrapeOptions: SitemapScrapeOptionsInput = {
    formats: ["rawHtml"],
  };
  const hasHeaders = Object.keys(options.headers ?? {}).length > 0;
  if (schema !== scrapeOptions && options.maxAge !== undefined) {
    // A sitemap fetched with a team's own headers must never come from, or
    // feed, the cache shared across teams.
    rawScrapeOptions.maxAge = hasHeaders ? 0 : options.maxAge;
  }
  if (options.location) {
    rawScrapeOptions.location = options.location;
  }
  if (hasHeaders) {
    rawScrapeOptions.headers = options.headers;
  }

  const response = await scrapeURL(
    "sitemap;" + options.crawlId,
    options.url,
    schema.parse(rawScrapeOptions),
    {
      ctx: systemCtx,
      forceEngine,
      sitemapFetch: "full",
      v0DisableJsDom: true,
      // externalAbort: options.abort,
      teamId: systemCtx.teamId,
      orgId: null,
      zeroDataRetention: systemCtx.zeroDataRetention,
      crawlId: options.crawlId,
      isPreCrawl: options.isPreCrawl,
    },
    new CostTracking(),
  );

  if (
    response.success &&
    response.document.metadata.statusCode >= 200 &&
    response.document.metadata.statusCode < 300
  ) {
    if (response.document.rawHtml === undefined) {
      throw new SitemapError(
        "The sitemap fetch succeeded but returned no HTML body.",
      );
    }
    return response.document.rawHtml;
  } else if (!response.success) {
    throw new SitemapError(
      `Failed to fetch the sitemap from the website. The request failed with an error. This usually happens when: (1) The sitemap URL is incorrect, (2) The website is blocking access to the sitemap, (3) The website is down or unreachable, or (4) The sitemap requires authentication. Error details: ${response.error}`,
      response.error,
    );
  } else {
    throw new SitemapError(
      `Failed to fetch the sitemap from the website. The server returned HTTP status code ${response.document.metadata.statusCode}. This usually means: (1) The sitemap doesn't exist at this URL (404), (2) Access is forbidden (403), or (3) The server encountered an error (5xx). Verify the sitemap URL is correct and accessible.`,
      response.document.metadata.statusCode,
    );
  }
}

export async function scrapeSitemap(
  options: SitemapScrapeOptions,
): Promise<SitemapData> {
  const logger = (options.logger ?? _logger).child({
    module: "crawler",
    method: "scrapeSitemap",
    crawlId: options.crawlId,
    sitemapUrl: options.url,
    zeroDataRetention: options.zeroDataRetention,
  });

  logger.info("Scraping sitemap", {
    maxAge: options.maxAge,
    location: options.location,
  });

  const xml = await getSitemapXML(options);

  logger.info("Processing sitemap");

  let instructions: SitemapProcessingResult;
  try {
    instructions = await processSitemap(xml);
  } catch (error) {
    // Wrap XML parsing errors (user's broken sitemap) in SitemapError
    const errorMessage = error instanceof Error ? error.message : String(error);
    if (
      errorMessage.includes("XML parsing error") ||
      errorMessage.includes("Parse sitemap error")
    ) {
      throw new SitemapError(
        `The sitemap XML could not be parsed because it contains invalid or malformed XML. This is a problem with the website's sitemap, not with your request. Details: ${errorMessage}. The website owner should fix their sitemap to be valid XML. You can try using a different starting URL or the /map endpoint instead.`,
        error,
      );
    }
    throw error;
  }

  const sitemapData: SitemapData = {
    urls: [],
    sitemaps: [],
  };

  for (const instruction of instructions.instructions) {
    if (instruction.action === "recurse") {
      let malformedCount = 0;
      let firstMalformedUrl: string | undefined;

      for (const url of instruction.urls) {
        try {
          sitemapData.sitemaps.push(new URL(url));
        } catch {
          malformedCount++;
          if (!firstMalformedUrl) {
            firstMalformedUrl = url;
          }
        }
      }

      if (malformedCount > 0) {
        logger.warn("Malformed sitemap URL(s) skipped in sitemap index", {
          count: malformedCount,
          sample: firstMalformedUrl,
        });
      }
    } else if (instruction.action === "process") {
      let malformedCount = 0;
      let firstMalformedUrl: string | undefined;

      for (const url of instruction.urls) {
        try {
          sitemapData.urls.push(new URL(url));
        } catch {
          malformedCount++;
          if (!firstMalformedUrl) {
            firstMalformedUrl = url;
          }
        }
      }

      if (malformedCount > 0) {
        logger.warn("Malformed page URL(s) skipped in sitemap", {
          count: malformedCount,
          sample: firstMalformedUrl,
        });
      }
    }
  }

  logger.info("Processed sitemap", {
    urls: sitemapData.urls.length,
    sitemaps: sitemapData.sitemaps.length,
  });

  return sitemapData;
}
