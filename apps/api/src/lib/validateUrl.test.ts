import { fetch as undiciFetch, Response as UndiciResponse } from "undici";
import { InsecureConnectionError } from "../scraper/scrapeURL/engines/utils/safeFetch";
import {
  checkAndUpdateURLForMap,
  checkUrl,
  isSameDomain,
  isSameRegistrableDomain,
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

  it("should compare registrable domains, not just the last two labels", () => {
    expect(
      isSameDomain("http://shop.example.co.uk", "http://shop.another.co.uk"),
    ).toBe(false);
    expect(
      isSameDomain("http://docs.example.co.uk", "http://example.co.uk"),
    ).toBe(true);
    expect(isSameDomain("https://a.vercel.app", "https://b.vercel.app")).toBe(
      false,
    );
    expect(isSameDomain("http://www.localhost", "http://localhost")).toBe(true);
    expect(isSameDomain("http://127.0.0.1", "http://127.0.0.2")).toBe(false);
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

  it("follows standard 3xx cross-host redirects regardless of path or final status", async () => {
    for (const [status, location, finalStatus] of [
      [301, "https://docs.new-host.example/v2/guide/", 200],
      [302, "https://docs.polars.io/en/home", 200],
      [303, "https://docs.polars.io/user-guide/", 403],
      [307, "https://docs.polars.io/user-guide/transformations/", 200],
      [308, "https://docs.new-host.example/auth/overview", 200],
    ] as const) {
      vi.mocked(undiciFetch).mockReset();
      vi.mocked(undiciFetch)
        .mockResolvedValueOnce(
          new UndiciResponse(null, {
            status,
            headers: { location },
          }),
        )
        .mockResolvedValueOnce(
          new UndiciResponse(null, { status: finalStatus }),
        );

      await expect(
        resolveRedirects("https://docs.old-host.example/guide/"),
      ).resolves.toBe(location);
      expect(undiciFetch).toHaveBeenCalledTimes(2);
      expect(undiciFetch).toHaveBeenNthCalledWith(
        2,
        location,
        expect.objectContaining({ method: "HEAD", redirect: "manual" }),
      );
    }
  });

  it("falls back from HEAD 405 or 501 to GET and follows redirects", async () => {
    for (const headStatus of [405, 501]) {
      vi.mocked(undiciFetch).mockReset();
      vi.mocked(undiciFetch)
        .mockResolvedValueOnce(new UndiciResponse(null, { status: headStatus }))
        .mockResolvedValueOnce(
          new UndiciResponse(null, {
            status: 301,
            headers: { location: "https://docs.polars.io/user-guide/" },
          }),
        )
        .mockResolvedValueOnce(new UndiciResponse("ok", { status: 200 }));

      await expect(
        resolveRedirects("https://docs.pola.rs/user-guide/"),
      ).resolves.toBe("https://docs.polars.io/user-guide/");
      expect(undiciFetch).toHaveBeenCalledTimes(3);
      expect(undiciFetch).toHaveBeenNthCalledWith(
        1,
        "https://docs.pola.rs/user-guide/",
        expect.objectContaining({ method: "HEAD" }),
      );
      expect(undiciFetch).toHaveBeenNthCalledWith(
        2,
        "https://docs.pola.rs/user-guide/",
        expect.objectContaining({ method: "GET" }),
      );
      expect(undiciFetch).toHaveBeenNthCalledWith(
        3,
        "https://docs.polars.io/user-guide/",
        expect.objectContaining({ method: "GET", redirect: "manual" }),
      );
    }
  });

  it("blocks redirects to private, loopback, metadata, credentialed, or non-http targets", async () => {
    const unsafeLocations = [
      "http://127.0.0.1/admin",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/secret",
      "http://[::ffff:127.0.0.1]/secret",
      "http://localhost:8080/internal",
      "http://metadata.google.internal/computeMetadata/v1/",
      "https://user:pass@other.example/docs/",
      "file:///etc/passwd",
    ];

    for (const location of unsafeLocations) {
      vi.mocked(undiciFetch).mockReset();
      vi.mocked(undiciFetch).mockResolvedValueOnce(
        new UndiciResponse(null, {
          status: 301,
          headers: { location },
        }),
      );

      await expect(
        resolveRedirects("https://public.example/docs/"),
      ).resolves.toBe("https://public.example/docs/");
      expect(undiciFetch).toHaveBeenCalledTimes(1);
    }
  });

  it("keeps non-redirecting URLs to a single HEAD request", async () => {
    vi.mocked(undiciFetch).mockResolvedValueOnce(
      new UndiciResponse(null, { status: 200 }),
    );

    await expect(
      resolveRedirects("https://stable.example/docs/"),
    ).resolves.toBe("https://stable.example/docs/");
    expect(undiciFetch).toHaveBeenCalledTimes(1);
    expect(undiciFetch).toHaveBeenCalledWith(
      "https://stable.example/docs/",
      expect.objectContaining({ method: "HEAD" }),
    );
  });

  it("follows multi-hop scheme upgrade plus cross-domain redirect", async () => {
    vi.mocked(undiciFetch)
      .mockResolvedValueOnce(
        new UndiciResponse(null, {
          status: 301,
          headers: {
            location: "https://docs.pola.rs/user-guide/transformations/",
          },
        }),
      )
      .mockResolvedValueOnce(
        new UndiciResponse(null, {
          status: 302,
          headers: {
            location: "https://docs.polars.io/user-guide/transformations/",
          },
        }),
      )
      .mockResolvedValueOnce(new UndiciResponse(null, { status: 200 }));

    await expect(
      resolveRedirects("http://docs.pola.rs/user-guide/transformations/"),
    ).resolves.toBe("https://docs.polars.io/user-guide/transformations/");
    expect(undiciFetch).toHaveBeenCalledTimes(3);
    expect(undiciFetch).toHaveBeenNthCalledWith(
      3,
      "https://docs.polars.io/user-guide/transformations/",
      expect.objectContaining({ method: "HEAD", redirect: "manual" }),
    );
  });

  it("stops on redirect loops, hop-limit exhaustion, InsecureConnectionError, and non-http inputs", async () => {
    vi.mocked(undiciFetch)
      .mockResolvedValueOnce(
        new UndiciResponse(null, {
          status: 301,
          headers: { location: "https://b.example/docs/" },
        }),
      )
      .mockResolvedValueOnce(
        new UndiciResponse(null, {
          status: 301,
          headers: { location: "https://a.example/docs/" },
        }),
      );
    await expect(resolveRedirects("https://a.example/docs/")).resolves.toBe(
      "https://a.example/docs/",
    );
    expect(undiciFetch).toHaveBeenCalledTimes(2);

    vi.mocked(undiciFetch).mockReset();
    for (let i = 0; i < 12; i++) {
      vi.mocked(undiciFetch).mockResolvedValueOnce(
        new UndiciResponse(null, {
          status: 301,
          headers: { location: `https://hop-${i + 1}.example/docs/` },
        }),
      );
    }
    await expect(resolveRedirects("https://hop-0.example/docs/")).resolves.toBe(
      "https://hop-0.example/docs/",
    );
    expect(undiciFetch).toHaveBeenCalledTimes(11);
    expect(undiciFetch).toHaveBeenNthCalledWith(
      11,
      "https://hop-10.example/docs/",
      expect.objectContaining({ method: "HEAD", redirect: "manual" }),
    );

    vi.mocked(undiciFetch).mockReset();
    vi.mocked(undiciFetch).mockRejectedValueOnce(
      Object.assign(new TypeError("fetch failed"), {
        cause: new InsecureConnectionError(),
      }),
    );
    await expect(
      resolveRedirects("https://rebinding.example/docs/"),
    ).resolves.toBe("https://rebinding.example/docs/");
    expect(undiciFetch).toHaveBeenCalledTimes(1);

    vi.mocked(undiciFetch).mockReset();
    await expect(resolveRedirects("file:///etc/passwd")).resolves.toBe(
      "file:///etc/passwd",
    );
    expect(undiciFetch).not.toHaveBeenCalled();
  });
});

describe("isSameRegistrableDomain", () => {
  it("distinguishes multi-part public-suffix domains while grouping subdomains", () => {
    expect(
      isSameRegistrableDomain("https://foo.co.uk/docs/", "https://bar.co.uk/"),
    ).toBe(false);
    expect(
      isSameRegistrableDomain(
        "https://docs.foo.co.uk/guide/",
        "https://foo.co.uk/",
      ),
    ).toBe(true);
    expect(
      isSameRegistrableDomain(
        "https://docs.pola.rs/user-guide/",
        "https://docs.polars.io/user-guide/",
      ),
    ).toBe(false);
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
