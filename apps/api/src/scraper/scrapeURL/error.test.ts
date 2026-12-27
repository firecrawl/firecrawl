import { SiteError } from "./error";

describe("SiteError message", () => {
  it("does not blame Firecrawl's proxy for a failed tunnel", () => {
    const error = new SiteError("ERR_TUNNEL_CONNECTION_FAILED");
    expect(error.message).not.toContain("internal Firecrawl proxy error");
    expect(error.message).not.toContain("internal proxy error");
    expect(error.message).toContain("refusing the connection");
    expect(error.isProxyError).toBe(true);
  });

  it("still reports a failed proxy connection as Firecrawl's", () => {
    const error = new SiteError("ERR_PROXY_CONNECTION_FAILED");
    expect(error.message).toContain("internal Firecrawl proxy error");
    expect(error.isProxyError).toBe(true);
  });

  it("keeps the generic follow-up for other site errors", () => {
    const error = new SiteError("ERR_CONNECTION_CLOSED");
    expect(error.message).toContain(
      "Please verify the URL is correct and the website is accessible.",
    );
    expect(error.isProxyError).toBe(false);
  });
});
