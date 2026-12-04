import { describe, expect, it, vi } from "vitest";
import { scrapeOptions } from "../../../../controllers/v2/types";

vi.mock("@mendable/firecrawl-rs", () => ({
  transformHtml: vi.fn().mockRejectedValue(new Error("force cheerio fallback")),
}));

import { htmlTransform } from "../removeUnwantedElements";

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

  it("keeps everything inside a CivicPlus main content container and drops its loading shell", async () => {
    const html = `
      <html>
        <body>
          <div id="divAjaxProgress" style="display: none;"><p>Ajax loading shell</p></div>
          <nav id="secondaryNav"><a href="/1">Department nav</a></nav>
          <div class="widget widgetGraphicLinks"><p>Footer social widget</p></div>
          <div data-cprole="mainContentContainer" id="moduleContent">
            <div class="cp-Splash-wrapper"><h2>Inner splash title</h2></div>
            <div class="widget editor pageStyles"><p>Property tax editor content</p></div>
            <nav class="widget widgetPages"><a href="/170">Human Resources subpage</a></nav>
          </div>
          <div id="SplashMessageWrapper" class="cp-Splash-wrapper">
            <div role="dialog" class="hidden cp-Splash"><h2>Splash loading title</h2></div>
          </div>
        </body>
      </html>
    `;

    const mainOnly = await htmlTransform(
      html,
      "https://example.com",
      baseOptions,
    );
    expect(mainOnly).toContain("Property tax editor content");
    expect(mainOnly).toContain("Human Resources subpage");
    expect(mainOnly).not.toContain("Ajax loading shell");
    expect(mainOnly).not.toContain("Splash loading title");
    expect(mainOnly).not.toContain("Inner splash title");
    expect(mainOnly).not.toContain("Department nav");
    expect(mainOnly).not.toContain("Footer social widget");
  });

  it("leaves loading-shell selectors alone on pages without a main content root", async () => {
    const html = `
      <html>
        <body>
          <main><p>Article body</p></main>
          <div id="divAjaxProgress"><p>Unrelated progress text</p></div>
        </body>
      </html>
    `;

    const mainOnly = await htmlTransform(
      html,
      "https://example.com",
      baseOptions,
    );
    expect(mainOnly).toContain("Article body");
    expect(mainOnly).toContain("Unrelated progress text");
  });
});
