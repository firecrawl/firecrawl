import { describe, test, expect } from "vitest";
import axios, { type AxiosAdapter } from "axios";
import { FirecrawlClient } from "../../../v2/client";
import type { VideoFormat } from "../../../v2/types";

const API_URL = "https://api.firecrawl.dev";

function makeClient() {
  const client = new FirecrawlClient({ apiKey: "fc-test", apiUrl: API_URL });
  const sent: unknown[] = [];
  const adapter: AxiosAdapter = async config => {
    sent.push(JSON.parse(config.data));
    return {
      data: { success: true, data: { video: "https://storage.example/video.mp4" } },
      status: 200,
      statusText: "OK",
      headers: {},
      config,
    };
  };
  (client as any).http.instance.defaults.adapter = adapter;
  return { client, sent };
}

describe("v2 video format", () => {
  test("sends maxResolution on the video format object", async () => {
    const { client, sent } = makeClient();
    const video: VideoFormat = { type: "video", maxResolution: "480p" };
    await client.scrape("https://www.youtube.com/watch?v=abc", { formats: [video] });

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: "https://www.youtube.com/watch?v=abc",
      formats: [{ type: "video", maxResolution: "480p" }],
    });
  });

  test("omits maxResolution when no cap is set", async () => {
    const { client, sent } = makeClient();
    await client.scrape("https://www.youtube.com/watch?v=abc", { formats: [{ type: "video" }] });

    expect((sent[0] as { formats: unknown[] }).formats).toEqual([{ type: "video" }]);
  });

  test("rejects presets outside the allowed list at compile time", () => {
    // @ts-expect-error 500p is not a supported preset
    const invalid: VideoFormat = { type: "video", maxResolution: "500p" };
    expect(invalid.type).toBe("video");
  });
});
