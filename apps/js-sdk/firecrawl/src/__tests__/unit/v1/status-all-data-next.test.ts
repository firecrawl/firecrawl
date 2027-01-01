import { describe, test, expect, vi, afterEach } from "vitest";
import axios from "axios";
import FirecrawlApp from "../../../v1";

const API_URL = "https://api.firecrawl.dev";

const firstPage = (status: string, next: string) => ({
  success: true,
  status,
  total: 2,
  completed: status === "completed" ? 2 : 1,
  expiresAt: "2030-01-01T00:00:00Z",
  data: [{ markdown: "a" }],
  next,
});
const lastPage = () => ({ success: true, status: "completed", data: [{ markdown: "b" }] });

function mockStatus(status: string, path: string) {
  const sent: string[] = [];
  vi.spyOn(axios, "get").mockImplementation(async (url: string) => {
    sent.push(url);
    if (new URL(url).searchParams.has("skip")) return { status: 200, data: lastPage() };
    return { status: 200, data: firstPage(status, `${API_URL}${path}?skip=1`) };
  });
  return sent;
}

describe.each([
  ["checkCrawlStatus", "/v1/crawl/abc"],
  ["checkBatchScrapeStatus", "/v1/batch/scrape/abc"],
] as const)("v1 %s next URL", (method, path) => {
  const app = new FirecrawlApp({ apiKey: "fc-test", apiUrl: API_URL });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("has no next once getAllData has read every page", async () => {
    const sent = mockStatus("completed", path);

    const res: any = await app[method]("abc", true);

    expect(sent).toEqual([`${API_URL}${path}`, `${API_URL}${path}?skip=1`]);
    expect(res.data).toHaveLength(2);
    expect(res.next).toBeUndefined();
  });

  test("keeps next when getAllData is off", async () => {
    mockStatus("completed", path);

    const res: any = await app[method]("abc");

    expect(res.data).toHaveLength(1);
    expect(res.next).toBe(`${API_URL}${path}?skip=1`);
  });

  test("keeps next while the job is still running", async () => {
    const sent = mockStatus("scraping", path);

    const res: any = await app[method]("abc", true);

    expect(sent).toEqual([`${API_URL}${path}`]);
    expect(res.next).toBe(`${API_URL}${path}?skip=1`);
  });
});
