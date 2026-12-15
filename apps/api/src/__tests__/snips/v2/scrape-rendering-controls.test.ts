import { describeIf, TEST_PRODUCTION } from "../lib";
import type { Identity } from "./lib";
import { idmux, scrapeTimeout, scrape, scrapeRaw } from "./lib";

describe("V2 Scrape Rendering Controls", () => {
  let identity: Identity;

  beforeAll(async () => {
    identity = await idmux({
      name: "v2-scrape-rendering-controls",
      concurrency: 100,
      credits: 1_000_000,
    });
  }, 10_000);

  describe("validation", () => {
    test(
      "rejects out-of-range top-level viewport dimensions",
      async () => {
        const response = await scrapeRaw(
          {
            url: "https://example.com",
            viewport: { width: 100, height: 720 },
          },
          identity,
        );

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
      },
      scrapeTimeout,
    );

    test(
      "rejects invalid colorScheme",
      async () => {
        const response = await scrapeRaw(
          {
            url: "https://example.com",
            colorScheme: "sepia",
          },
          identity,
        );

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
      },
      scrapeTimeout,
    );

    test(
      "rejects empty waitFor selector string",
      async () => {
        const response = await scrapeRaw(
          {
            url: "https://example.com",
            waitFor: "   ",
          },
          identity,
        );

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
      },
      scrapeTimeout,
    );

    test(
      "rejects invalid includeFrames value",
      async () => {
        const response = await scrapeRaw(
          {
            url: "https://example.com",
            includeFrames: "all",
          },
          identity,
        );

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
      },
      scrapeTimeout,
    );
  });

  describeIf(!process.env.TEST_SUITE_SELF_HOSTED && TEST_PRODUCTION)(
    "fire-engine execution",
    () => {
      test(
        "scrapes with top-level viewport, colorScheme, selector waitFor, overlay dismissal, and includeFrames",
        async () => {
          const data = await scrape(
            {
              url: "https://example.com",
              formats: ["markdown", "html"],
              viewport: { width: 1024, height: 768 },
              colorScheme: "dark",
              waitFor: "h1",
              dismissCookies: true,
              dismissPopups: true,
              includeFrames: "auto",
            },
            identity,
          );

          expect(data.markdown).toContain("Example Domain");
          expect(data.html).toContain("Example Domain");
        },
        scrapeTimeout,
      );

      test(
        "supports includeFrames: false",
        async () => {
          const data = await scrape(
            {
              url: "https://example.com",
              formats: ["html"],
              includeFrames: false,
            },
            identity,
          );

          expect(data.html).toContain("Example Domain");
        },
        scrapeTimeout,
      );
    },
  );
});
