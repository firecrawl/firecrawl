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

    it("parses env modes and preserves guarded headers inside main and article by default without shadow logging", async () => {
      expect(getOnlyMainContentSectionHeadersMode({})).toBe("shadow");
      expect(
        getOnlyMainContentSectionHeadersMode({
          ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE: "  ENFORCE  ",
        }),
      ).toBe("enforce");
      expect(
        getOnlyMainContentSectionHeadersMode({
          ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE: " Off ",
        }),
      ).toBe("off");
      expect(
        getOnlyMainContentSectionHeadersMode({
          ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE: "invalid",
        }),
      ).toBe("shadow");

      delete process.env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE;
      const infoSpy = vi.spyOn(logger, "info").mockImplementation(() => logger);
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

  describe("guarded container-share and semantic metadata heuristics", () => {
    const originalBoilerplateMode =
      process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE;

    beforeEach(() => {
      process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE = "off";
    });

    afterEach(() => {
      if (originalBoilerplateMode === undefined) {
        delete process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE;
      } else {
        process.env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE =
          originalBoilerplateMode;
      }
    });

    it("strips top-level headers before primary h1 while preserving headers containing primary h1", async () => {
      const htmlWithPrimaryInOuterHeader = `
        <html>
          <body>
            <header>
              <a href="/">Home</a>
              <span>Search <code>Ctrl+K</code></span>
            </header>
            <header class="page-hero">
              <h1>Release Notes v4</h1>
              <p>Published for production users</p>
            </header>
            <div class="content">
              <p>Detailed changelog for the latest release.</p>
            </div>
          </body>
        </html>
      `;

      const out = await htmlTransform(
        htmlWithPrimaryInOuterHeader,
        "https://example.com/releases",
        baseOptions,
      );
      expect(out).toContain("Release Notes v4");
      expect(out).toContain("Published for production users");
      expect(out).toContain("Detailed changelog");
      expect(out).not.toContain("Ctrl+K");
      expect(out).not.toContain("Home");
    });

    it("distinguishes entity headers from pure navigation headers inside main and article", async () => {
      const html = `
        <html>
          <body>
            <main>
              <header aria-label="Section navigation">
                <a href="/overview">Overview</a>
                <a href="/pricing">Pricing</a>
              </header>
              <header role="banner">
                <p>Dismissible notice without heading</p>
              </header>
              <header class="header">
                <nav><a href="/tab-a">Tab Alpha Navigation</a><a href="/tab-b">Tab Beta Navigation</a></nav>
                <code>Ctrl+K</code>
              </header>
              <div class="header">
                <a href="/a">LinkOne</a>
                <a href="/b">LinkTwo</a>
                <a href="/c">LinkThree</a>
              </div>
              <header>
                <a href="/org/acme">acme</a> / <a href="/org/acme/widget">widget</a>
                <time datetime="2026-12-01">Dec 1, 2026</time>
              </header>
              <article>
                <header>
                  <h2>API Specification</h2>
                  <p>Updated schema details</p>
                </header>
                <p>Primary article text.</p>
              </article>
            </main>
          </body>
        </html>
      `;

      const out = await htmlTransform(html, "https://example.com", baseOptions);
      expect(out).not.toContain("Overview");
      expect(out).not.toContain("Dismissible notice without heading");
      expect(out).not.toContain("Tab Alpha Navigation");
      expect(out).not.toContain("Ctrl+K");
      expect(out).not.toContain("LinkOne");
      expect(out).toContain("acme");
      expect(out).toContain("Dec 1, 2026");
      expect(out).toContain("API Specification");
      expect(out).toContain("Updated schema details");
    });

    it("keeps outside-main headers after primary h1 only when substantive or structured", async () => {
      const longHeaderBody = "Substantive overview copy ".repeat(14);
      const longMainBody = "Primary documentation prose ".repeat(14);
      const html = `
        <html>
          <body>
            <main>
              <h1>Main Guide</h1>
              <p>${longMainBody}</p>
            </main>
            <div class="header">
              <p>${longHeaderBody}</p>
            </div>
            <div id="header">
              <a href="/x">Short link bar</a>
              <a href="/y">Another link</a>
            </div>
          </body>
        </html>
      `;

      const out = await htmlTransform(html, "https://example.com", baseOptions);
      expect(out).toContain("Substantive overview copy");
      expect(out).not.toContain("Short link bar");
    });

    it("exempts sidebar classes carrying layout-modifier tokens while stripping plain sidebar rails", async () => {
      const html = `
        <html>
          <body>
            <div class="page-shell sidebar with-sidebar">
              <p>Wrapped layout content with-sidebar</p>
            </div>
            <div class="side sidebar_layout">
              <p>Wrapped layout content sidebar_layout</p>
            </div>
            <div class="aside layout--sidebar">
              <p>Wrapped layout content layout--sidebar</p>
            </div>
            <div class="sidebar">
              <p>Small plain sidebar rail</p>
            </div>
            <main>
              <p>${"Main body prose for length ".repeat(20)}</p>
            </main>
          </body>
        </html>
      `;

      const out = await htmlTransform(html, "https://example.com", baseOptions);
      expect(out).toContain("Wrapped layout content with-sidebar");
      expect(out).toContain("Wrapped layout content sidebar_layout");
      expect(out).toContain("Wrapped layout content layout--sidebar");
      expect(out).not.toContain("Small plain sidebar rail");
    });

    it("enforces container text-share caps for sidebar (30%), footer (38%), and cookie (55%) when bodyTextChars >= 200", async () => {
      const mainText = "Primary article body text ".repeat(15);
      const bigSidebarText = "Large sidebar primary documentation ".repeat(10);
      const smallSidebarText = "Tiny sidebar promo blurb";

      const sidebarHtml = `
        <html>
          <body>
            <div class="content"><p>${mainText}</p></div>
            <aside class="sidebar"><p>${bigSidebarText}</p></aside>
            <div id="sidebar"><p>${smallSidebarText}</p></div>
          </body>
        </html>
      `;
      const sidebarOut = await htmlTransform(
        sidebarHtml,
        "https://example.com",
        baseOptions,
      );
      expect(sidebarOut).toContain("Large sidebar primary documentation");
      expect(sidebarOut).not.toContain("Tiny sidebar promo blurb");

      const shortPageSidebarHtml = `
        <html>
          <body>
            <div class="content"><p>Short main body.</p></div>
            <div class="sidebar"><p>Short sidebar text that exceeds thirty percent on tiny page.</p></div>
          </body>
        </html>
      `;
      const shortSidebarOut = await htmlTransform(
        shortPageSidebarHtml,
        "https://example.com",
        baseOptions,
      );
      expect(shortSidebarOut).not.toContain("Short sidebar text");

      const footerBase = "Main page body text ".repeat(14);
      const bigFooter = "Substantial footer-class content ".repeat(10);
      const classFooterHtml = `
        <html>
          <body>
            <div class="content"><p>${footerBase}</p></div>
            <div class="footer"><p>${bigFooter}</p></div>
            <div class="bottom"><p>Small bottom bar</p></div>
          </body>
        </html>
      `;
      const classFooterOut = await htmlTransform(
        classFooterHtml,
        "https://example.com",
        baseOptions,
      );
      expect(classFooterOut).toContain("Substantial footer-class content");
      expect(classFooterOut).not.toContain("Small bottom bar");

      const tagFooterHtml = `
        <html>
          <body>
            <div class="content"><p>${footerBase}</p></div>
            <footer><p>${bigFooter}</p></footer>
            <footer class="has-table"><table><tr><td>Spec Table</td></tr></table></footer>
          </body>
        </html>
      `;
      const tagFooterOut = await htmlTransform(
        tagFooterHtml,
        "https://example.com",
        baseOptions,
      );
      expect(tagFooterOut).not.toContain("Substantial footer-class content");
      expect(tagFooterOut).toContain("Spec Table");

      const cookieMain = "Intro line ".repeat(12);
      const bigCookie = "Cookie recipe instructions and ingredients ".repeat(
        10,
      );
      const cookieKeepHtml = `
        <html>
          <body>
            <div class="intro"><p>${cookieMain}</p></div>
            <div class="cookie"><p>${bigCookie}</p></div>
          </body>
        </html>
      `;
      const cookieKeepOut = await htmlTransform(
        cookieKeepHtml,
        "https://example.com",
        baseOptions,
      );
      expect(cookieKeepOut).toContain("Cookie recipe instructions");

      const cookieStripHtml = `
        <html>
          <body>
            <div class="intro"><p>${"Main article paragraph text ".repeat(20)}</p></div>
            <div class="cookie">
              <p>We use cookies for analytics.</p>
              <span style="display: none">${"Hidden padding text ".repeat(40)}</span>
            </div>
            <div class="cookie">
              <main><p>Primary main inside cookie wrapper</p></main>
            </div>
            <div class="advert"><p>Small advert banner</p></div>
          </body>
        </html>
      `;
      const cookieStripOut = await htmlTransform(
        cookieStripHtml,
        "https://example.com",
        baseOptions,
      );
      expect(cookieStripOut).not.toContain("We use cookies for analytics.");
      expect(cookieStripOut).toContain("Primary main inside cookie wrapper");
      expect(cookieStripOut).not.toContain("Small advert banner");

      const advertKeepHtml = `
        <html>
          <body>
            <div class="intro"><p>${"Main intro paragraph text ".repeat(10)}</p></div>
            <div class="advert"><p>${"Large advert-class main article copy ".repeat(10)}</p></div>
          </body>
        </html>
      `;
      const advertKeepOut = await htmlTransform(
        advertKeepHtml,
        "https://example.com",
        baseOptions,
      );
      expect(advertKeepOut).toContain("Large advert-class main article copy");
    });

    it("preserves structured entity metadata sidebars and strips pure link rails or article-internal aside fluff", async () => {
      const html = `
        <html>
          <body>
            <main>
              <h1>Package Overview</h1>
              <p>Core library documentation and usage examples.</p>
              <aside id="dl-meta">
                <dl>
                  <div><dt>License</dt><dd>MIT</dd></div>
                  <div><dt>Version</dt><dd>2.4.0</dd></div>
                </dl>
              </aside>
              <aside id="time-high-links">
                <h2>Releases</h2>
                <a href="/r/1">v2.4.0-release-notes</a>
                <a href="/r/2">v2.3.0-release-notes</a>
                <relative-time datetime="2026-12-15">Dec 15</relative-time>
              </aside>
              <aside id="code-meta">
                <code>pnpm add example-pkg</code>
              </aside>
              <aside id="progress-meta">
                <span role="progressbar" aria-valuenow="82">TypeScript 82%</span>
              </aside>
              <aside id="concise-heading-meta">
                <h3>About</h3>
                <p>Fast zero-dependency parser. <a href="/repo">Source</a></p>
              </aside>
              <aside id="pure-link-rail">
                <h3>Links</h3>
                <a href="/a">First external navigation destination link</a>
                <a href="/b">Second external navigation destination link</a>
                <a href="/c">Third external navigation destination link</a>
              </aside>
              <aside id="time-link-rail-no-heading">
                <a href="/x">First reference link without heading</a>
                <a href="/y">Second reference link without heading</a>
                <a href="/z">Third reference link without heading</a>
                <time datetime="2026-12-01">1h</time>
              </aside>
              <aside id="empty-dl-aside">
                <dl><div>Not a definition pair</div></dl>
              </aside>
              <article>
                <p>Article prose.</p>
                <aside id="article-callout">
                  <h3>Author note</h3>
                  <p>Follow updates online.</p>
                </aside>
              </article>
            </main>
            <aside id="outside-time-meta">
              <h3>Publication Details</h3>
              <p>Updated <time datetime="2026-12-20">Dec 20, 2026</time> by Editorial Team. <a href="/history">History</a></p>
            </aside>
            <aside id="outside-time-link-heavy">
              <h3>Updates</h3>
              <a href="/u/1">First headline link item here</a>
              <a href="/u/2">Second headline link item here</a>
              <time datetime="2026-12-20">1h</time>
            </aside>
          </body>
        </html>
      `;

      const out = await htmlTransform(html, "https://example.com", baseOptions);
      expect(out).toContain("MIT");
      expect(out).toContain("v2.4.0-release-notes");
      expect(out).toContain("Dec 15");
      expect(out).toContain("pnpm add example-pkg");
      expect(out).toContain("TypeScript 82%");
      expect(out).toContain("Fast zero-dependency parser.");
      expect(out).toContain("Publication Details");
      expect(out).not.toContain("First external navigation destination link");
      expect(out).not.toContain("First reference link without heading");
      expect(out).not.toContain("Not a definition pair");
      expect(out).not.toContain("Follow updates online.");
      expect(out).not.toContain("First headline link item here");
    });

    it("always strips explicit boilerplate, cookie, recirculation, and ad sidebars below their share caps even inside main", async () => {
      const mainBody = "Detailed engineering documentation body ".repeat(20);
      const html = `
        <html>
          <body>
            <main>
              <h1>Engineering Guide</h1>
              <p>${mainBody}</p>
              <aside id="cookies" class="cookies">
                <h2>Cookie Notice</h2>
                <p>This site uses cookies with zero links inside main.</p>
                <dl><dt>Analytics</dt><dd>Enabled</dd></dl>
              </aside>
              <aside class="related_posts">
                <article>
                  <h3>Another Story</h3>
                  <p>Recirculation card using article tag.</p>
                </article>
              </aside>
              <aside class="trial-sponsor">
                <dl><dt>Sponsor</dt><dd>National Research Foundation</dd></dl>
              </aside>
              <aside class="newsletter">
                <h3>Weekly Digest</h3>
                <p>Sign up for weekly email updates.</p>
              </aside>
              <aside id="boilerplate-heading-only">
                <h3>Related Posts</h3>
                <p>Additional recommendations <time datetime="2026-12-01">Dec 1</time></p>
              </aside>
              <aside id="nav-aside">
                <nav><a href="/prev">Previous</a><a href="/next">Next</a></nav>
                <p>Navigation rail</p>
              </aside>
            </main>
            <div class="sidebar recommended-posts">
              <p>${"Recommended sidebar copy ".repeat(14)}</p>
            </div>
            <div class="sidebar social-share">
              <p>Share on social channels</p>
            </div>
          </body>
        </html>
      `;

      const out = await htmlTransform(html, "https://example.com", baseOptions);
      expect(out).toContain("Detailed engineering documentation body");
      expect(out).toContain("National Research Foundation");
      expect(out).not.toContain(
        "This site uses cookies with zero links inside main.",
      );
      expect(out).not.toContain("Recirculation card using article tag.");
      expect(out).not.toContain("Sign up for weekly email updates.");
      expect(out).not.toContain("Additional recommendations");
      expect(out).not.toContain("Navigation rail");
      expect(out).not.toContain("Recommended sidebar copy");
      expect(out).not.toContain("Share on social channels");
    });

    it("handles overridden inline styles, empties player frames before share caps, and strips action buttons inside retained headers", async () => {
      const playerNoise = "Player control chrome ".repeat(80);
      const sidebarContent = "Primary documentation sidebar text. ".repeat(10);
      const html = `
        <html>
          <body>
            <div data-original-tag="iframe" src="https://www.youtube.com/embed/abc123">
              <p>${playerNoise}</p>
            </div>
            <main>
              <header class="entity-header">
                <h1>crate-name <small><button type="button">v1.4.2</button></small></h1>
                <button type="button"><span>License:</span><span>MIT</span></button>
                <button type="button">Copy</button>
                <button type="button">Share</button>
              </header>
              <div style="display: none; display: block">
                <p>Visible after display override.</p>
              </div>
              <div class="sidebar">
                <p>${sidebarContent}</p>
                <button type="button">Menu</button>
              </div>
            </main>
          </body>
        </html>
      `;

      const out = await htmlTransform(html, "https://example.com", baseOptions);
      expect(out).toContain("crate-name");
      expect(out).toContain("v1.4.2");
      expect(out).toContain("License:");
      expect(out).toContain("MIT");
      expect(out).toContain("Visible after display override.");
      expect(out).toContain("Primary documentation sidebar text.");
      expect(out).not.toContain("Player control chrome");
      expect(out).not.toContain(">Copy<");
      expect(out).not.toContain(">Share<");
      expect(out).not.toContain(">Menu<");
    });
  });
});
