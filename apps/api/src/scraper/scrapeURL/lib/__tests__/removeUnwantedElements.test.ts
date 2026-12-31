import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scrapeOptions } from "../../../../controllers/v2/types";

const { mockTransformHtml, mockTransformHtmlChecked } = vi.hoisted(() => ({
  mockTransformHtml: vi
    .fn()
    .mockRejectedValue(new Error("force cheerio fallback")),
  mockTransformHtmlChecked: vi
    .fn()
    .mockRejectedValue(new Error("force cheerio fallback")),
}));

vi.mock("@mendable/firecrawl-rs", () => ({
  transformHtml: mockTransformHtml,
  transformHtmlChecked: mockTransformHtmlChecked,
}));

import { config } from "../../../../config";
import { logger } from "../../../../lib/logger";
import {
  getOnlyMainContentBoilerplateMode,
  getOnlyMainContentMisfireFallbackMode,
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

  it("strips template elements and their inert payloads", async () => {
    const html = `
      <html>
        <body>
          <main><h1>Guide</h1><p>Visible guide body</p></main>
          <template id="app-config">{"settings":{"theme":"light"}}</template>
          <template><p>Inert template markup</p></template>
        </body>
      </html>
    `;

    for (const onlyMainContent of [true, false]) {
      const out = await htmlTransform(html, "https://example.com", {
        ...baseOptions,
        onlyMainContent,
      });
      expect(out).toContain("Visible guide body");
      expect(out).not.toContain("<template");
      expect(out).not.toContain("settings");
      expect(out).not.toContain("Inert template markup");
    }

    const included = await htmlTransform(html, "https://example.com", {
      ...baseOptions,
      onlyMainContent: false,
      includeTags: ["p", "template"],
    });
    expect(included).toContain("Visible guide body");
    expect(included).not.toContain("<template");
    expect(included).not.toContain("settings");
    expect(included).not.toContain("Inert template markup");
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

  describe("ONLY_MAIN_CONTENT_MISFIRE_FALLBACK", () => {
    const originalMisfireMode = process.env.ONLY_MAIN_CONTENT_MISFIRE_FALLBACK;
    const originalHeaderMode =
      process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE;
    const originalBoilerplateMode =
      process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE;
    const sampleHtml =
      '<html><body><div class="widget"><table><tr><td>Row content</td></tr></table></div></body></html>';

    beforeEach(() => {
      mockTransformHtml.mockClear();
      mockTransformHtmlChecked.mockClear();
    });

    afterEach(() => {
      if (originalMisfireMode === undefined) {
        delete process.env.ONLY_MAIN_CONTENT_MISFIRE_FALLBACK;
      } else {
        process.env.ONLY_MAIN_CONTENT_MISFIRE_FALLBACK = originalMisfireMode;
      }
      if (originalHeaderMode === undefined) {
        delete process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE;
      } else {
        process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE = originalHeaderMode;
      }
      if (originalBoilerplateMode === undefined) {
        delete process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE;
      } else {
        process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE =
          originalBoilerplateMode;
      }
      mockTransformHtml.mockReset();
      mockTransformHtml.mockRejectedValue(new Error("force cheerio fallback"));
      mockTransformHtmlChecked.mockReset();
      mockTransformHtmlChecked.mockRejectedValue(
        new Error("force cheerio fallback"),
      );
      vi.restoreAllMocks();
    });

    it("defaults to shadow mode, returns baseline html, and logs shape-only metrics detached", async () => {
      delete process.env.ONLY_MAIN_CONTENT_MISFIRE_FALLBACK;
      process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE = "off";
      process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE = "off";
      expect(getOnlyMainContentMisfireFallbackMode()).toBe("shadow");

      mockTransformHtmlChecked
        .mockResolvedValueOnce({
          html: "<html><body></body></html>",
          mainContentMisfired: true,
          textBeforeChars: 3500,
          textAfterChars: 0,
          retentionPercent: 0,
          baselineHtmlLen: 26,
          fallbackHtmlLen: undefined,
          fallbackTextChars: undefined,
        })
        .mockResolvedValueOnce({
          html: "<html><body><table><tr><td>Row content</td></tr></table></body></html>",
          mainContentMisfired: true,
          textBeforeChars: 3500,
          textAfterChars: 0,
          retentionPercent: 0,
          baselineHtmlLen: 26,
          fallbackHtmlLen: 70,
          fallbackTextChars: 3500,
        });

      const infoSpy = vi.spyOn(logger, "info").mockImplementation(() => logger);
      const out = await htmlTransform(
        sampleHtml,
        "https://example.com",
        baseOptions,
      );

      expect(out).toBe("<html><body></body></html>");

      await vi.waitFor(() => {
        expect(infoSpy).toHaveBeenCalledWith(
          "only_main_content_misfire",
          expect.objectContaining({
            canonicalLog: "only_main_content_misfire",
            mode: "shadow",
            fallback_status: "recovered",
            text_before_chars: 3500,
            text_after_chars: 0,
            retention_percent: 0,
            baseline_html_len: 26,
            fallback_html_len: 70,
            html_len_delta: 44,
            fallback_text_chars: 3500,
            text_chars_delta: 3500,
            shadow_duration_ms: expect.any(Number),
          }),
        );
      });
      expect(mockTransformHtmlChecked.mock.calls).toEqual([
        [expect.objectContaining({ onlyMainContent: true }), false],
        [expect.objectContaining({ onlyMainContent: true }), true],
      ]);
      expect(JSON.stringify(infoSpy.mock.calls)).not.toContain("Row content");
      expect(JSON.stringify(infoSpy.mock.calls)).not.toContain("example.com");
    });

    it("returns fallback html and logs shape-only metrics in enforce mode", async () => {
      process.env.ONLY_MAIN_CONTENT_MISFIRE_FALLBACK = "enforce";
      process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE = "off";
      process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE = "off";

      mockTransformHtmlChecked.mockResolvedValueOnce({
        html: "<html><body><table><tr><td>Row content</td></tr></table></body></html>",
        mainContentMisfired: true,
        textBeforeChars: 3500,
        textAfterChars: 0,
        retentionPercent: 0,
        baselineHtmlLen: 26,
        fallbackHtmlLen: 70,
        fallbackTextChars: 3500,
      });

      const infoSpy = vi.spyOn(logger, "info").mockImplementation(() => logger);
      const out = await htmlTransform(
        sampleHtml,
        "https://example.com",
        baseOptions,
      );

      expect(out).toContain("Row content");
      expect(mockTransformHtmlChecked).toHaveBeenCalledWith(
        expect.objectContaining({ onlyMainContent: true }),
        true,
      );
      expect(infoSpy).toHaveBeenCalledWith(
        "only_main_content_misfire",
        expect.objectContaining({
          canonicalLog: "only_main_content_misfire",
          mode: "enforce",
          fallback_status: "recovered",
          retention_percent: 0,
          html_len_delta: 44,
          text_chars_delta: 3500,
        }),
      );
    });

    it("records fallback_status error without fallback deltas when shadow retry fails", async () => {
      delete process.env.ONLY_MAIN_CONTENT_MISFIRE_FALLBACK;
      process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE = "off";
      process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE = "off";

      mockTransformHtmlChecked
        .mockResolvedValueOnce({
          html: "<html><body></body></html>",
          mainContentMisfired: true,
          textBeforeChars: 3500,
          textAfterChars: 0,
          retentionPercent: 0,
          baselineHtmlLen: 26,
          fallbackHtmlLen: undefined,
          fallbackTextChars: undefined,
        })
        .mockRejectedValueOnce(new Error("native retry failed"));

      const infoSpy = vi.spyOn(logger, "info").mockImplementation(() => logger);
      const out = await htmlTransform(
        sampleHtml,
        "https://example.com",
        baseOptions,
      );
      expect(out).toBe("<html><body></body></html>");

      await vi.waitFor(() => {
        expect(infoSpy).toHaveBeenCalledWith(
          "only_main_content_misfire",
          expect.objectContaining({
            canonicalLog: "only_main_content_misfire",
            mode: "shadow",
            fallback_status: "error",
            text_before_chars: 3500,
            text_after_chars: 0,
            retention_percent: 0,
            baseline_html_len: 26,
            shadow_duration_ms: expect.any(Number),
          }),
        );
      });
      const serializedCalls = JSON.stringify(infoSpy.mock.calls);
      expect(serializedCalls).not.toContain("fallback_html_len");
      expect(serializedCalls).not.toContain("html_len_delta");
      expect(serializedCalls).not.toContain("fallback_text_chars");
      expect(serializedCalls).not.toContain("text_chars_delta");
    });

    it("bypasses transformHtmlChecked in off mode", async () => {
      process.env.ONLY_MAIN_CONTENT_MISFIRE_FALLBACK = "off";
      process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE = "off";
      process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE = "off";

      mockTransformHtml.mockResolvedValueOnce(
        "<html><body>legacy</body></html>",
      );
      const out = await htmlTransform(
        sampleHtml,
        "https://example.com",
        baseOptions,
      );

      expect(out).toBe("<html><body>legacy</body></html>");
      expect(mockTransformHtml).toHaveBeenCalledTimes(1);
      expect(mockTransformHtmlChecked).not.toHaveBeenCalled();
    });
  });

  describe("includeFrames handling", () => {
    const htmlWithFrames = [
      "<html><body>",
      "<main><h1>Careers</h1></main>",
      '<div data-original-tag="iframe" src="https://boards.greenhouse.io/acme" width="800" height="600"><div><h2>Open Roles</h2><p>Systems Engineer</p></div></div>',
      '<div data-original-tag="iframe" id="google_ads_iframe_1" src="https://tpc.googlesyndication.com/safeframe/ad" width="300" height="250"><div><p>Sponsored Ad</p></div></div>',
      '<div data-original-tag="iframe" src="https://www.googletagmanager.com/ns.html" width="1" height="1"><div><p>Tracker</p></div></div>',
      '<div data-original-tag="iframe" src="https://widget.intercom.io/widget/abc"><div><p>Chat with us</p></div></div>',
      '<div data-original-tag="iframe" src="https://example.com/hidden" style="display: none"><div><p>Hidden frame</p></div></div>',
      '<div data-original-tag="iframe" src="https://example.com/script-only"><div><script>window.x = 1;</script></div></div>',
      "</body></html>",
    ].join("");

    it("passes iframe exclude selectors when includeFrames is false", async () => {
      mockTransformHtml.mockResolvedValue("<main><h1>Careers</h1></main>");

      await htmlTransform(htmlWithFrames, "https://example.com/careers", {
        ...baseOptions,
        onlyMainContent: false,
        includeFrames: false,
      });

      expect(mockTransformHtml).toHaveBeenCalledTimes(1);
      const passedOpts = mockTransformHtml.mock.calls[0]?.[0];
      expect(passedOpts?.excludeTags).toEqual(
        expect.arrayContaining([
          'div[data-original-tag="iframe"]',
          'div[data-original-tag="frame"]',
          "iframe",
          "frame",
        ]),
      );
    });

    it("strips all frames in cheerio fallback when includeFrames is false", async () => {
      mockTransformHtml.mockRejectedValue(new Error("native unavailable"));

      const out = await htmlTransform(
        htmlWithFrames,
        "https://example.com/careers",
        {
          ...baseOptions,
          onlyMainContent: false,
          includeFrames: false,
        },
      );

      expect(out).toContain("Careers");
      expect(out).not.toContain("Systems Engineer");
      expect(out).not.toContain("Sponsored Ad");
      expect(out).not.toContain("Chat with us");
    });

    it("keeps content-bearing iframes and strips noise iframes when includeFrames is auto", async () => {
      mockTransformHtml.mockRejectedValue(new Error("native unavailable"));

      const out = await htmlTransform(
        htmlWithFrames,
        "https://example.com/careers",
        {
          ...baseOptions,
          onlyMainContent: false,
          includeFrames: "auto",
        },
      );

      expect(out).toContain("Careers");
      expect(out).toContain("Open Roles");
      expect(out).toContain("Systems Engineer");
      expect(out).not.toContain("Sponsored Ad");
      expect(out).not.toContain("Tracker");
      expect(out).not.toContain("Chat with us");
      expect(out).not.toContain("Hidden frame");
    });

    it("keeps all frames when includeFrames is true and onlyMainContent is false", async () => {
      mockTransformHtml.mockRejectedValue(new Error("native unavailable"));

      const out = await htmlTransform(
        htmlWithFrames,
        "https://example.com/careers",
        {
          ...baseOptions,
          onlyMainContent: false,
          includeFrames: true,
        },
      );

      expect(out).toContain("Systems Engineer");
      expect(out).toContain("Sponsored Ad");
      expect(out).toContain("Chat with us");
    });

    it("strips frames in cheerio fallback when includeFrames is false even if excludeTags contains blank entries", async () => {
      mockTransformHtml.mockRejectedValue(new Error("native unavailable"));

      const out = await htmlTransform(
        htmlWithFrames,
        "https://example.com/careers",
        {
          ...baseOptions,
          onlyMainContent: false,
          excludeTags: ["", "  ", "\t", "\n"],
          includeFrames: false,
        },
      );

      expect(out).toContain("Careers");
      expect(out).not.toContain("Systems Engineer");
      expect(out).not.toContain("Sponsored Ad");
    });

    it("preserves analytics dashboard title frames and strips opacity: 0.00 !IMPORTANT in auto mode", async () => {
      mockTransformHtml.mockRejectedValue(new Error("native unavailable"));

      const html = [
        "<html><body>",
        '<div data-original-tag="iframe" title="Sales Analytics" src="https://charts.example.com/q4" width="900" height="600"><div><p>Q4 Revenue Dashboard</p></div></div>',
        '<div data-original-tag="iframe" src="https://example.com/inv" style="opacity: 0.00 !IMPORTANT"><div><p>Invisible Text</p></div></div>',
        "</body></html>",
      ].join("");

      const out = await htmlTransform(html, "https://example.com/report", {
        ...baseOptions,
        onlyMainContent: false,
        includeFrames: "auto",
      });

      expect(out).toContain("Q4 Revenue Dashboard");
      expect(out).not.toContain("Invisible Text");
    });

    it("preserves rendered media-only embeds and strips frames whose only text is hidden in auto mode", async () => {
      mockTransformHtml.mockRejectedValue(new Error("native unavailable"));

      const html = [
        "<html><body>",
        '<div data-original-tag="iframe" src="https://charts.example.com/map" width="800" height="500"><div><img src="https://charts.example.com/map.png" width="800" height="500" alt="Map" /></div></div>',
        '<div data-original-tag="iframe" src="https://example.com/hidden-text-only"><div><span style="display: none">Hidden tracker label</span><p aria-hidden="true">Screen hidden</p></div></div>',
        "</body></html>",
      ].join("");

      const out = await htmlTransform(html, "https://example.com/visual", {
        ...baseOptions,
        onlyMainContent: false,
        includeFrames: "auto",
      });

      expect(out).toContain("https://charts.example.com/map.png");
      expect(out).not.toContain("Hidden tracker label");
      expect(out).not.toContain("Screen hidden");
    });

    it("preserves non-empty srcdoc iframes and strips script-only srcdoc iframes in auto mode", async () => {
      mockTransformHtml.mockRejectedValue(new Error("native unavailable"));

      const html = [
        "<html><body>",
        '<iframe srcdoc="<p>Inline Srcdoc Article</p>" width="800" height="400"></iframe>',
        '<iframe srcdoc="<script>window.__t = 1;</script>"></iframe>',
        "</body></html>",
      ].join("");

      const out = await htmlTransform(html, "https://example.com/srcdoc", {
        ...baseOptions,
        onlyMainContent: false,
        includeFrames: "auto",
      });

      expect(out).toContain("Inline Srcdoc Article");
      expect(out).not.toContain("window.__t");
    });
  });

  describe("ONLY_MAIN_CONTENT_GBDT", () => {
    beforeEach(() => {
      mockTransformHtml.mockClear();
      mockTransformHtmlChecked.mockClear();
    });

    afterEach(() => {
      mockTransformHtml.mockReset();
      mockTransformHtml.mockRejectedValue(new Error("force cheerio fallback"));
      mockTransformHtmlChecked.mockReset();
      mockTransformHtmlChecked.mockRejectedValue(
        new Error("force cheerio fallback"),
      );
    });

    it("passes useGbdtMainContent through transformHtml and bypasses misfire checks when enabled per call", async () => {
      mockTransformHtml.mockResolvedValueOnce("<main><p>Pruned</p></main>");

      const out = await htmlTransform(
        "<html><body><nav>Nav</nav><main><p>Pruned</p></main></body></html>",
        "https://example.com",
        baseOptions,
        { useGbdtMainContent: true },
      );

      expect(out).toBe("<main><p>Pruned</p></main>");
      expect(mockTransformHtml).toHaveBeenCalledTimes(1);
      expect(mockTransformHtml).toHaveBeenCalledWith(
        expect.objectContaining({
          onlyMainContent: true,
          useGbdtMainContent: true,
        }),
      );
      expect(mockTransformHtmlChecked).not.toHaveBeenCalled();
    });

    it("stays off by default when neither context nor env enables it", async () => {
      const original = config.ONLY_MAIN_CONTENT_GBDT;
      config.ONLY_MAIN_CONTENT_GBDT = undefined;
      try {
        mockTransformHtmlChecked.mockResolvedValueOnce({
          html: "<main><p>Legacy</p></main>",
          mainContentMisfired: false,
          textBeforeChars: 100,
          textAfterChars: 100,
          retentionPercent: 100,
          baselineHtmlLen: 26,
        });

        const out = await htmlTransform(
          "<html><body><main><p>Legacy</p></main></body></html>",
          "https://example.com",
          baseOptions,
        );

        expect(out).toBe("<main><p>Legacy</p></main>");
        expect(mockTransformHtml).not.toHaveBeenCalled();
        expect(mockTransformHtmlChecked).toHaveBeenCalledTimes(1);
        const passedOpts = mockTransformHtmlChecked.mock.calls[0]?.[0];
        expect(passedOpts?.useGbdtMainContent).toBeUndefined();
      } finally {
        config.ONLY_MAIN_CONTENT_GBDT = original;
      }
    });

    it("enables useGbdtMainContent via config.ONLY_MAIN_CONTENT_GBDT and respects per-call override", async () => {
      const original = config.ONLY_MAIN_CONTENT_GBDT;
      config.ONLY_MAIN_CONTENT_GBDT = true;
      try {
        mockTransformHtml.mockResolvedValueOnce("<main><p>FromEnv</p></main>");
        const fromEnv = await htmlTransform(
          "<html><body><main><p>FromEnv</p></main></body></html>",
          "https://example.com",
          baseOptions,
        );
        expect(fromEnv).toBe("<main><p>FromEnv</p></main>");
        expect(mockTransformHtml).toHaveBeenCalledWith(
          expect.objectContaining({ useGbdtMainContent: true }),
        );

        mockTransformHtmlChecked.mockResolvedValueOnce({
          html: "<main><p>OverrideOff</p></main>",
          mainContentMisfired: false,
          textBeforeChars: 100,
          textAfterChars: 100,
          retentionPercent: 100,
          baselineHtmlLen: 31,
        });
        const overrideOff = await htmlTransform(
          "<html><body><main><p>OverrideOff</p></main></body></html>",
          "https://example.com",
          baseOptions,
          { useGbdtMainContent: false },
        );
        expect(overrideOff).toBe("<main><p>OverrideOff</p></main>");
        expect(mockTransformHtmlChecked).toHaveBeenCalledTimes(1);
      } finally {
        config.ONLY_MAIN_CONTENT_GBDT = original;
      }
    });
  });
});
