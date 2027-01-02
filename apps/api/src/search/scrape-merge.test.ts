import { describe, expect, it } from "vitest";
import type { Document } from "../controllers/v2/types";
import { CostTracking } from "../lib/cost-tracking";
import type { SearchV2Response } from "../lib/entities";
import { mergeScrapedContent } from "./scrape";
import type { DocumentWithCostTracking } from "./scrape";

function scraped(document: Document): DocumentWithCostTracking {
  return { document, costTracking: new CostTracking().toJSON() };
}

describe("mergeScrapedContent", () => {
  it("keeps each source's own scrape result when web, news and images share a URL", () => {
    const url = "https://example.com/article";
    const web = {
      url,
      title: "Web title",
      description: "Web description",
      position: 1,
    };
    const news = {
      url,
      title: "News title",
      snippet: "News snippet",
      position: 2,
      category: "news",
    };
    const image = {
      url,
      title: "Image title",
      imageUrl: "https://example.com/image.png",
      position: 3,
    };
    const response: SearchV2Response = {
      web: [web],
      news: [news],
      images: [image],
    };
    const docs = [
      scraped({
        title: web.title,
        description: web.description,
        markdown: "Web content",
        metadata: { statusCode: 200, proxyUsed: "basic" },
      }),
      scraped({
        title: news.title,
        description: news.snippet,
        metadata: {
          statusCode: 500,
          proxyUsed: "basic",
          error: "News scrape failed",
        },
      }),
      scraped({
        title: image.title,
        description: "",
        markdown: "Image content",
        metadata: { statusCode: 200, proxyUsed: "basic" },
      }),
    ];

    mergeScrapedContent(
      response,
      [
        { item: web, type: "web", index: 0, scrapeInput: web },
        {
          item: news,
          type: "news",
          index: 0,
          scrapeInput: { url, title: news.title, description: news.snippet },
        },
        {
          item: image,
          type: "image",
          index: 0,
          scrapeInput: { url, title: image.title, description: "" },
        },
      ],
      docs,
    );

    expect(response.web).toEqual([{ ...web, ...docs[0].document }]);
    expect(response.news).toEqual([{ ...news, ...docs[1].document }]);
    expect(response.images).toEqual([{ ...image, ...docs[2].document }]);
  });

  it("keeps independent duplicate web results in their original order", () => {
    const url = "https://example.com/same";
    const first = {
      url,
      title: "First title",
      description: "First description",
      position: 1,
    };
    const second = {
      url,
      title: "Second title",
      description: "Second description",
      position: 2,
    };
    const response: SearchV2Response = { web: [first, second] };
    const docs = [
      scraped({
        title: first.title,
        description: first.description,
        markdown: "First content",
        metadata: { statusCode: 200, proxyUsed: "basic" },
      }),
      scraped({
        title: second.title,
        description: second.description,
        metadata: {
          statusCode: 500,
          proxyUsed: "basic",
          error: "Second scrape failed",
        },
      }),
    ];

    mergeScrapedContent(
      response,
      [
        { item: first, type: "web", index: 0, scrapeInput: first },
        { item: second, type: "web", index: 1, scrapeInput: second },
      ],
      docs,
    );

    expect(response.web).toEqual([
      { ...first, ...docs[0].document },
      { ...second, ...docs[1].document },
    ]);
  });

  it("does not copy scrape output onto an unscheduled result sharing the URL", () => {
    const url = "https://example.com/same";
    const admitted = {
      url,
      title: "Admitted",
      description: "Admitted description",
    };
    const unscheduled = {
      url,
      title: "Unscheduled",
      description: "Unscheduled description",
      metadata: { statusCode: 201, proxyUsed: "basic" as const },
    };
    const noUrl = { title: "No result URL" };
    const response: SearchV2Response = {
      web: [admitted, unscheduled],
      images: [noUrl],
    };
    const docs = [
      scraped({
        title: admitted.title,
        markdown: "Admitted content",
        metadata: { statusCode: 200, proxyUsed: "basic" },
      }),
    ];

    mergeScrapedContent(
      response,
      [{ item: admitted, type: "web", index: 0, scrapeInput: admitted }],
      docs,
    );

    expect(response.web).toEqual([
      { ...admitted, ...docs[0].document },
      unscheduled,
    ]);
    expect(response.images).toEqual([noUrl]);
  });

  it("associates repeated object references by source and original slot, including filtered holes", () => {
    const shared = {
      url: "https://example.com/shared",
      title: "Shared title",
      description: "Shared description",
    };
    const response: SearchV2Response = {
      web: [shared, shared, shared],
      images: [shared],
    };
    const docs = [
      scraped({
        markdown: "First web",
        metadata: { statusCode: 200, proxyUsed: "basic" },
      }),
      scraped({
        markdown: "Third web",
        metadata: { statusCode: 200, proxyUsed: "basic" },
      }),
      scraped({
        markdown: "Image",
        metadata: { statusCode: 200, proxyUsed: "basic" },
      }),
    ];

    mergeScrapedContent(
      response,
      [
        { item: shared, type: "web", index: 0, scrapeInput: shared },
        { item: shared, type: "web", index: 2, scrapeInput: shared },
        { item: shared, type: "image", index: 0, scrapeInput: shared },
      ],
      docs,
    );

    expect(response.web).toEqual([
      { ...shared, ...docs[0].document },
      shared,
      { ...shared, ...docs[1].document },
    ]);
    expect(response.images).toEqual([{ ...shared, ...docs[2].document }]);
  });

  it("leaves results unchanged when a corresponding document is absent", () => {
    const web = { url: "https://example.com/a", title: "A", description: "A" };
    const missing = {
      url: "https://example.com/b",
      title: "B",
      description: "B",
    };
    const response: SearchV2Response = { web: [web, missing] };
    const docs = [
      scraped({
        markdown: "A content",
        metadata: { statusCode: 200, proxyUsed: "basic" },
      }),
    ];

    mergeScrapedContent(
      response,
      [
        { item: web, type: "web", index: 0, scrapeInput: web },
        { item: missing, type: "web", index: 1, scrapeInput: missing },
      ],
      docs,
    );

    expect(response.web).toEqual([{ ...web, ...docs[0].document }, missing]);
  });

  it("merges ordinary unique results and leaves unscheduled sources intact", () => {
    const web = {
      url: "https://example.com/web",
      title: "Web",
      description: "Web",
    };
    const news = {
      url: "https://example.com/news",
      title: "News",
      snippet: "News",
    };
    const image = { url: "https://example.com/image", title: "Image" };
    const response: SearchV2Response = {
      web: [web],
      news: [news],
      images: [image],
    };
    const docs = [
      scraped({
        markdown: "Web content",
        metadata: { statusCode: 200, proxyUsed: "basic" },
      }),
      scraped({
        markdown: "News content",
        metadata: { statusCode: 200, proxyUsed: "basic" },
      }),
    ];

    mergeScrapedContent(
      response,
      [
        { item: web, type: "web", index: 0, scrapeInput: web },
        {
          item: news,
          type: "news",
          index: 0,
          scrapeInput: {
            url: news.url,
            title: news.title,
            description: news.snippet,
          },
        },
      ],
      docs,
    );

    expect(response.web).toEqual([{ ...web, ...docs[0].document }]);
    expect(response.news).toEqual([{ ...news, ...docs[1].document }]);
    expect(response.images).toEqual([image]);
  });
});
