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

    it("should rewrite multi-account Google Docs URLs (/u/0/)", () => {
      const url =
        "https://docs.google.com/document/u/0/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/edit";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/document/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/export?format=html",
      );
    });

    it("should rewrite multi-account Google Docs URLs (/u/1/)", () => {
      const url =
        "https://docs.google.com/document/u/1/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/edit?usp=sharing";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/document/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/export?format=html",
      );
    });

    it("should rewrite http multi-account Google Docs URLs (/u/0/)", () => {
      const url =
        "http://docs.google.com/document/u/0/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/edit";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/document/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/export?format=html",
      );
    });

    it("should match Google Docs scheme and host case-insensitively", () => {
      const url =
        "HTTPS://Docs.Google.com/document/u/0/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/edit";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/document/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/export?format=html",
      );
    });

    it("should NOT rewrite published multi-account Google Docs URLs (/u/0/d/e/)", () => {
      const url =
        "https://docs.google.com/document/u/0/d/e/2PACX-1vTZQI1NBJsuR-LUPEcN5NyUpdfXeS9ECHx5SrtJwpBa1J0nbYkoFqP1mE-1m43ixRaGuaxnT6fnHG1h/pub";
      expect(rewriteUrl(url)).toBeUndefined();
    });

    it("should NOT rewrite Google Docs URLs with a non-numeric account segment", () => {
      const url =
        "https://docs.google.com/document/u/abc/d/1iqj3PY--4lSBpVkavEpjlayx0AHJDglOnJmHNOpFP1U/edit";
      expect(rewriteUrl(url)).toBeUndefined();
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

    it("should rewrite multi-account Google Slides URLs (/u/0/)", () => {
      const url =
        "https://docs.google.com/presentation/u/0/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/presentation/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/export?format=html",
      );
    });

    it("should rewrite multi-account Google Slides URLs (/u/1/)", () => {
      const url =
        "https://docs.google.com/presentation/u/1/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/presentation/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/export?format=html",
      );
    });

    it("should match Google Slides scheme and host case-insensitively", () => {
      const url =
        "HTTP://Docs.Google.com/presentation/u/1/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/presentation/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/export?format=html",
      );
    });

    it("should NOT rewrite published multi-account Google Slides URLs (/u/0/d/e/)", () => {
      const url =
        "https://docs.google.com/presentation/u/0/d/e/2PACX-1vSomePublishId/pub";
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

    it("should rewrite multi-account Google Sheets URLs (/u/0/)", () => {
      const url =
        "https://docs.google.com/spreadsheets/u/0/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/gviz/tq?tqx=out:html",
      );
    });

    it("should rewrite multi-account Google Sheets URLs (/u/1/)", () => {
      const url =
        "https://docs.google.com/spreadsheets/u/1/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/gviz/tq?tqx=out:html",
      );
    });

    it("should preserve gid from the hash on multi-account Google Sheets URLs", () => {
      const url =
        "https://docs.google.com/spreadsheets/u/2/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/edit#gid=5";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/spreadsheets/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/gviz/tq?tqx=out:html&gid=5",
      );
    });

    it("should preserve gid from the query string on multi-account Google Sheets URLs", () => {
      const url =
        "https://docs.google.com/spreadsheets/u/1/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/edit?gid=89683736";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/spreadsheets/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/gviz/tq?tqx=out:html&gid=89683736",
      );
    });

    it("should preserve the first gid when multi-account URLs have both query and hash", () => {
      const url =
        "https://docs.google.com/spreadsheets/u/0/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/edit?gid=89683736#gid=5";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/spreadsheets/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/gviz/tq?tqx=out:html&gid=89683736",
      );
    });

    it("should match Google Sheets scheme and host case-insensitively", () => {
      const url =
        "HTTPS://Docs.Google.com/spreadsheets/u/2/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/edit#gid=5";
      expect(rewriteUrl(url)).toBe(
        "https://docs.google.com/spreadsheets/d/1dhyxGttUbI2RlTxPXF4CQcY4TD2k6Jp7-hcqS9PP5uc/gviz/tq?tqx=out:html&gid=5",
      );
    });

    it("should NOT rewrite published multi-account Google Sheets URLs (/u/0/d/e/)", () => {
      const url =
        "https://docs.google.com/spreadsheets/u/0/d/e/2PACX-1vSomePublishId/pubhtml";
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

    it("should rewrite multi-account Google Drive file URLs (/u/0/)", () => {
      const url =
        "https://drive.google.com/file/u/0/d/1a2b3c4d5e6f7g8h9i0j/view";
      expect(rewriteUrl(url)).toBe(
        "https://drive.google.com/uc?export=download&id=1a2b3c4d5e6f7g8h9i0j",
      );
    });

    it("should rewrite multi-account Google Drive file URLs (/u/1/)", () => {
      const url =
        "https://drive.google.com/file/u/1/d/1a2b3c4d5e6f7g8h9i0j/view?usp=sharing";
      expect(rewriteUrl(url)).toBe(
        "https://drive.google.com/uc?export=download&id=1a2b3c4d5e6f7g8h9i0j",
      );
    });

    it("should match Google Drive scheme and host case-insensitively", () => {
      const url =
        "HTTP://Drive.Google.com/file/u/0/d/1a2b3c4d5e6f7g8h9i0j/view";
      expect(rewriteUrl(url)).toBe(
        "https://drive.google.com/uc?export=download&id=1a2b3c4d5e6f7g8h9i0j",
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
