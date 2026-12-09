import { afterEach, describe, expect, it, vi } from "vitest";
import { scrapeOptions } from "../../../../controllers/v2/types";

vi.mock("@mendable/firecrawl-rs", () => ({
  transformHtml: vi.fn().mockRejectedValue(new Error("force cheerio fallback")),
}));

import { logger } from "../../../../lib/logger";
import {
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

      const calls = infoSpy.mock.calls as unknown[][];
      const shadowCall = calls.find(
        ([msg]) => msg === "only_main_content_section_headers_shadow",
      );
      expect(shadowCall).toBeDefined();
      const meta = shadowCall?.[1] as Record<string, unknown>;
      expect(meta.canonicalLog).toBe(
        "only_main_content_section_headers_shadow",
      );
      expect(meta.mode).toBe("shadow");
      expect(Number(meta.html_len_delta)).toBeGreaterThan(0);
      expect(meta.h1_count_delta).toBe(2);
      expect(meta.heading_count_delta).toBe(3);
      expect(typeof meta.shadow_duration_ms).toBe("number");
      expect(JSON.stringify(meta)).not.toContain("Main Page Title");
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
      const calls = infoSpy.mock.calls as unknown[][];
      expect(
        calls.some(
          ([msg]) => msg === "only_main_content_section_headers_shadow",
        ),
      ).toBe(false);
    });
  });
});
