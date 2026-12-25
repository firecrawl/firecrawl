import { fetch as undiciFetch, Response as UndiciResponse } from "undici";
import {
  checkAndUpdateURLForMap,
  checkUrl,
  isSameDomain,
  isSameSubdomain,
  removeDuplicateUrls,
  resolveRedirects,
} from "./validateUrl";

vi.mock("undici", async importOriginal => {
  const actual = await importOriginal();
  if (typeof actual === "object" && actual !== null) {
    return {
      ...actual,
      fetch: vi.fn(),
    };
  }
  return { fetch: vi.fn() };
});

describe("isSameDomain", () => {
  it("should return true for a subdomain", () => {
    const result = isSameDomain("http://sub.example.com", "http://example.com");
    expect(result).toBe(true);
  });

  it("should return true for the same domain", () => {
    const result = isSameDomain("http://example.com", "http://example.com");
    expect(result).toBe(true);
  });

  it("should return false for different domains", () => {
    const result = isSameDomain("http://example.com", "http://another.com");
    expect(result).toBe(false);
  });

  it("should return true for a subdomain with different protocols", () => {
    const result = isSameDomain(
      "https://sub.example.com",
      "http://example.com",
    );
    expect(result).toBe(true);
  });

  it("should return false for invalid URLs", () => {
    const result = isSameDomain("invalid-url", "http://example.com");
    expect(result).toBe(false);
    const result2 = isSameDomain("http://example.com", "invalid-url");
    expect(result2).toBe(false);
  });

  it("should return true for a subdomain with www prefix", () => {
    const result = isSameDomain(
      "http://www.sub.example.com",
      "http://example.com",
    );
    expect(result).toBe(true);
  });

  it("should return true for the same domain with www prefix", () => {
    const result = isSameDomain(
      "http://docs.s.s.example.com",
      "http://example.com",
    );
    expect(result).toBe(true);
  });

  it("should separate registrants sharing a multi-part TLD", () => {
    expect(
      isSameDomain("https://a.example.co.uk", "https://b.other.co.uk"),
    ).toBe(false);
    expect(
      isSameDomain("https://a.first.github.io", "https://b.second.github.io"),
    ).toBe(false);
  });

  it("should treat multi-part TLD subdomains as the same domain", () => {
    expect(
      isSameDomain("https://docs.example.co.uk", "https://example.co.uk"),
    ).toBe(true);
    expect(
      isSameDomain("https://www.docs.example.co.uk", "https://example.co.uk"),
    ).toBe(true);
  });

  it("should compare IP literals in full", () => {
    expect(isSameDomain("http://127.0.0.1", "http://10.0.0.1")).toBe(false);
    expect(isSameDomain("http://127.0.0.1:80", "http://127.0.0.1:81")).toBe(
      true,
    );
  });
});

describe("isSameSubdomain", () => {
  it("should return false for a subdomain", () => {
    const result = isSameSubdomain(
      "http://example.com",
      "http://docs.example.com",
    );
    expect(result).toBe(false);
  });

  it("should return true for the same subdomain", () => {
    const result = isSameSubdomain(
      "http://docs.example.com",
      "http://docs.example.com",
    );
    expect(result).toBe(true);
  });

  it("should return false for different subdomains", () => {
    const result = isSameSubdomain(
      "http://docs.example.com",
      "http://blog.example.com",
    );
    expect(result).toBe(false);
  });

  it("should return false for different domains", () => {
    const result = isSameSubdomain("http://example.com", "http://another.com");
    expect(result).toBe(false);
  });

  it("should return false for invalid URLs", () => {
    const result = isSameSubdomain("invalid-url", "http://example.com");
    expect(result).toBe(false);
    const result2 = isSameSubdomain("http://example.com", "invalid-url");
    expect(result2).toBe(false);
  });

  it("should return true for the same subdomain with different protocols", () => {
    const result = isSameSubdomain(
      "https://docs.example.com",
      "http://docs.example.com",
    );
    expect(result).toBe(true);
  });

  it("should return true for the same subdomain with www prefix", () => {
    const result = isSameSubdomain(
      "http://www.docs.example.com",
      "http://docs.example.com",
    );
    expect(result).toBe(true);
  });

  it("should return false for a subdomain with www prefix and different subdomain", () => {
    const result = isSameSubdomain(
      "http://www.docs.example.com",
      "http://blog.example.com",
    );
    expect(result).toBe(false);
  });

  it("should handle multi-part TLDs", () => {
    expect(
      isSameSubdomain("https://docs.example.co.uk", "https://docs.example.co.uk"),
    ).toBe(true);
    expect(
      isSameSubdomain("https://docs.example.co.uk", "https://blog.example.co.uk"),
    ).toBe(false);
    expect(
      isSameSubdomain("https://docs.example.co.uk", "https://example.co.uk"),
    ).toBe(false);
  });

  it("should ignore a trailing root dot on fully qualified hostnames", () => {
    expect(
      isSameSubdomain("https://docs.example.co.uk.", "https://docs.example.co.uk"),
    ).toBe(true);
    expect(
      isSameSubdomain("https://docs.example.co.uk.", "https://blog.example.co.uk"),
    ).toBe(false);
  });

  it("should compare IP literals in full", () => {
    expect(isSameSubdomain("http://127.0.0.1", "http://10.0.0.1")).toBe(false);
    expect(isSameSubdomain("http://127.0.0.1", "http://127.0.0.1")).toBe(true);
  });
});

describe("checkAndUpdateURLForMap", () => {
  it("strips hash fragments and trailing slashes", () => {
    const result = checkAndUpdateURLForMap(
      "https://example.com/advanced/datetime/#other-databases",
    );
    expect(result.url).toBe("https://example.com/advanced/datetime");
    expect(result.urlObj.hash).toBe("");
  });

  it("strips hash fragments and trailing slash before query params when ignoreQueryParameters is false", () => {
    const result = checkAndUpdateURLForMap(
      "https://example.com/page/?a=1#section",
      false,
    );
    expect(result.url).toBe("https://example.com/page?a=1");
    expect(result.urlObj.search).toBe("?a=1");
    expect(result.urlObj.hash).toBe("");
  });

  it("strips hash fragments, query params, and trailing slash when ignoreQueryParameters is true", () => {
    const result = checkAndUpdateURLForMap(
      "https://example.com/page/?a=1#section",
      true,
    );
    expect(result.url).toBe("https://example.com/page");
    expect(result.urlObj.search).toBe("");
    expect(result.urlObj.hash).toBe("");
  });
});

describe("removeDuplicateUrls", () => {
  it("should remove duplicate URLs with different protocols", () => {
    const urls = [
      "http://example.com",
      "https://example.com",
      "http://www.example.com",
      "https://www.example.com",
    ];
    const result = removeDuplicateUrls(urls);
    expect(result).toEqual(["https://example.com"]);
  });

  it("should keep URLs with different paths and query params", () => {
    const urls = [
      "https://example.com/page1",
      "https://example.com/page2",
      "https://example.com/page1?param=1",
    ];
    const result = removeDuplicateUrls(urls);
    expect(result).toEqual([
      "https://example.com/page1",
      "https://example.com/page2",
      "https://example.com/page1?param=1",
    ]);
  });

  it("should deduplicate URLs differing only by hash fragment and strip hashes", () => {
    expect(
      removeDuplicateUrls([
        "https://example.com/page1",
        "https://example.com/page1#section1",
      ]),
    ).toEqual(["https://example.com/page1"]);

    expect(
      removeDuplicateUrls([
        "http://example.com/page1",
        "https://example.com/page1#section1",
      ]),
    ).toEqual(["https://example.com/page1"]);
  });

  it("should keep URLs on different ports distinct", () => {
    expect(
      removeDuplicateUrls([
        "https://example.com:8080/page1#a",
        "https://example.com:8443/page1#b",
      ]),
    ).toEqual([
      "https://example.com:8080/page1",
      "https://example.com:8443/page1",
    ]);
  });

  it("should prefer https over http", () => {
    const urls = ["http://example.com", "https://example.com"];
    const result = removeDuplicateUrls(urls);
    expect(result).toEqual(["https://example.com"]);
  });

  it("should prefer non-www over www", () => {
    const urls = ["https://www.example.com", "https://example.com"];
    const result = removeDuplicateUrls(urls);
    expect(result).toEqual(["https://example.com"]);
  });

  it("should handle empty input", () => {
    const urls: Array<string> = [];
    const result = removeDuplicateUrls(urls);
    expect(result).toEqual([]);
  });

  it("should handle URLs with different cases", () => {
    const urls = ["https://EXAMPLE.com", "https://example.com"];
    const result = removeDuplicateUrls(urls);
    expect(result).toEqual(["https://EXAMPLE.com"]);
  });

  it("should handle URLs with trailing slashes", () => {
    const urls = ["https://example.com", "https://example.com/"];
    const result = removeDuplicateUrls(urls);
    expect(result).toEqual(["https://example.com"]);
  });
});

describe("resolveRedirects", () => {
  beforeEach(() => {
    vi.mocked(undiciFetch).mockReset();
  });

  it("should read the redirect target from the mock when one is given", async () => {
    await expect(
      resolveRedirects("http://firecrawl.com", undefined, "map-redirect"),
    ).resolves.toBe("https://www.firecrawl.dev/");
    expect(undiciFetch).not.toHaveBeenCalled();
  });

  it("should make the request when the mock has no entry for the URL", async () => {
    const mockResponse = new UndiciResponse();
    Object.defineProperty(mockResponse, "url", {
      value: "https://www.example.org/",
    });
    vi.mocked(undiciFetch).mockResolvedValueOnce(mockResponse);

    await expect(
      resolveRedirects("http://example.com", undefined, "map-redirect"),
    ).resolves.toBe("https://www.example.org/");
    expect(undiciFetch).toHaveBeenCalledTimes(1);
  });
});

describe("checkUrl", () => {
  it("rejects double-scheme URLs", () => {
    expect(() => checkUrl("http://http://example.com")).toThrow(
      "Invalid URL. Invalid protocol.",
    );
    expect(() => checkUrl("http:///http://example.com")).toThrow(
      "Invalid URL. Invalid protocol.",
    );
  });

  it("accepts single-label hosts with ports and IPv6 literals", () => {
    expect(checkUrl("http://localhost:3000/path")).toBe(
      "http://localhost:3000/path",
    );
    expect(checkUrl("https://[2606:4700:4700::1111]/")).toBe(
      "https://[2606:4700:4700::1111]/",
    );
    expect(checkUrl("https://example.com/path?next=https://other.com")).toBe(
      "https://example.com/path?next=https://other.com",
    );
  });
});
