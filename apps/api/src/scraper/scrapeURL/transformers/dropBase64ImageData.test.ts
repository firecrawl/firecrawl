import { createLogger } from "winston";
import type { parseMarkdown as parseMarkdownFn } from "../../../lib/html-to-markdown";
import type { Meta } from "..";
import type { Document } from "../../../controllers/v2/types";
import {
  applyScrapeOptionsDefaults,
  scrapeOptions,
} from "../../../controllers/v2/types";
import { CostTracking } from "../../../lib/cost-tracking";
import { parseMarkdown } from "../../../lib/html-to-markdown";
import { AbortManager } from "../lib/abortManager";
import { executeTransformers } from ".";
import { dropBase64ImageData } from "./dropBase64ImageData";
import { removeBase64Images } from "./removeBase64Images";

vi.mock("../../../lib/html-to-markdown", async importOriginal => {
  const actual = await importOriginal<{
    parseMarkdown: typeof parseMarkdownFn;
  }>();
  return { ...actual, parseMarkdown: vi.fn(actual.parseMarkdown) };
});

const mockedParseMarkdown = vi.mocked(parseMarkdown);

const DATA = "iVBORw0KGgo+/A==";
const PNG = `data:image/png;base64,${DATA}`;
const REMOVED = "<Base64-Image-Removed>";

function createMeta(removeImages: boolean): Meta {
  return {
    id: "test-scrape",
    url: "https://example.com/report",
    ctx: { teamId: "test-team", zeroDataRetention: false },
    state: {},
    options: {
      ...applyScrapeOptionsDefaults(scrapeOptions.parse({})),
      formats: [{ type: "markdown" }, { type: "html" }, { type: "rawHtml" }],
      onlyMainContent: false,
      removeBase64Images: removeImages,
    },
    internalOptions: { teamId: "test-team", orgId: null },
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

async function scrape(body: string, removeImages = true) {
  mockedParseMarkdown.mockClear();
  const meta = createMeta(removeImages);
  const rawHtml = `<html><head><title>Report</title></head><body>${body}</body></html>`;
  const input: Document = {
    rawHtml,
    metadata: {
      sourceURL: meta.url,
      url: meta.url,
      statusCode: 200,
      contentType: "text/html; charset=utf-8",
      proxyUsed: "basic",
    },
  };
  const document = await executeTransformers(meta, input);
  const converted = mockedParseMarkdown.mock.calls.map(([html]) => html ?? "");

  // What the page gives when the images go through the converter.
  const { markdown: expected } = removeBase64Images(meta, {
    ...document,
    markdown: await parseMarkdown(document.html),
  });
  return { document, rawHtml, converted, expected };
}

describe("embedded images and the markdown converter", () => {
  it("keeps image data away from the converter, and in html and rawHtml", async () => {
    const { document, rawHtml, converted, expected } = await scrape(
      `<p>Before <img src="${PNG}" alt="Chart > 1"> after</p>`,
    );
    expect(converted).toHaveLength(1);
    expect(converted[0]).not.toContain(DATA);
    expect(document.markdown).toBe(expected);
    expect(document.markdown).toContain(`![Chart > 1](${REMOVED})`);
    expect(document.html).toContain(PNG);
    expect(document.rawHtml).toBe(rawHtml);
  });

  it("keeps the real address of lazy-loaded images", async () => {
    const { document, converted, expected } = await scrape(
      `<p><img src="${PNG}" data-src="https://example.com/real.png" alt="lazy">
       <img data-src="${PNG}" alt="lazy data"></p>`,
    );
    expect(converted[0]).toContain(` src="data:image/png;base64,"`);
    expect(converted[0]).not.toContain(` src="${PNG}"`);
    expect(document.markdown).toBe(expected);
    expect(document.markdown).toContain(
      "![lazy](https://example.com/real.png)",
    );
    expect(document.markdown).toContain(`![lazy data](${REMOVED})`);
  });

  it("keeps the link around an image", async () => {
    const { document, converted, expected } = await scrape(
      `<p><a href="https://example.com/a"><img alt="n" src="${PNG}"></a></p>`,
    );
    expect(converted[0]).not.toContain(DATA);
    expect(document.markdown).toBe(expected);
    expect(document.markdown).toContain(
      `[![n](${REMOVED})](https://example.com/a)`,
    );
  });

  it("still unwraps an image that links to itself", async () => {
    const { document, expected } = await scrape(
      `<p><a href="${PNG}"><img alt="zoom" src="${PNG}"></a></p>
       <p><a href="data:image/png;base64,"><img alt="empty" src="${PNG}"></a></p>`,
    );
    expect(document.markdown).toBe(expected);
    expect(document.markdown).toContain(`![zoom](${REMOVED})`);
    expect(document.markdown).toContain(`![empty](${REMOVED})`);
  });

  it("leaves data links and text that are not images alone", async () => {
    const { document, converted, expected } = await scrape(
      `<p><a href="${PNG}">file</a></p>
       <p><a href="data:text/plain;base64,${DATA}">text</a></p>
       <pre><code>&lt;img src="${PNG}"&gt;</code></pre>`,
    );
    expect(converted[0]).toBe(document.html);
    expect(document.markdown).toBe(expected);
    expect(document.markdown).toContain(`[file](${PNG})`);
    expect(document.markdown).toContain(
      `[text](data:text/plain;base64,${DATA})`,
    );
    expect(document.markdown).toContain(`<img src="${PNG}">`);
  });

  it("changes nothing when removeBase64Images is off", async () => {
    const { document, converted } = await scrape(
      `<p><img src="${PNG}" alt="kept"></p>`,
      false,
    );
    expect(converted[0]).toBe(document.html);
    expect(document.markdown).toContain(`![kept](${PNG})`);
  });

  it("shrinks a page that is mostly embedded images", async () => {
    const data = "/9j/4AAQSkZJRgABAQAAAQ+=".repeat(4000);
    const body = Array.from(
      { length: 60 },
      (_, i) =>
        `<h2>Section ${i}</h2><p>Paragraph ${i}.</p><table><tr><td>${i}</td><td><img src="data:image/jpg;base64,${data}" alt="page ${i}"></td></tr></table>`,
    ).join("\n");
    const { document, converted, expected } = await scrape(body);
    expect(document.html!.length).toBeGreaterThan(5_000_000);
    expect(converted[0].length).toBeLessThan(20_000);
    expect(document.markdown === expected).toBe(true);
    expect(document.markdown!.split(REMOVED)).toHaveLength(61);
  });
});

describe("dropBase64ImageData", () => {
  it("leaves data it cannot drop safely to removeBase64Images", () => {
    for (const html of [
      `<img src="data:image/png;base64,iVBO\nRw0K">`,
      `<img src="data:image/png;base64,iVBO)Rw0K">`,
      `<img src="data:image/svg+xml,%3Csvg%3E">`,
      `<img alt="src='${PNG}'" src="https://example.com/a.png">`,
      `<iframe src="${PNG}"></iframe>`,
    ]) {
      expect(dropBase64ImageData(html)).toBe(html);
    }
  });

  it("keeps only the image inside the link to itself", () => {
    const image = `<img src="${PNG}">`;
    const emptied = `<img src="data:image/png;base64,">`;
    const self = `<a href="${PNG}" data-caption="</a>">${image}</a>`;
    const text = `<p title="<a href='${PNG}'">x</p>`;
    expect(
      dropBase64ImageData(
        `${image}${self}${image}<a href="${PNG}">download</a>${image}${text}`,
      ),
    ).toBe(
      `${emptied}${self}${emptied}<a href="${PNG}">download</a>${emptied}${text}`,
    );
  });

  it("handles one very large image and malformed tags", () => {
    const start = performance.now();
    expect(
      dropBase64ImageData(
        `<img alt="x" src="data:image/png;base64,${"A".repeat(30_000_000)}">`,
      ),
    ).toBe(`<img alt="x" src="data:image/png;base64,">`);
    for (const tags of [
      "<img alt ".repeat(200_000),
      `<img${' a="b"'.repeat(2_000_000)}>`,
    ]) {
      expect(dropBase64ImageData(tags) === tags).toBe(true);
    }
    expect(performance.now() - start).toBeLessThan(10_000);
  });
});
