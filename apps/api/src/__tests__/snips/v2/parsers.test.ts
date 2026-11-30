import {
  ALLOW_TEST_SUITE_WEBSITE,
  describeIf,
  TEST_PRODUCTION,
  TEST_SUITE_WEBSITE,
} from "../lib";
import type { Identity } from "./lib";
import { scrape, scrapeRaw, scrapeTimeout, idmux } from "./lib";

let identity: Identity;

beforeAll(async () => {
  identity = await idmux({
    name: "parsers",
    concurrency: 100,
    credits: 1_000_000,
  });
}, 10_000 + scrapeTimeout);

describeIf(ALLOW_TEST_SUITE_WEBSITE)("Parsers parameter tests", () => {
  const pdfUrl = `${TEST_SUITE_WEBSITE}/example.pdf`;
  const longPdfUrl = `${TEST_SUITE_WEBSITE}/example-long.pdf`;
  const htmlUrl = TEST_SUITE_WEBSITE;

  describe("Array format", () => {
    it.concurrent(
      "accepts parsers: ['pdf'] and parses PDF",
      async () => {
        const response = await scrape(
          {
            url: pdfUrl,
            parsers: ["pdf"],
          },
          identity,
        );

        expect(response.markdown).toBeDefined();
        expect(response.markdown).toContain("PDF Test File");
        expect(response.metadata.numPages).toBeGreaterThan(0);
      },
      scrapeTimeout * 2,
    );

    it.concurrent(
      "accepts parsers: [] and returns PDF in base64",
      async () => {
        const response = await scrape(
          {
            url: pdfUrl,
            parsers: [],
          },
          identity,
        );

        expect(response.markdown).toBeDefined();
        expect(response.markdown).toContain("JVBER"); // base64
      },
      scrapeTimeout * 2,
    );

    it.concurrent(
      "accepts parsers: ['pdf'] on HTML pages (no effect)",
      async () => {
        const response = await scrape(
          {
            url: htmlUrl,
            parsers: ["pdf"],
          },
          identity,
        );

        expect(response.markdown).toBeDefined();
        expect(response.markdown).toContain("Firecrawl");
      },
      scrapeTimeout,
    );

    it.concurrent(
      "accepts empty parsers array on HTML pages",
      async () => {
        const response = await scrape(
          {
            url: htmlUrl,
            parsers: [],
          },
          identity,
        );

        expect(response.markdown).toBeDefined();
        expect(response.markdown).toContain("Firecrawl");
      },
      scrapeTimeout,
    );
  });

  describe("Object format", () => {
    it.concurrent(
      "accepts parsers: [{type: 'pdf'}] and parses PDF",
      async () => {
        const response = await scrape(
          {
            url: pdfUrl,
            parsers: [{ type: "pdf" }],
          },
          identity,
        );

        expect(response.markdown).toBeDefined();
        expect(response.markdown).toContain("PDF Test File");
        expect(response.metadata.numPages).toBeGreaterThan(0);
      },
      scrapeTimeout * 2,
    );

    it.concurrent(
      "accepts parsers: [{type: 'pdf', maxPages: 1}] and limits pages",
      async () => {
        const response = await scrape(
          {
            url: pdfUrl,
            parsers: [{ type: "pdf", maxPages: 1 }],
          },
          identity,
        );

        expect(response.markdown).toBeDefined();
        expect(response.markdown).toContain("PDF Test File");
        expect(response.metadata.numPages).toBe(1);
      },
      scrapeTimeout * 2,
    );

    it.concurrent(
      "handles maxPages larger than actual pages",
      async () => {
        const response = await scrape(
          {
            url: pdfUrl,
            parsers: [{ type: "pdf", maxPages: 10_000 }],
          },
          identity,
        );

        expect(response.markdown).toBeDefined();
        expect(response.markdown).toContain("PDF Test File");
        expect(response.metadata.numPages).toBeGreaterThan(0);
        expect(response.metadata.numPages).toBeLessThan(10_000);
        // When the cap exceeds the real page count nothing is truncated, so
        // totalPages should be reported and equal numPages.
        expect(response.metadata.totalPages).toBe(response.metadata.numPages);
      },
      scrapeTimeout * 2,
    );

    it.concurrent(
      "reports totalPages when a PDF is truncated by maxPages",
      async () => {
        // example-long.pdf has many pages; cap well below the real count.
        const truncated = await scrape(
          {
            url: longPdfUrl,
            parsers: [{ type: "pdf", maxPages: 5 }],
          },
          identity,
        );

        expect(truncated.metadata.numPages).toBe(5);
        // The true total is reported even though only 5 pages were parsed.
        expect(truncated.metadata.totalPages).toBeDefined();
        expect(truncated.metadata.totalPages!).toBeGreaterThan(
          truncated.metadata.numPages!,
        );

        // The reported total should match an uncapped scrape's page count.
        const full = await scrape(
          {
            url: longPdfUrl,
            parsers: [{ type: "pdf" }],
          },
          identity,
        );

        expect(full.metadata.totalPages).toBe(full.metadata.numPages);
        expect(truncated.metadata.totalPages).toBe(full.metadata.numPages);
      },
      scrapeTimeout * 10,
    );
  });

  describe("Mode - object format", () => {
    it.concurrent(
      "accepts mode: 'fast' and parses PDF with Rust parser",
      async () => {
        const response = await scrape(
          {
            url: pdfUrl,
            parsers: [{ type: "pdf", mode: "fast" }],
          },
          identity,
        );

        expect(response.markdown).toBeDefined();
        expect(response.markdown).toContain("PDF Test File");
        expect(response.metadata.numPages).toBeGreaterThan(0);
      },
      scrapeTimeout * 2,
    );

    it.concurrent(
      "accepts mode: 'auto' and parses PDF",
      async () => {
        const response = await scrape(
          {
            url: pdfUrl,
            parsers: [{ type: "pdf", mode: "auto" }],
          },
          identity,
        );

        expect(response.markdown).toBeDefined();
        expect(response.markdown).toContain("PDF Test File");
        expect(response.metadata.numPages).toBeGreaterThan(0);
      },
      scrapeTimeout * 2,
    );

    it.concurrent(
      "accepts mode with maxPages combined",
      async () => {
        const response = await scrape(
          {
            url: pdfUrl,
            parsers: [{ type: "pdf", mode: "fast", maxPages: 1 }],
          },
          identity,
        );

        expect(response.markdown).toBeDefined();
        expect(response.markdown).toContain("PDF Test File");
        expect(response.metadata.numPages).toBe(1);
      },
      scrapeTimeout * 2,
    );
  });

  describe("Default behavior", () => {
    it.concurrent(
      "parses PDF by default when parsers not specified",
      async () => {
        const response = await scrape(
          {
            url: pdfUrl,
          },
          identity,
        );

        expect(response.markdown).toBeDefined();
        expect(response.markdown).toContain("PDF Test File");
        expect(response.metadata.numPages).toBeGreaterThan(0);
      },
      scrapeTimeout * 2,
    );
  });

  describe("Invalid inputs", () => {
    it.concurrent(
      "rejects invalid parser types",
      async () => {
        const raw = await scrapeRaw(
          {
            url: pdfUrl,
            parsers: ["invalid-parser"],
          },
          identity,
        );

        expect(raw.statusCode).toBe(400);
        expect(raw.body.success).toBe(false);
        expect(raw.body.error).toBe("Bad Request");
      },
      scrapeTimeout,
    );

    it.concurrent(
      "rejects non-array parsers",
      async () => {
        const raw = await scrapeRaw(
          {
            url: pdfUrl,
            parsers: "pdf",
          },
          identity,
        );

        expect(raw.statusCode).toBe(400);
        expect(raw.body.success).toBe(false);
        expect(raw.body.error).toBe("Bad Request");
      },
      scrapeTimeout,
    );

    it.concurrent(
      "rejects old object format",
      async () => {
        const raw = await scrapeRaw(
          {
            url: pdfUrl,
            parsers: { pdf: true },
          },
          identity,
        );

        expect(raw.statusCode).toBe(400);
        expect(raw.body.success).toBe(false);
        expect(raw.body.error).toBe("Bad Request");
      },
      scrapeTimeout,
    );

    it.concurrent(
      "rejects negative maxPages",
      async () => {
        const raw = await scrapeRaw(
          {
            url: pdfUrl,
            parsers: [{ type: "pdf", maxPages: -1 }],
          },
          identity,
        );

        expect(raw.statusCode).toBe(400);
        expect(raw.body.success).toBe(false);
        expect(raw.body.error).toBe("Bad Request");
      },
      scrapeTimeout,
    );

    it.concurrent(
      "rejects maxPages over limit",
      async () => {
        const raw = await scrapeRaw(
          {
            url: pdfUrl,
            parsers: [{ type: "pdf", maxPages: 10_001 }],
          },
          identity,
        );

        expect(raw.statusCode).toBe(400);
        expect(raw.body.success).toBe(false);
        expect(raw.body.error).toBe("Bad Request");
      },
      scrapeTimeout,
    );

    it.concurrent(
      "rejects invalid mode in object format",
      async () => {
        const raw = await scrapeRaw(
          {
            url: pdfUrl,
            parsers: [{ type: "pdf", mode: "invalid" }],
          },
          identity,
        );

        expect(raw.statusCode).toBe(400);
        expect(raw.body.success).toBe(false);
        expect(raw.body.error).toBe("Bad Request");
      },
      scrapeTimeout,
    );

    it.concurrent(
      "rejects non-boolean pages",
      async () => {
        const raw = await scrapeRaw(
          {
            url: pdfUrl,
            parsers: [{ type: "pdf", pages: "yes" }],
          },
          identity,
        );

        expect(raw.statusCode).toBe(400);
        expect(raw.body.success).toBe(false);
        expect(raw.body.error).toBe(
          TEST_PRODUCTION
            ? "Bad Request"
            : "Unrecognized key in body -- please review the v2 API documentation for request body changes",
        );
      },
      scrapeTimeout,
    );

    it.concurrent(
      "rejects colon-separated shorthand strings",
      async () => {
        const raw = await scrapeRaw(
          {
            url: pdfUrl,
            parsers: ["pdf:fast"],
          },
          identity,
        );

        expect(raw.statusCode).toBe(400);
        expect(raw.body.success).toBe(false);
        expect(raw.body.error).toBe("Bad Request");
      },
      scrapeTimeout,
    );
  });

  describe("Billing implications", () => {
    it.concurrent(
      "bills correctly with parsers: ['pdf']",
      async () => {
        const response = await scrape(
          {
            url: pdfUrl,
            parsers: ["pdf"],
          },
          identity,
        );

        if (TEST_PRODUCTION) {
          expect(response.metadata.creditsUsed).toBeGreaterThanOrEqual(
            response.metadata.numPages || 1,
          );
        } else {
          expect(response.metadata.creditsUsed).toBeUndefined();
        }
      },
      scrapeTimeout * 2,
    );

    it.concurrent(
      "bills flat rate with parsers: []",
      async () => {
        const response = await scrape(
          {
            url: pdfUrl,
            parsers: [],
          },
          identity,
        );

        if (TEST_PRODUCTION) {
          expect(response.metadata.creditsUsed).toBe(1);
        } else {
          expect(response.metadata.creditsUsed).toBeUndefined();
        }
      },
      scrapeTimeout * 2,
    );

    it.concurrent(
      "bills based on limited pages with maxPages",
      async () => {
        const response = await scrape(
          {
            url: pdfUrl,
            parsers: [{ type: "pdf", maxPages: 1 }],
          },
          identity,
        );

        if (TEST_PRODUCTION) {
          expect(response.metadata.creditsUsed).toBe(1);
        } else {
          expect(response.metadata.creditsUsed).toBeUndefined();
        }
        expect(response.metadata.numPages).toBe(1);
      },
      scrapeTimeout * 2,
    );
  });

  describe("Documents", () => {
    const docxUrl = `${TEST_SUITE_WEBSITE}/example.docx`;
    const docxType =
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

    it.concurrent(
      "parses a DOCX by default",
      async () => {
        const response = await scrape({ url: docxUrl }, identity);

        expect(response.markdown).toContain("Hello!");
      },
      scrapeTimeout,
    );

    it.concurrent(
      "parses a DOCX when parsers lists only pdf",
      async () => {
        const response = await scrape(
          { url: docxUrl, parsers: ["pdf"] },
          identity,
        );

        expect(response.markdown).toContain("Hello!");
      },
      scrapeTimeout,
    );

    it.concurrent(
      "accepts parsers: [] and returns the DOCX in base64",
      async () => {
        const response = await scrape(
          { url: docxUrl, formats: ["rawHtml"], parsers: [] },
          identity,
        );
        const original = Buffer.from(
          await (await fetch(docxUrl)).arrayBuffer(),
        );

        expect(response.rawHtml).toBeDefined();
        expect(Buffer.from(response.rawHtml!, "base64").equals(original)).toBe(
          true,
        );
        expect(response.metadata.contentType).toBe(docxType);
        if (TEST_PRODUCTION) {
          expect(response.metadata.creditsUsed).toBe(1);
        }
      },
      scrapeTimeout,
    );
  });
});
