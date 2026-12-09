import { afterEach, describe, expect, it, vi } from "vitest";
import { scrapeOptions } from "../../../../controllers/v2/types";

vi.mock("@mendable/firecrawl-rs", () => ({
  transformHtml: vi.fn().mockRejectedValue(new Error("force cheerio fallback")),
}));

import { logger } from "../../../../lib/logger";
import {
  getOnlyMainContentBoilerplateMode,
  getOnlyMainContentSectionHeadersMode,
  htmlTransform,
} from "../removeUnwantedElements";

const baseOptions = scrapeOptions.parse({ onlyMainContent: true });

describe("htmlTransform cheerio fallback", () => {
  it("strips .modal-container and hidden dialogs under onlyMainContent while keeping visible dialogs", async () => {
    const html = `
      <html>
        <body>
          <main><p>Primary regulation text</p></main>
          <div id="legacy_browser_modal" role="dialog" aria-hidden="true">
            <p>Unsupported browser warning</p>
          </div>
          <div class="modal-container">
            <p>Site feedback form</p>
          </div>
          <div role="dialog" aria-hidden="false">
            <p>Visible dialog content</p>
          </div>
          <div role="dialog">
            <p>Open dialog without aria-hidden</p>
          </div>
        </body>
      </html>
    `;

    const mainOnly = await htmlTransform(
      html,
      "https://example.com",
      baseOptions,
    );
    expect(mainOnly).toContain("Primary regulation text");
    expect(mainOnly).not.toContain("Unsupported browser warning");
    expect(mainOnly).not.toContain("Site feedback form");
    expect(mainOnly).toContain("Visible dialog content");
    expect(mainOnly).toContain("Open dialog without aria-hidden");

    const full = await htmlTransform(html, "https://example.com", {
      ...baseOptions,
      onlyMainContent: false,
    });
    expect(full).toContain("Primary regulation text");
    expect(full).toContain("Unsupported browser warning");
    expect(full).toContain("Site feedback form");
  });

  it("preserves force-included elements whether matched on self or descendants", async () => {
    const html = `
      <html>
        <body>
          <div class="modal-container"><div id="main"><p>Kept descendant main</p></div></div>
          <div role="dialog" aria-hidden="true"><div id="main"><p>Kept dialog main</p></div></div>
          <main id="main" class="modal-container"><p>Kept self main</p></main>
        </body>
      </html>
    `;

    const mainOnly = await htmlTransform(
      html,
      "https://example.com",
      baseOptions,
    );
    expect(mainOnly).toContain("Kept descendant main");
    expect(mainOnly).toContain("Kept dialog main");
    expect(mainOnly).toContain("Kept self main");
  });

  describe("ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE", () => {
    const originalMode = process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE;
    const html = `
      <html>
        <body>
          <header><h1>Site Banner</h1></header>
          <div class="header"><p>Topbar class header</p></div>
          <main>
            <header id="header"><h1>Main Page Title</h1></header>
            <div class="header"><h2>Section Header</h2></div>
            <nav><a href="/a">In-main nav</a></nav>
            <div class="breadcrumbs">Home / Docs</div>
            <div class="ad">In-main ad</div>
            <p>Main body</p>
          </main>
          <article>
            <header><h1>Article Title</h1></header>
            <div class="share">Share links</div>
            <p>Article body</p>
          </article>
        </body>
      </html>
    `;

    afterEach(() => {
      if (originalMode === undefined) {
        delete process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE;
      } else {
        process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE = originalMode;
      }
      vi.restoreAllMocks();
    });

    it("defaults to shadow mode and logs shape-only diff while serving legacy output", async () => {
      delete process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE;
      expect(getOnlyMainContentSectionHeadersMode()).toBe("shadow");

      const infoSpy = vi.spyOn(logger, "info").mockImplementation(() => logger);
      const mainOnly = await htmlTransform(
        html,
        "https://example.com",
        baseOptions,
      );

      expect(mainOnly).not.toContain("Main Page Title");
      expect(mainOnly).not.toContain("Section Header");
      expect(mainOnly).not.toContain("Article Title");
      expect(mainOnly).toContain("Main body");
      expect(mainOnly).toContain("Article body");

      await vi.waitFor(() => {
        expect(infoSpy).toHaveBeenCalledWith(
          "only_main_content_section_headers_shadow",
          expect.objectContaining({
            canonicalLog: "only_main_content_section_headers_shadow",
            mode: "shadow",
            h1_count_delta: 2,
            heading_count_delta: 3,
            shadow_duration_ms: expect.any(Number),
          }),
        );
      });
      expect(JSON.stringify(infoSpy.mock.calls)).not.toContain(
        "Main Page Title",
      );
    });

    it("preserves headers inside main and article in enforce mode while stripping top-level headers and non-header chrome", async () => {
      process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE = "enforce";
      const mainOnly = await htmlTransform(
        html,
        "https://example.com",
        baseOptions,
      );

      expect(mainOnly).toContain("Main Page Title");
      expect(mainOnly).toContain("Section Header");
      expect(mainOnly).toContain("Article Title");
      expect(mainOnly).toContain("Main body");
      expect(mainOnly).toContain("Article body");
      expect(mainOnly).not.toContain("Site Banner");
      expect(mainOnly).not.toContain("Topbar class header");
      expect(mainOnly).not.toContain("In-main nav");
      expect(mainOnly).not.toContain("Home / Docs");
      expect(mainOnly).not.toContain("In-main ad");
      expect(mainOnly).not.toContain("Share links");
    });

    it("serves legacy output without shadow logging in off mode", async () => {
      process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE = "off";
      const infoSpy = vi.spyOn(logger, "info").mockImplementation(() => logger);

      const mainOnly = await htmlTransform(
        html,
        "https://example.com",
        baseOptions,
      );
      expect(mainOnly).not.toContain("Main Page Title");
      expect(mainOnly).toContain("Main body");
      expect(infoSpy.mock.calls.map(([msg]) => msg)).not.toContain(
        "only_main_content_section_headers_shadow",
      );
    });
  });

  describe("ONLY_MAIN_CONTENT_BOILERPLATE_MODE", () => {
    const originalBoilerplateMode =
      process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE;
    const originalHeadersMode =
      process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE;
    const html = `
      <html>
        <body>
          <blockquote class="sr-only select-none" data-agent-docs-index="true" aria-hidden="true">
            <h2>Documentation Index</h2>
            <p>Fetch the complete documentation index at: <a href="/llms.txt">/llms.txt</a></p>
          </blockquote>
          <a href="#content" class="skip-link">Skip to main content</a>
          <a href="#VPContent" class="sr-only">Skip to content</a>
          <a href="#body">Jump to content</a>
          <div class="related" role="navigation" aria-label="Related">
            <h3>Navigation</h3>
            <ul><li><a href="/index">index</a></li></ul>
          </div>
          <div class="bs-sidebar" role="complementary">
            <ul><li><a href="#section-1">Section 1</a></li></ul>
          </div>
          <div class="announcement" role="banner">Site banner notice</div>
          <div id="table-of-contents">On this page: Section 1</div>
          <div id="chat-assistant-sheet">Assistant AI responses</div>
          <ul class="breadcrumb"><li>Home</li><li>Docs</li></ul>
          <main id="content">
            <h1 id="contributing">Contributing to MkDocs<a class="headerlink" href="#contributing" title="Permanent link"></a></h1>
            <h2 id="intro">Introduction <a class="header-anchor" href="#intro" aria-label="Permalink to Introduction">&#8203;</a></h2>
            <h2 id="api"><a class="anchor-link" href="#api" aria-label="Navigate to header: API"></a><span>API</span></h2>
            <h3 id="overview">Overview <a href="#overview" title="Go to Overview">¶</a></h3>
            <h2 id="sr-anchor">Section <a class="anchor" href="#sr-anchor"><span class="sr-only">Permalink to Section</span><svg></svg></a></h2>
            <div class="sl-heading-wrapper"><h2 id="quick">Quick Start</h2><a class="sl-anchor-link" href="#quick"><span class="sr-only">Section titled Quick Start</span></a></div>
            <h2 id="mdn"><a class="heading-anchor" href="#mdn">Try it</a></h2>
            <h2>Using <a href="#config">Config</a> options</h2>
            <h3><a href="#logo"><img src="/logo.png" alt="Logo" /></a></h3>
            <h3>Details <a href="#info" aria-label="More info"><svg></svg></a></h3>
            <p>Primary documentation prose.</p>
            <a class="sr-only" href="#footnote-1">Footnote 1</a>
            <div role="banner"><p>Banner inside main stays</p></div>
          </main>
          <div role="complementary">
            <h1>Protected wrapper heading</h1>
            <p>Never strip containers holding h1.</p>
          </div>
        </body>
      </html>
    `;

    afterEach(() => {
      if (originalBoilerplateMode === undefined) {
        delete process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE;
      } else {
        process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE =
          originalBoilerplateMode;
      }
      if (originalHeadersMode === undefined) {
        delete process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE;
      } else {
        process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE =
          originalHeadersMode;
      }
      vi.restoreAllMocks();
    });

    it("normalizes env values and falls back to shadow on invalid input", () => {
      expect(getOnlyMainContentBoilerplateMode({})).toBe("shadow");
      expect(
        getOnlyMainContentBoilerplateMode({
          ONLY_MAIN_CONTENT_BOILERPLATE_MODE: "  ENFORCE  ",
        }),
      ).toBe("enforce");
      expect(
        getOnlyMainContentBoilerplateMode({
          ONLY_MAIN_CONTENT_BOILERPLATE_MODE: " Off ",
        }),
      ).toBe("off");
      expect(
        getOnlyMainContentBoilerplateMode({
          ONLY_MAIN_CONTENT_BOILERPLATE_MODE: "  Shadow ",
        }),
      ).toBe("shadow");
      expect(
        getOnlyMainContentBoilerplateMode({
          ONLY_MAIN_CONTENT_BOILERPLATE_MODE: "invalid-value",
        }),
      ).toBe("shadow");
    });

    it("defaults to shadow mode and logs shape-only diff while serving legacy output", async () => {
      delete process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE;
      process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE = "off";
      expect(getOnlyMainContentBoilerplateMode()).toBe("shadow");

      const infoSpy = vi.spyOn(logger, "info").mockImplementation(() => logger);
      const mainOnly = await htmlTransform(
        html,
        "https://example.com",
        baseOptions,
      );

      expect(mainOnly).toContain("headerlink");
      expect(mainOnly).toContain("Skip to main content");
      expect(mainOnly).toContain("Documentation Index");

      await vi.waitFor(() => {
        expect(infoSpy).toHaveBeenCalledWith(
          "only_main_content_boilerplate_shadow",
          expect.objectContaining({
            canonicalLog: "only_main_content_boilerplate_shadow",
            mode: "shadow",
            heading_anchor_count_delta: -5,
            heading_count_delta: -2,
            shadow_duration_ms: expect.any(Number),
          }),
        );
      });
      const logged = JSON.stringify(infoSpy.mock.calls);
      expect(logged).not.toContain("Contributing to MkDocs");
      expect(logged).not.toContain("Documentation Index");
      expect(logged).not.toContain("https://example.com");
    });

    it("strips heading permalinks and leading boilerplate in enforce mode while keeping inline links and content", async () => {
      process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE = "enforce";
      process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE = "off";
      const mainOnly = await htmlTransform(
        html,
        "https://example.com",
        baseOptions,
      );

      expect(mainOnly).toContain("Contributing to MkDocs");
      expect(mainOnly).toContain("Introduction");
      expect(mainOnly).toContain("API");
      expect(mainOnly).toContain("Overview");
      expect(mainOnly).toContain("Section");
      expect(mainOnly).toContain("Quick Start");
      expect(mainOnly).toContain("Try it");
      expect(mainOnly).toContain("Config");
      expect(mainOnly).toContain("logo.png");
      expect(mainOnly).toContain("More info");
      expect(mainOnly).toContain("Primary documentation prose.");
      expect(mainOnly).toContain("Footnote 1");
      expect(mainOnly).toContain("Banner inside main stays");
      expect(mainOnly).toContain("Protected wrapper heading");

      expect(mainOnly).not.toContain("headerlink");
      expect(mainOnly).not.toContain("header-anchor");
      expect(mainOnly).not.toContain("anchor-link");
      expect(mainOnly).not.toContain("sl-anchor-link");
      expect(mainOnly).not.toContain("Permalink to Section");
      expect(mainOnly).not.toContain("Section titled Quick Start");
      expect(mainOnly).not.toContain("Documentation Index");
      expect(mainOnly).not.toContain("Skip to main content");
      expect(mainOnly).not.toContain("Skip to content");
      expect(mainOnly).not.toContain("Jump to content");
      expect(mainOnly).not.toContain("Navigation");
      expect(mainOnly).not.toContain("Section 1");
      expect(mainOnly).not.toContain("Site banner notice");
      expect(mainOnly).not.toContain("On this page");
      expect(mainOnly).not.toContain("Assistant AI responses");
      expect(mainOnly).not.toContain("Home");
    });

    it("serves legacy output without shadow logging in off mode", async () => {
      process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE = "off";
      process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE = "off";
      const infoSpy = vi.spyOn(logger, "info").mockImplementation(() => logger);

      const mainOnly = await htmlTransform(
        html,
        "https://example.com",
        baseOptions,
      );
      expect(mainOnly).toContain("headerlink");
      expect(mainOnly).toContain("Skip to main content");
      expect(infoSpy.mock.calls.map(([msg]) => msg)).not.toContain(
        "only_main_content_boilerplate_shadow",
      );
    });
  });
});
