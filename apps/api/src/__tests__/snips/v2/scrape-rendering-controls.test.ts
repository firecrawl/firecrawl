import {
  ALLOW_TEST_SUITE_WEBSITE,
  describeIf,
  HAS_PLAYWRIGHT,
  TEST_PRODUCTION,
  TEST_SELF_HOST,
  TEST_SUITE_WEBSITE,
} from "../lib";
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
      "rejects empty and numeric-string waitFor selectors",
      async () => {
        const emptyResponse = await scrapeRaw(
          {
            url: "https://example.com",
            waitFor: "   ",
          },
          identity,
        );
        expect(emptyResponse.status).toBe(400);
        expect(emptyResponse.body.success).toBe(false);

        const numericStringResponse = await scrapeRaw(
          {
            url: "https://example.com",
            waitFor: "2000",
          },
          identity,
        );
        expect(numericStringResponse.status).toBe(400);
        expect(numericStringResponse.body.success).toBe(false);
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

  describeIf(ALLOW_TEST_SUITE_WEBSITE)(
    "fixture rendering and frame filtering",
    () => {
      const fixtureUrl = `${TEST_SUITE_WEBSITE}/rendering-controls.html`;

      test(
        "includeFrames controls whether content and ad iframes appear in captured HTML/markdown",
        async () => {
          const allFrames = await scrape(
            {
              url: fixtureUrl,
              formats: ["html", "markdown"],
              onlyMainContent: false,
              includeFrames: true,
            },
            identity,
          );
          expect(allFrames.html).toContain("Content Frame Sentinel");
          expect(allFrames.html).toContain("Sponsored Ad Sentinel");
          expect(allFrames.markdown).toContain("Content Frame Sentinel");
          expect(allFrames.markdown).toContain("Sponsored Ad Sentinel");

          const autoFrames = await scrape(
            {
              url: fixtureUrl,
              formats: ["html", "markdown"],
              onlyMainContent: false,
              includeFrames: "auto",
            },
            identity,
          );
          expect(autoFrames.html).toContain("Content Frame Sentinel");
          expect(autoFrames.html).not.toContain("Sponsored Ad Sentinel");
          expect(autoFrames.markdown).toContain("Content Frame Sentinel");
          expect(autoFrames.markdown).not.toContain("Sponsored Ad Sentinel");

          const noFrames = await scrape(
            {
              url: fixtureUrl,
              formats: ["html", "markdown"],
              onlyMainContent: false,
              includeFrames: false,
            },
            identity,
          );
          expect(noFrames.html).toContain("Rendering Controls Fixture");
          expect(noFrames.html).not.toContain("Content Frame Sentinel");
          expect(noFrames.html).not.toContain("Sponsored Ad Sentinel");
          expect(noFrames.markdown).toContain("Rendering Controls Fixture");
          expect(noFrames.markdown).not.toContain("Content Frame Sentinel");
          expect(noFrames.markdown).not.toContain("Sponsored Ad Sentinel");
        },
        scrapeTimeout,
      );

      describeIf(TEST_SELF_HOST)("self-hosted graceful degradation", () => {
        test(
          "degrades gracefully without NoEnginesLeftError when browser-only rendering options are set on self-hosted",
          async () => {
            const data = await scrape(
              {
                url: fixtureUrl,
                formats: ["markdown"],
                viewport: { width: 1024, height: 768 },
                colorScheme: "dark",
                dismissCookies: true,
                dismissPopups: true,
              },
              identity,
            );

            expect(data.markdown).toContain("Rendering Controls Fixture");
          },
          scrapeTimeout,
        );
      });

      describeIf(TEST_PRODUCTION || HAS_PLAYWRIGHT)("selector waitFor", () => {
        test(
          "waits for a delayed CSS selector",
          async () => {
            const data = await scrape(
              {
                url: fixtureUrl,
                formats: ["html", "markdown"],
                waitFor: "#delayed-ready",
              },
              identity,
            );

            expect(data.html).toContain("Delayed Selector Ready");
            expect(data.markdown).toContain("Delayed Selector Ready");
          },
          scrapeTimeout,
        );
      });
    },
  );
});
