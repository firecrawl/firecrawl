import { describeIf, TEST_PRODUCTION } from "../lib";
import type { Identity } from "./lib";
import { idmux, scrapeTimeout, scrape, scrapeRaw } from "./lib";

describe("V2 Scrape Screenshot Options", () => {
  let identity: Identity;

  beforeAll(async () => {
    identity = await idmux({
      name: "v2-scrape-screenshot-options",
      concurrency: 100,
      credits: 1_000_000,
    });
  }, 10_000);

  describe("Validation failure paths", () => {
    test(
      "rejects combining selector with fullPage: true",
      async () => {
        const response = await scrapeRaw(
          {
            url: "https://example.com",
            formats: [
              {
                type: "screenshot",
                fullPage: true,
                selector: "h1",
              },
            ],
          },
          identity,
        );

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
      },
      scrapeTimeout,
    );

    test(
      "rejects combining clip with fullPage: true",
      async () => {
        const response = await scrapeRaw(
          {
            url: "https://example.com",
            formats: [
              {
                type: "screenshot",
                fullPage: true,
                clip: { x: 0, y: 0, width: 300, height: 200 },
              },
            ],
          },
          identity,
        );

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
      },
      scrapeTimeout,
    );

    test(
      "rejects combining selector with clip",
      async () => {
        const response = await scrapeRaw(
          {
            url: "https://example.com",
            formats: [
              {
                type: "screenshot",
                selector: "h1",
                clip: { x: 0, y: 0, width: 300, height: 200 },
              },
            ],
          },
          identity,
        );

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
      },
      scrapeTimeout,
    );

    test(
      "rejects clip area exceeding 40 MP cap",
      async () => {
        const response = await scrapeRaw(
          {
            url: "https://example.com",
            formats: [
              {
                type: "screenshot",
                clip: { x: 0, y: 0, width: 10_000, height: 5000 },
              },
            ],
          },
          identity,
        );

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
      },
      scrapeTimeout,
    );

    test(
      "rejects invalid screenshot output format",
      async () => {
        const response = await scrapeRaw(
          {
            url: "https://example.com",
            formats: [
              {
                type: "screenshot",
                format: "bmp",
              },
            ],
          },
          identity,
        );

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
      },
      scrapeTimeout,
    );
  });

  describeIf(TEST_PRODUCTION)(
    "Live capture happy and action-error paths",
    () => {
      test(
        "captures a single visible element by selector in webp format",
        async () => {
          const data = await scrape(
            {
              url: "https://example.com",
              formats: [
                {
                  type: "screenshot",
                  selector: "h1",
                  format: "webp",
                  quality: 80,
                  settleAnimations: false,
                },
              ],
            },
            identity,
          );

          expect(data.screenshot).toBeDefined();
          expect(data.screenshot).toContain(".webp");
        },
        scrapeTimeout,
      );

      test(
        "captures a clipped region in jpeg format",
        async () => {
          const data = await scrape(
            {
              url: "https://example.com",
              formats: [
                {
                  type: "screenshot",
                  clip: { x: 0, y: 0, width: 400, height: 200 },
                  format: "jpeg",
                  quality: 85,
                },
              ],
            },
            identity,
          );

          expect(data.screenshot).toBeDefined();
          expect(data.screenshot).toContain(".jpeg");
        },
        scrapeTimeout,
      );

      test(
        "returns an error when screenshot selector matches no element",
        async () => {
          const response = await scrapeRaw(
            {
              url: "https://example.com",
              formats: [
                {
                  type: "screenshot",
                  selector: "#does-not-exist-on-example-dot-com",
                },
              ],
            },
            identity,
          );

          expect(response.status).toBeGreaterThanOrEqual(400);
          expect(response.body.success).toBe(false);
        },
        scrapeTimeout,
      );

      test(
        "captures element and clipped region via screenshot actions",
        async () => {
          const data = await scrape(
            {
              url: "https://example.com",
              actions: [
                {
                  type: "screenshot",
                  selector: "h1",
                  format: "webp",
                  quality: 80,
                  settleAnimations: false,
                },
                {
                  type: "screenshot",
                  clip: { x: 0, y: 0, width: 320, height: 180 },
                  format: "jpeg",
                  quality: 85,
                },
              ],
            },
            identity,
          );

          expect(data.actions?.screenshots).toBeDefined();
          expect(data.actions?.screenshots).toHaveLength(2);
          expect(data.actions?.screenshots?.[0]).toContain(".webp");
          expect(data.actions?.screenshots?.[1]).toContain(".jpeg");
        },
        scrapeTimeout,
      );

      test(
        "returns an error when screenshot action selector matches no element",
        async () => {
          const response = await scrapeRaw(
            {
              url: "https://example.com",
              actions: [
                {
                  type: "screenshot",
                  selector: "#does-not-exist-on-example-dot-com",
                },
              ],
            },
            identity,
          );

          expect(response.status).toBeGreaterThanOrEqual(400);
          expect(response.body.success).toBe(false);
        },
        scrapeTimeout,
      );
    },
  );
});
