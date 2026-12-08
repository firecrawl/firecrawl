import { fetch as undiciFetch, Response as UndiciResponse } from "undici";
import {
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
});

describe("isSameDomain with multi-part public suffixes", () => {
  it("should return false for different domains under the same multi-part suffix", () => {
    expect(
      isSameDomain("https://example.co.uk", "https://attacker.co.uk"),
    ).toBe(false);
    expect(
      isSameDomain("https://shop.example.com.au", "https://other.com.au"),
    ).toBe(false);
  });

  it("should return true for a subdomain under a multi-part suffix", () => {
    expect(
      isSameDomain("https://blog.example.co.uk", "https://www.example.co.uk"),
    ).toBe(true);
  });

  it("should return false for different sites on a hosting suffix", () => {
    expect(
      isSameDomain("https://alice.github.io", "https://bob.github.io"),
    ).toBe(false);
  });

  it("should compare IP addresses and localhost as whole hosts", () => {
    expect(isSameDomain("http://10.0.1.1", "http://192.168.1.1")).toBe(false);
    expect(isSameDomain("http://10.0.1.1/a", "http://10.0.1.1/b")).toBe(true);
    expect(isSameDomain("http://localhost:3000", "http://localhost")).toBe(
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

  it("should keep URLs with different paths", () => {
    const urls = [
      "https://example.com/page1",
      "https://example.com/page2",
      "https://example.com/page1?param=1",
      "https://example.com/page1#section1",
    ];
    const result = removeDuplicateUrls(urls);
    expect(result).toEqual([
      "https://example.com/page1",
      "https://example.com/page2",
      "https://example.com/page1?param=1",
      "https://example.com/page1#section1",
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

describe("isSameSubdomain with multi-part public suffixes", () => {
  it("should return false for a subdomain and the root domain", () => {
    expect(
      isSameSubdomain("https://sub.example.co.uk", "https://example.co.uk"),
    ).toBe(false);
  });

  it("should return true for the same subdomain", () => {
    expect(
      isSameSubdomain(
        "https://sub.example.co.uk",
        "https://www.sub.example.co.uk",
      ),
    ).toBe(true);
  });
});
