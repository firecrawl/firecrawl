import { config } from "../../../config";
import type { Identity } from "./lib";
import { idmux, scrape, scrapeTimeout, TEST_API_URL } from "./lib";
import request from "./lib";

if (
  process.env.OUTBOUND_SECURITY_TEST_REQUIRED === "true" &&
  config.ALLOW_LOCAL_WEBHOOKS === true
) {
  throw new Error("Outbound security snips require ALLOW_LOCAL_WEBHOOKS=false");
}

// The local-network override deliberately changes the expected policy.
describe.skipIf(config.ALLOW_LOCAL_WEBHOOKS === true)(
  "outbound URL validation",
  () => {
    let identity: Identity;
    beforeAll(async () => {
      identity = await idmux({
        name: "outbound-url",
        concurrency: 10,
        credits: 1000,
      });
    });

    it(
      "allows a public scrape",
      async () => {
        const document = await scrape(
          { url: "https://example.com", formats: ["markdown"] },
          identity,
        );
        expect(document.markdown).toContain("Example Domain");
      },
      scrapeTimeout,
    );

    it.each(
      [
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.1",
        "http://2130706433",
        "http://0x7f.1",
        "http://0251.0376.0251.0376",
        "http://[::1]",
        "http://[::ffff:a9fe:a9fe]",
        "http://metadata.google.internal/computeMetadata/v1/",
        "http://kubernetes.default.svc",
      ].flatMap(url => [
        ["scrape", url, { url }],
        [
          "crawl webhook",
          url,
          { url: "https://example.com", webhook: { url } },
        ],
      ]),
    )(
      "%s rejects %s",
      async (endpoint, _url, body) => {
        const response = await request(TEST_API_URL)
          .post(endpoint === "scrape" ? "/v2/scrape" : "/v2/crawl")
          .set("Authorization", `Bearer ${identity.apiKey}`)
          .send(body);
        expect(response.statusCode).toBe(400);
        expect(response.body.success).toBe(false);
        expect(JSON.stringify(response.body.details)).toMatch(/public address/);
      },
      scrapeTimeout,
    );

    it.each([
      "http://localtest.me",
      "http://169.254.169.254.nip.io/latest/meta-data/",
      "http://127.0.0.1.sslip.io",
    ])(
      "rejects DNS-resolved %s before dispatching to an engine",
      async url => {
        const response = await request(TEST_API_URL)
          .post("/v2/scrape")
          .set("Authorization", `Bearer ${identity.apiKey}`)
          .send({ url });
        expect(response.statusCode).toBe(403);
        expect(response.body.code).toBe("SCRAPE_UNSAFE_DESTINATION");
        expect(response.body.success).toBe(false);
      },
      scrapeTimeout,
    );
  },
);
