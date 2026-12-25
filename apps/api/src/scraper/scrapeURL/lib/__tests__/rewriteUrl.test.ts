import { rewriteUrl } from "../rewriteUrl";

describe("rewriteUrl", () => {
  describe("Google Docs", () => {
    it("should rewrite regular Google Docs URLs to HTML export", () => {
      const url =
        "https://docs.google.com/document/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/edit";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/document/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/export?format=html",
      );
    });

    it("should rewrite Google Docs URLs with query params", () => {
      const url =
        "https://docs.google.com/document/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/edit?usp=sharing";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/document/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/export?format=html",
      );
    });

    it("should NOT rewrite published Google Docs URLs (/d/e/)", () => {
      const url =
        "https://docs.google.com/document/d/e/2PACX-1vTZQI1NBJsuR-LUPEcN5NyUpdfXeS9ECHx5SrtJwpBa1J0nbYkoFqP1mE-1m43ixRaGuaxnT6fnHG1h/pub";
      expect(rewriteUrl(url)).toBeUndefined();
    });

    it("should NOT rewrite published Google Docs URLs with query params", () => {
      const url =
        "https://docs.google.com/document/d/e/2PACX-1vTZQI1NBJsuR-LUPEcN5NyUpdfXeS9ECHx5SrtJwpBa1J0nbYkoFqP1mE-1m43ixRaGuaxnT6fnHG1h/pub?embedded=true";
      expect(rewriteUrl(url)).toBeUndefined();
    });

    it("should handle http:// URLs", () => {
      const url =
        "http://docs.google.com/document/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/edit";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/document/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/export?format=html",
      );
    });
  });

  describe("Google Presentations", () => {
    it("should rewrite regular Google Slides URLs to HTML export", () => {
      const url =
        "https://docs.google.com/presentation/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/presentation/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/export?format=html",
      );
    });

    it("should NOT rewrite published Google Slides URLs (/d/e/)", () => {
      const url =
        "https://docs.google.com/presentation/d/e/2PACX-1vSomePublishId/pub";
      expect(rewriteUrl(url)).toBeUndefined();
    });
  });

  describe("Google Sheets", () => {
    it("should rewrite Google Sheets URLs to HTML export", () => {
      const url =
        "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/gviz/tq?tqx=out:html",
      );
    });

    it("should preserve gid parameter from query string for specific sheet tab", () => {
      const url =
        "https://docs.google.com/spreadsheets/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/edit?gid=89683736";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/spreadsheets/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/gviz/tq?tqx=out:html&gid=89683736",
      );
    });

    it("should preserve gid parameter from hash fragment for specific sheet tab", () => {
      const url =
        "https://docs.google.com/spreadsheets/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/edit#gid=89683736";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/spreadsheets/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/gviz/tq?tqx=out:html&gid=89683736",
      );
    });

    it("should preserve gid parameter when both query and hash have gid (uses first match)", () => {
      const url =
        "https://docs.google.com/spreadsheets/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/edit?gid=89683736#gid=89683736";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/spreadsheets/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/gviz/tq?tqx=out:html&gid=89683736",
      );
    });

    it("should NOT rewrite published Google Sheets URLs (/d/e/)", () => {
      const url =
        "https://docs.google.com/spreadsheets/d/e/2PACX-1vSomePublishId/pubhtml";
      expect(rewriteUrl(url)).toBeUndefined();
    });
  });

  describe("Google Drive", () => {
    it("should rewrite Google Drive file URLs to download", () => {
      const url =
        "https://drive.google.com/file/d/1a2b3c4d5e6f7g8h9i0j/view?usp=sharing";
      expect(rewriteUrl(url)).toBe(
        "https://drive.google.com/uc?export=download&id=1a2b3c4d5e6f7g8h9i0j",
      );
    });
  });

  describe("Google Drive resource keys", () => {
    it.each([
      "https://drive.google.com/file/d/synthetic-id/view?usp=sharing&resourcekey=0-example-key",
      "https://drive.google.com/file/d/synthetic-id/view?resourcekey=0-example-key&usp=sharing",
      "http://drive.google.com/file/d/synthetic-id/view?resourcekey=0-example-key",
    ])("preserves the resource key on the same download URL: %s", url => {
      expect(rewriteUrl(url)).toBe(
        "https://drive.google.com/uc?export=download&id=synthetic-id&resourcekey=0-example-key",
      );
    });

    it("encodes one key value without forwarding other options", () => {
      const url =
        "https://drive.google.com/file/d/synthetic-id/view?resourcekey=0-key%26id%3Dwrong%2Bvalue%23fragment&export=other&ignored=value";
      const rewritten = new URL(rewriteUrl(url)!);
      expect(rewritten.origin).toBe("https://drive.google.com");
      expect(Array.from(rewritten.searchParams.entries())).toEqual([
        ["export", "download"],
        ["id", "synthetic-id"],
        ["resourcekey", "0-key&id=wrong+value#fragment"],
      ]);
      expect(rewritten.hash).toBe("");
    });

    it.each([
      "?resourcekey=",
      "?usp=sharing",
      "?usp=sharing#resourcekey=fragment-value",
      "?other=resourcekey%3Dnot-a-key",
    ])("keeps the rewrite without a nonempty query key: %s", suffix => {
      const url = `https://drive.google.com/file/d/synthetic-id/view${suffix}`;
      expect(rewriteUrl(url)).toBe(
        "https://drive.google.com/uc?export=download&id=synthetic-id",
      );
    });

    it("keeps the first supplied resource key, as URLSearchParams does", () => {
      expect(
        rewriteUrl(
          "https://drive.google.com/file/d/synthetic-id/view?resourcekey=0-first&resourcekey=0-second",
        ),
      ).toBe(
        "https://drive.google.com/uc?export=download&id=synthetic-id&resourcekey=0-first",
      );
    });
  });

  describe("Non-Google URLs", () => {
    it("should return undefined for non-Google URLs", () => {
      expect(rewriteUrl("https://example.com")).toBeUndefined();
      expect(rewriteUrl("https://firecrawl.dev")).toBeUndefined();
    });
  });
});
