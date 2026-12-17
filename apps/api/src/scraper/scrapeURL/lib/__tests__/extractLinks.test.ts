import { extractLinks, extractLinksWithText } from "../extractLinks";

describe("extractLinks integration", () => {
  it("should resolve relative links with base href correctly", async () => {
    const html = `
      <html>
        <head>
          <base href="/" />
        </head>
        <body>
          <a href="page.php">Page</a>
          <a href="/absolute">Absolute</a>
          <a href="https://external.com">External</a>
        </body>
      </html>
    `;
    const links = await extractLinks(html, "https://example.org/foo/bar");
    expect(links).toContain("https://example.org/page.php");
    expect(links).toContain("https://example.org/absolute");
    expect(links).toContain("https://external.com");
  });

  it("should resolve relative base href against page URL", async () => {
    const html = `
      <html>
        <head>
          <base href="../" />
        </head>
        <body>
          <a href="page.php">Page</a>
        </body>
      </html>
    `;
    const links = await extractLinks(html, "https://example.org/foo/bar");
    expect(links).toContain("https://example.org/page.php");
  });

  it("should handle absolute base href", async () => {
    const html = `
      <html>
        <head>
          <base href="https://cdn.example.com/" />
        </head>
        <body>
          <a href="assets/style.css">CSS</a>
        </body>
      </html>
    `;
    const links = await extractLinks(html, "https://example.org/foo/bar");
    expect(links).toContain("https://cdn.example.com/assets/style.css");
  });

  it("should fallback to page URL when no base href", async () => {
    const html = `
      <html>
        <body>
          <a href="page.php">Page</a>
        </body>
      </html>
    `;
    const links = await extractLinks(html, "https://example.org/foo/bar");
    expect(links).toContain("https://example.org/foo/page.php");
  });
});

describe("malformed single-slash schemes", () => {
  const baseUrl = "https://example.org/foo/bar";

  function urlsFromHrefs(hrefs: Array<string>): Array<string> {
    const html = `<html><body>${hrefs
      .map(href => `<a href="${href}">Label</a>`)
      .join("")}</body></html>`;
    return extractLinksWithText(html, baseUrl).map(link => link.url);
  }

  it("normalizes lowercase, uppercase, and mixed-case single-slash http and https schemes", () => {
    expect(
      urlsFromHrefs([
        "http:/example.com/a",
        "HTTP:/example.com/b",
        "Http:/Example.COM/c",
        "https:/example.com/d",
        "HTTPS:/example.com/e",
        "Https:/Example.COM/Path?q=A#Frag",
      ]),
    ).toEqual([
      "http://example.com/a",
      "http://example.com/b",
      "http://Example.COM/c",
      "https://example.com/d",
      "https://example.com/e",
      "https://Example.COM/Path?q=A#Frag",
    ]);
  });

  it("leaves valid double-slash schemes and relative paths unaffected", () => {
    expect(
      urlsFromHrefs([
        "HTTP://example.com/a",
        "HTTPS://example.com/b",
        "http://example.com/c",
        "https://Example.COM/d",
        "/absolute-path",
        "relative/path",
      ]),
    ).toEqual([
      "http://example.com/a",
      "https://example.com/b",
      "http://example.com/c",
      "https://Example.COM/d",
      "https://example.org/absolute-path",
      "https://example.org/foo/relative/path",
    ]);
  });
});

describe("extractLinksWithText", () => {
  it("resolves URLs, normalizes anchor text, and upgrades empty duplicates", () => {
    const html = `
      <html>
        <head><base href="https://docs.example.org/v2/" /></head>
        <body>
          <a href="#top">Jump to top</a>
          <a href="   ">Whitespace Href</a>
          <a href="guide"></a>
          <a href="guide">  Getting\n  Started </a>
          <a href="guide">Duplicate Label</a>
          <a href="/pricing"><h3>Pricing</h3><p>See plans</p></a>
          <a href="https:/repaired.example.org/path">Repaired</a>
          <a href="mailto:hello@example.org">Email Us</a>
        </body>
      </html>
    `;

    expect(
      extractLinksWithText(html, "https://example.org/ignored/page"),
    ).toEqual([
      { url: "https://docs.example.org/v2/guide", text: "Getting Started" },
      { url: "https://docs.example.org/pricing", text: "Pricing See plans" },
      { url: "https://repaired.example.org/path", text: "Repaired" },
      { url: "mailto:hello@example.org", text: "Email Us" },
    ]);
  });

  it("extracts links with anchor text from markdown content types in source order", () => {
    const md = [
      "Bare first: https://blog.example.org/post.",
      "![Multiline\nalt text](https://cdn.example.org/banner.png)",
      "![https://alt-only.example.org](https://cdn.example.org/other.png)",
      "[![Brand Logo](https://cdn.example.org/logo.png)](https://example.org/brand)",
      "Unmatched [bracket on previous line",
      "See [**API Docs**](/docs/api), [`fetch()`](https://api.example.org/f), and [Ref Guide][guide].",
      "Ignore `[code-link](https://ignored.example.org)` and `https://ignored2.example.org`.",
      "Autolink: <https://status.example.org>.",
      "",
      "[guide]: /guide",
    ].join("\n");

    expect(
      extractLinksWithText(
        md,
        "https://example.org/home",
        "text/markdown; charset=utf-8",
      ),
    ).toEqual([
      { url: "https://blog.example.org/post", text: "" },
      { url: "https://example.org/brand", text: "Brand Logo" },
      { url: "https://example.org/docs/api", text: "API Docs" },
      { url: "https://api.example.org/f", text: "fetch()" },
      { url: "https://example.org/guide", text: "Ref Guide" },
      { url: "https://status.example.org/", text: "" },
    ]);
  });
});
