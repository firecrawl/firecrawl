/**
 * E2E tests for v2 extract after the 2026-12-10 sunset.
 */
import Firecrawl from "../../../index";
import { config } from "dotenv";
import { getIdentity, getApiUrl } from "./utils/idmux";
import { testTimeoutMs, withRateLimitRetry } from "./utils/rateLimit";
import { describe, test, expect, beforeAll } from "vitest";

config();

const API_URL = getApiUrl();
let client: Firecrawl;

beforeAll(async () => {
  const { apiKey } = await getIdentity({ name: "js-e2e-extract" });
  client = withRateLimitRetry(new Firecrawl({ apiKey, apiUrl: API_URL }));
});

describe("v2.extract e2e", () => {
  test(
    "startExtract surfaces 410 ENDPOINT_REMOVED after the extract sunset",
    async () => {
      await expect(
        client.startExtract({
          urls: ["https://docs.firecrawl.dev"],
          prompt: "Extract the main page title",
        }),
      ).rejects.toMatchObject({
        status: 410,
        code: "ENDPOINT_REMOVED",
      });
    },
    testTimeoutMs(30_000),
  );
});
