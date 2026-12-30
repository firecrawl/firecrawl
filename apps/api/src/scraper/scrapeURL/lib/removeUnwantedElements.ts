// TODO: refactor

import type { Cheerio } from "cheerio";
import type { AnyNode, Element } from "domhandler";
import { load } from "cheerio"; // rustified
import type { ScrapeOptions } from "../../../controllers/v2/types";
import type {
  TransformHtmlCheckedResult,
  TransformHtmlOptions,
} from "@mendable/firecrawl-rs";
import { transformHtml, transformHtmlChecked } from "@mendable/firecrawl-rs";
import { logger } from "../../../lib/logger";

const excludeNonMainTags = [
  "header",
  "footer",
  "nav",
  "aside",
  ".header",
  ".top",
  ".navbar",
  "#header",
  ".footer",
  ".bottom",
  "#footer",
  ".sidebar",
  ".side",
  ".aside",
  "#sidebar",
  ".modal",
  ".modal-container",
  ".popup",
  "#modal",
  ".overlay",
  ".ad",
  ".ads",
  ".advert",
  "#ad",
  ".lang-selector",
  ".language",
  "#language-selector",
  ".social",
  ".social-media",
  ".social-links",
  "#social",
  ".menu",
  ".navigation",
  "#nav",
  ".breadcrumbs",
  "#breadcrumbs",
  ".share",
  "#share",
  ".widget",
  "#widget",
  ".cookie",
  "#cookie",
  '[aria-label="Cookie consent" i]',
  '[role="dialog"][aria-hidden="true"]',
  ".grecaptcha-badge",
  '[data-original-tag="iframe"][src*="google.com/recaptcha/"]',
  '[data-original-tag="iframe"][src*="recaptcha.net/recaptcha/"]',
  '[data-original-tag="iframe"][src*="hcaptcha.com"]',
  '[data-original-tag="iframe"][src*="challenges.cloudflare.com"]',
];

// Inlined documents of embedded players hold only player chrome, never page content.
const emptyNonMainFrames = [
  '[data-original-tag="iframe"][src*="player.vimeo.com/"]',
  '[data-original-tag="iframe"][src*="youtube.com/embed/"]',
  '[data-original-tag="iframe"][src*="youtube-nocookie.com/embed/"]',
];

const HAS_IFRAME_CANDIDATE_RE =
  /(?:data-original-tag\s*=\s*["'](?:iframe|frame)["']|<iframe\b|<frame\b)/i;

const AUTO_FRAME_NON_CONTENT_URL_PATTERNS = [
  "doubleclick.net",
  "googlesyndication.com",
  "googleadservices.com",
  "safeframe.googlesyndication.com",
  "adnxs.com",
  "amazon-adsystem.com",
  "criteo.com",
  "taboola.com",
  "outbrain.com",
  "pubmatic.com",
  "rubiconproject.com",
  "openx.net",
  "casalemedia.com",
  "adsafeprotected.com",
  "moatads.com",
  "2mdn.net",
  "adroll.com",
  "adsrvr.org",
  "bidswitch.net",
  "media.net/",
  "yieldmo.com",
  "sharethrough.com",
  "indexww.com",
  "lijit.com",
  "gumgum.com",
  "teads.tv",
  "spotxchange.com",
  "googletagmanager.com",
  "google-analytics.com",
  "analytics.google.com",
  "segment.com",
  "hotjar.com",
  "fullstory.com",
  "clarity.ms",
  "newrelic.com",
  "nr-data.net",
  "sentry.io",
  "datadoghq.com",
  "mixpanel.com",
  "amplitude.com",
  "bat.bing.com",
  "pixel.advertising.com",
  "demdex.net",
  "omtrdc.net",
  "scorecardresearch.com",
  "quantserve.com",
  "bluekai.com",
  "krxd.net",
  "everesttech.net",
  "rlcdn.com",
  "tapad.com",
  "liadm.com",
  "google.com/recaptcha/",
  "recaptcha.net/recaptcha/",
  "hcaptcha.com",
  "challenges.cloudflare.com",
  "geo.captcha-delivery.com",
  "arkoselabs.com",
  "funcaptcha.com",
  "consent.trustarc.com",
  "consentcdn.cookiebot.com",
  "cdn.privacy-mgmt.com",
  "widget.intercom.io",
  "intercom.io",
  "js.driftt.com",
  "drift.com",
  "static.zdassets.com",
  "zendesk.com/embeddable",
  "crisp.chat",
  "tawk.to",
  "livechatinc.com",
  "freshchat.com",
  "js.usemessages.com",
  "olark.com",
  "tidio.co",
  "ada.support",
  "gorgias.chat",
  "qualified.com",
  "platform.twitter.com/widgets",
  "facebook.com/plugins/",
  "connect.facebook.net",
  "platform.linkedin.com",
  "buttons.github.io",
  "accounts.google.com/gsi/",
  "player.vimeo.com/",
  "youtube.com/embed/",
  "youtube-nocookie.com/embed/",
  "open.spotify.com/embed",
  "js.stripe.com",
  "hooks.stripe.com",
  "m.stripe.network",
  "pay.google.com",
  "paypal.com/smart/buttons",
];

const AUTO_FRAME_NON_CONTENT_ATTR_PATTERNS = [
  "google_ads_iframe",
  "aswift_",
  "recaptcha",
  "hcaptcha",
  "intercom",
  "hubspot-messages",
  "sp_message_iframe",
  "cookie-consent",
  "cookie_consent",
  "cookieconsent",
  "cookiebot",
  "onetrust",
  "didomi",
  "advertisement",
  "ad-frame",
  "ad_frame",
  "tracking-pixel",
  "google-analytics",
  "analytics-pixel",
  "analytics-frame",
];

const FRAME_EXCLUDE_SELECTORS = [
  'div[data-original-tag="iframe"]',
  'div[data-original-tag="frame"]',
  "iframe",
  "frame",
];

function parsePxAttr(raw: string | undefined): number | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.endsWith("%")) {
    return null;
  }
  const numeric = trimmed.endsWith("px")
    ? trimmed.slice(0, -2).trim()
    : trimmed;
  if (!numeric) {
    return null;
  }
  const parsed = Number(numeric);
  return Number.isFinite(parsed) ? parsed : null;
}

function hasHiddenFrameStyle(
  style: string | undefined,
  includeZeroOpacity = true,
): boolean {
  if (!style) {
    return false;
  }
  let displayHidden = false;
  let displayImportant = false;
  let visibilityHidden = false;
  let visibilityImportant = false;
  let opacityHidden = false;
  let opacityImportant = false;

  for (const decl of style.split(";")) {
    const colon = decl.indexOf(":");
    if (colon === -1) {
      continue;
    }
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const rawValue = decl.slice(colon + 1).trim();
    const important = /!important$/i.test(rawValue);
    const val = (
      rawValue
        .replace(/\s*!important$/i, "")
        .trim()
        .split(/\s+/)[0] ?? ""
    ).toLowerCase();
    if (!val) {
      continue;
    }
    if (prop === "display") {
      if (important || !displayImportant) {
        displayHidden = val === "none";
        displayImportant = important;
      }
    } else if (prop === "visibility") {
      if (important || !visibilityImportant) {
        visibilityHidden = val === "hidden";
        visibilityImportant = important;
      }
    } else if (includeZeroOpacity && prop === "opacity") {
      const parsed = Number(val);
      if (Number.isFinite(parsed) && (important || !opacityImportant)) {
        opacityHidden = parsed <= 0;
        opacityImportant = important;
      }
    }
  }
  return displayHidden || visibilityHidden || opacityHidden;
}

function isTinyTrackingElement(
  attribs: Record<string, string> | undefined,
): boolean {
  if (!attribs) {
    return false;
  }
  const width = parsePxAttr(attribs.width);
  const height = parsePxAttr(attribs.height);
  return (
    (width !== null && width <= 2) ||
    (height !== null && height <= 2) ||
    (width !== null && height !== null && width <= 10 && height <= 10)
  );
}

function hasMeaningfulRenderedDom(
  soup: ReturnType<typeof load>,
  container: Cheerio<AnyNode>,
): boolean {
  const clone = container.clone();
  clone
    .find(
      'script, style, noscript, template, head, title, meta, [hidden], [aria-hidden="true"]',
    )
    .remove();
  clone.find("[style]").each((_, child) => {
    if (child.type === "tag" && hasHiddenFrameStyle(child.attribs.style)) {
      soup(child).remove();
    }
  });
  let hasRenderedMediaOrInteractive = false;
  clone
    .find("img, video, audio, canvas, svg, table, form, object, embed")
    .each((_, media) => {
      if (media.type === "tag" && !isTinyTrackingElement(media.attribs)) {
        hasRenderedMediaOrInteractive = true;
        return false;
      }
      return undefined;
    });
  if (hasRenderedMediaOrInteractive) {
    return true;
  }
  clone.find("svg").remove();
  return clone.text().trim().length > 0;
}

function isNonContentFrame(
  attribs: Record<string, string> | undefined,
  hasRenderedContent: boolean,
): boolean {
  if (attribs) {
    if ("hidden" in attribs) {
      return true;
    }
    if (attribs["aria-hidden"]?.trim().toLowerCase() === "true") {
      return true;
    }
    if (hasHiddenFrameStyle(attribs.style)) {
      return true;
    }

    if (isTinyTrackingElement(attribs)) {
      return true;
    }

    const src = (attribs.src ?? "").trim().toLowerCase();
    if (
      src.startsWith("javascript:") ||
      src.startsWith("chrome-error://") ||
      AUTO_FRAME_NON_CONTENT_URL_PATTERNS.some(pat => src.includes(pat))
    ) {
      return true;
    }

    for (const key of ["id", "name", "title", "class"]) {
      const val = attribs[key]?.toLowerCase();
      if (
        val &&
        AUTO_FRAME_NON_CONTENT_ATTR_PATTERNS.some(pat => val.includes(pat))
      ) {
        return true;
      }
    }
  }

  return !hasRenderedContent;
}

function filterAutoFramesHtml(html: string): string {
  if (!HAS_IFRAME_CANDIDATE_RE.test(html)) {
    return html;
  }
  const soup = load(html);
  soup(
    'div[data-original-tag="iframe"], div[data-original-tag="frame"], iframe, frame',
  ).each((_, el) => {
    const $el = soup(el);
    let hasRenderedContent = hasMeaningfulRenderedDom(soup, $el);
    if (!hasRenderedContent && el.attribs.srcdoc?.trim()) {
      const srcdocSoup = load(el.attribs.srcdoc);
      hasRenderedContent = hasMeaningfulRenderedDom(
        srcdocSoup,
        srcdocSoup.root(),
      );
    }
    if (isNonContentFrame(el.attribs, hasRenderedContent)) {
      $el.remove();
    }
  });
  return soup.html();
}

// CMS-declared main content containers: nothing inside them is stripped as non-main.
const mainContentRoots = ['[data-cprole="mainContentContainer"]'];

const headerContentAncestors = "main, article";

interface NodeSummary {
  textChars: number;
  linkChars: number;
  startOrder: number;
  endOrder: number;
  inMain: boolean;
  inArticle: boolean;
  hasH1: boolean;
  hasMain: boolean;
  hasArticle: boolean;
  hasTable: boolean;
  hasCode: boolean;
  hasDl: boolean;
  hasTime: boolean;
  hasProgressbar: boolean;
  hasNav: boolean;
  nonBoilerplateHeadings: number;
  boilerplateHeadings: number;
  headingChars: number;
}

interface DomStructureSummary {
  bodyTextChars: number;
  primaryH1Order: number | null;
  nodes: WeakMap<AnyNode, NodeSummary>;
}

type ExplicitBoilerplateGroup = "cookie" | "recirculation" | "promo";

interface ExplicitBoilerplateMatch {
  group: ExplicitBoilerplateGroup;
  shareCap: number;
}

type GuardedSelectorKind =
  | "header"
  | "asideTag"
  | "sidebarClassOrId"
  | "footerTag"
  | "footerClassOrId"
  | "shareCappedBoilerplate";

const MIN_SHARE_GUARD_BODY_CHARS = 200;

const GUARDED_SELECTOR_KIND: ReadonlyMap<string, GuardedSelectorKind> = new Map(
  [
    ["header", "header"],
    [".header", "header"],
    ["#header", "header"],
    ["aside", "asideTag"],
    [".sidebar", "sidebarClassOrId"],
    [".side", "sidebarClassOrId"],
    [".aside", "sidebarClassOrId"],
    ["#sidebar", "sidebarClassOrId"],
    ["footer", "footerTag"],
    [".footer", "footerClassOrId"],
    [".bottom", "footerClassOrId"],
    ["#footer", "footerClassOrId"],
    [".cookie", "shareCappedBoilerplate"],
    ["#cookie", "shareCappedBoilerplate"],
    [".advert", "shareCappedBoilerplate"],
  ],
);

const HEADING_TAG_NAMES = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const MAIN_CONTENT_CONTAINER_CLASSES = new Set(["entry-content", "post-body"]);
const SIDEBAR_CLASS_TOKENS = new Set(["sidebar", "side", "aside"]);
const WHITESPACE_RE = /\s+/g;

const EXPLICIT_BOILERPLATE_GROUPS: ReadonlyArray<{
  group: ExplicitBoilerplateGroup;
  shareCap: number;
  patterns: ReadonlyArray<string>;
}> = [
  {
    group: "cookie",
    shareCap: 0.55,
    patterns: [
      "cookie",
      "gdpr",
      "onetrust",
      "cookiebot",
      "didomi",
      "cybot",
      "cc-banner",
      "cc-window",
      "cky-",
      "consent-banner",
      "consent-modal",
      "consent-sdk",
      "privacy-banner",
    ],
  },
  {
    group: "recirculation",
    shareCap: 0.45,
    patterns: [
      "related-posts",
      "related-articles",
      "related-content",
      "related-stories",
      "related-news",
      "related-links",
      "recommended-posts",
      "recommended-articles",
      "recommended-reading",
      "recirc",
      "more-stories",
      "read-next",
      "up-next",
      "most-popular",
      "most-read",
      "popular-posts",
      "trending-posts",
      "trending-news",
      "outbrain",
      "taboola",
    ],
  },
  {
    group: "promo",
    shareCap: 0.3,
    patterns: [
      "advert",
      "sponsored",
      "billboard",
      "promo-banner",
      "promo-box",
      "promo-card",
      "newsletter",
      "subscribe-box",
      "signup-box",
      "signup-prompt",
      "social-share",
      "share-buttons",
      "share-bar",
      "comments-area",
      "comment-respond",
      "disqus",
    ],
  },
];

const SIDEBAR_LAYOUT_MODIFIER_TOKENS = [
  "with-sidebar",
  "has-sidebar",
  "no-sidebar",
  "sidebar-layout",
  "layout--sidebar",
  "layout-sidebar",
  "sidebarorientation",
  "sidebar-orientation",
  "sidebar-open",
  "sidebar-closed",
  "sidebar-level",
];

const BOILERPLATE_HEADING_EXACT = new Set([
  "related",
  "related posts",
  "related articles",
  "related guides",
  "related courses",
  "related tools",
  "related questions",
  "related topics",
  "related content",
  "related reading",
  "related links",
  "related stories",
  "related news",
  "recommended",
  "recommended posts",
  "recommended articles",
  "recommended reading",
  "you might also like",
  "you may also like",
  "you might also like this video",
  "popular posts",
  "most popular",
  "most read",
  "recent posts",
  "latest news",
  "trending",
  "featured tool",
  "table of contents",
  "on this page",
  "in this article",
  "navigation",
  "menu",
  "newsletter",
  "subscribe",
  "subscribe to our newsletter",
  "sign up for our newsletter",
  "share",
  "share this article",
  "share this post",
  "comments",
  "leave a reply",
  "leave a comment",
  "categories",
  "archives",
  "quick links",
  "follow us",
  "advertisement",
  "sponsored",
  "cookie settings",
  "cookie preferences",
  "privacy preferences",
  "did this page help you",
  "was this page helpful",
  "explore related questions",
  "recently added to this guide",
]);

const BOILERPLATE_HEADING_PREFIXES = [
  "more from ",
  "recommended from ",
  "top comments (",
];

function countNonWhitespaceChars(text: string): number {
  return text.replaceAll(WHITESPACE_RE, "").length;
}

function createEmptyNodeSummary(
  startOrder: number,
  inMain: boolean,
  inArticle: boolean,
): NodeSummary {
  return {
    textChars: 0,
    linkChars: 0,
    startOrder,
    endOrder: startOrder,
    inMain,
    inArticle,
    hasH1: false,
    hasMain: false,
    hasArticle: false,
    hasTable: false,
    hasCode: false,
    hasDl: false,
    hasTime: false,
    hasProgressbar: false,
    hasNav: false,
    nonBoilerplateHeadings: 0,
    boilerplateHeadings: 0,
    headingChars: 0,
  };
}

function isHiddenForSummary(el: Element): boolean {
  if (el.name.toLowerCase() === "svg") {
    return true;
  }
  const attribs = el.attribs;
  if ("hidden" in attribs) {
    return true;
  }
  if (attribs["aria-hidden"]?.trim().toLowerCase() === "true") {
    return true;
  }
  return hasHiddenFrameStyle(attribs.style, false);
}

function isBoilerplateHeading(text: string): boolean {
  const normalized = text
    .replaceAll(WHITESPACE_RE, " ")
    .trim()
    .toLowerCase()
    .replace(/[:?!]+$/, "")
    .trim();
  if (!normalized) {
    return false;
  }
  return (
    BOILERPLATE_HEADING_EXACT.has(normalized) ||
    BOILERPLATE_HEADING_PREFIXES.some(prefix => normalized.startsWith(prefix))
  );
}

function matchExplicitBoilerplate(
  attribs: Record<string, string> | undefined,
): ExplicitBoilerplateMatch | null {
  if (!attribs) {
    return null;
  }
  const fields: Array<string> = [];
  for (const key of ["id", "class", "aria-label"] as const) {
    const val = attribs[key]?.trim().toLowerCase().replaceAll("_", "-");
    if (val) {
      fields.push(val);
    }
  }
  if (fields.length === 0) {
    return null;
  }
  for (const entry of EXPLICIT_BOILERPLATE_GROUPS) {
    if (
      fields.some(field =>
        entry.patterns.some(pattern => field.includes(pattern)),
      )
    ) {
      return { group: entry.group, shareCap: entry.shareCap };
    }
  }
  return null;
}

function isSidebarLayoutModifier(classAttr: string | undefined): boolean {
  if (!classAttr) {
    return false;
  }
  const normalized = classAttr.toLowerCase().replaceAll("_", "-");
  return SIDEBAR_LAYOUT_MODIFIER_TOKENS.some(modifier =>
    normalized.includes(modifier),
  );
}

function exceedsShareCap(
  textChars: number,
  bodyTextChars: number,
  minShare: number,
): boolean {
  return (
    bodyTextChars >= MIN_SHARE_GUARD_BODY_CHARS &&
    textChars / bodyTextChars >= minShare
  );
}

interface TraversalFrame {
  node: AnyNode;
  tag: string | null;
  summary: NodeSummary;
  hasDtOrDd: boolean;
  headingText: string;
  isMain: boolean;
  isArticle: boolean;
  isNav: boolean;
  isFooter: boolean;
  isAnchor: boolean;
  isHeading: boolean;
  nextChildIndex: number;
  children: Array<AnyNode>;
}

function computeDomStructureSummary(
  soup: ReturnType<typeof load>,
): DomStructureSummary {
  const nodes = new WeakMap<AnyNode, NodeSummary>();
  const rootNode = soup("body")[0] ?? soup.root()[0];
  if (!rootNode) {
    return { bodyTextChars: 0, primaryH1Order: null, nodes };
  }

  let order = 0;
  let mainDepth = 0;
  let articleDepth = 0;
  let navDepth = 0;
  let footerDepth = 0;
  let anchorDepth = 0;
  let firstMainH1Order: number | null = null;
  let firstBodyH1Order: number | null = null;
  const headingFrames: Array<TraversalFrame> = [];

  const createFrame = (node: AnyNode): TraversalFrame => {
    const startOrder = ++order;
    if (node.type === "tag") {
      const tag = node.name.toLowerCase();
      const role = (node.attribs.role ?? "").trim().toLowerCase();
      const isMain = tag === "main" || role === "main";
      const isArticle = tag === "article";
      const isNav = tag === "nav" || role === "navigation";
      const isFooter = tag === "footer";
      const isAnchor = tag === "a";
      const isHeading = HEADING_TAG_NAMES.has(tag);
      const summary = createEmptyNodeSummary(
        startOrder,
        mainDepth > 0,
        articleDepth > 0,
      );
      summary.hasMain =
        isMain || hasClassToken(node.attribs, MAIN_CONTENT_CONTAINER_CLASSES);
      summary.hasArticle = isArticle;
      summary.hasTable = tag === "table";
      summary.hasCode = tag === "code" || tag === "pre";
      summary.hasTime = tag === "time" || tag === "relative-time";
      summary.hasProgressbar = role === "progressbar";
      summary.hasNav = isNav;

      if (isMain) {
        mainDepth++;
      }
      if (isArticle) {
        articleDepth++;
      }
      if (isNav) {
        navDepth++;
      }
      if (isFooter) {
        footerDepth++;
      }
      if (isAnchor) {
        anchorDepth++;
      }

      const frame: TraversalFrame = {
        node,
        tag,
        summary,
        hasDtOrDd: tag === "dt" || tag === "dd",
        headingText: "",
        isMain,
        isArticle,
        isNav,
        isFooter,
        isAnchor,
        isHeading,
        nextChildIndex: 0,
        children: node.children,
      };
      if (isHeading) {
        headingFrames.push(frame);
      }
      return frame;
    }

    const children =
      "children" in node && Array.isArray(node.children) ? node.children : [];
    return {
      node,
      tag: null,
      summary: createEmptyNodeSummary(
        startOrder,
        mainDepth > 0,
        articleDepth > 0,
      ),
      hasDtOrDd: false,
      headingText: "",
      isMain: false,
      isArticle: false,
      isNav: false,
      isFooter: false,
      isAnchor: false,
      isHeading: false,
      nextChildIndex: 0,
      children,
    };
  };

  const rootFrame = createFrame(rootNode);
  const stack: Array<TraversalFrame> = [rootFrame];

  while (stack.length > 0) {
    const frame = stack.at(-1);
    if (!frame) {
      break;
    }
    if (frame.nextChildIndex < frame.children.length) {
      const child = frame.children[frame.nextChildIndex++];
      if (child.type === "text") {
        const chars = countNonWhitespaceChars(child.data);
        if (chars > 0) {
          frame.summary.textChars += chars;
          if (anchorDepth > 0) {
            frame.summary.linkChars += chars;
          }
        }
        const activeHeading = headingFrames.at(-1);
        if (activeHeading) {
          activeHeading.headingText += child.data;
        }
      } else if (child.type === "tag" && !isHiddenForSummary(child)) {
        stack.push(createFrame(child));
      }
      continue;
    }

    stack.pop();
    frame.summary.endOrder = order;

    if (frame.tag === "dl" && frame.hasDtOrDd) {
      frame.summary.hasDl = true;
    }

    if (frame.isHeading) {
      headingFrames.pop();
      if (frame.summary.textChars > 0) {
        if (headingFrames.length === 0) {
          frame.summary.headingChars = frame.summary.textChars;
        }
        if (frame.tag === "h1") {
          if (navDepth === 0 && footerDepth === 0) {
            frame.summary.hasH1 = true;
            if (
              frame.summary.inMain &&
              (firstMainH1Order === null ||
                frame.summary.startOrder < firstMainH1Order)
            ) {
              firstMainH1Order = frame.summary.startOrder;
            }
            if (
              firstBodyH1Order === null ||
              frame.summary.startOrder < firstBodyH1Order
            ) {
              firstBodyH1Order = frame.summary.startOrder;
            }
          }
        } else if (
          headingFrames.length === 0 &&
          frame.summary.textChars <= 60
        ) {
          if (isBoilerplateHeading(frame.headingText)) {
            frame.summary.boilerplateHeadings = 1;
          } else {
            frame.summary.nonBoilerplateHeadings = 1;
          }
        }
      }
    }

    if (frame.isMain) {
      mainDepth--;
    }
    if (frame.isArticle) {
      articleDepth--;
    }
    if (frame.isNav) {
      navDepth--;
    }
    if (frame.isFooter) {
      footerDepth--;
    }
    if (frame.isAnchor) {
      anchorDepth--;
    }

    nodes.set(frame.node, frame.summary);

    const parent = stack.at(-1);
    if (parent) {
      parent.summary.textChars += frame.summary.textChars;
      parent.summary.linkChars += frame.summary.linkChars;
      parent.summary.hasH1 = parent.summary.hasH1 || frame.summary.hasH1;
      parent.summary.hasMain = parent.summary.hasMain || frame.summary.hasMain;
      parent.summary.hasArticle =
        parent.summary.hasArticle || frame.summary.hasArticle;
      parent.summary.hasTable =
        parent.summary.hasTable || frame.summary.hasTable;
      parent.summary.hasCode = parent.summary.hasCode || frame.summary.hasCode;
      parent.summary.hasDl = parent.summary.hasDl || frame.summary.hasDl;
      parent.summary.hasTime = parent.summary.hasTime || frame.summary.hasTime;
      parent.summary.hasProgressbar =
        parent.summary.hasProgressbar || frame.summary.hasProgressbar;
      parent.summary.hasNav = parent.summary.hasNav || frame.summary.hasNav;
      parent.summary.nonBoilerplateHeadings +=
        frame.summary.nonBoilerplateHeadings;
      parent.summary.boilerplateHeadings += frame.summary.boilerplateHeadings;
      parent.summary.headingChars += frame.summary.headingChars;
      parent.hasDtOrDd = parent.hasDtOrDd || frame.hasDtOrDd;
    }
  }

  return {
    bodyTextChars: rootFrame.summary.textChars,
    primaryH1Order: firstMainH1Order ?? firstBodyH1Order,
    nodes,
  };
}

function shouldKeepHeader(
  el: Element,
  node: NodeSummary,
  doc: DomStructureSummary,
): boolean {
  const containsPrimaryH1 =
    doc.primaryH1Order !== null &&
    node.startOrder <= doc.primaryH1Order &&
    doc.primaryH1Order <= node.endOrder;

  if (node.hasMain || node.hasArticle || containsPrimaryH1) {
    return true;
  }

  const linkRatio = node.textChars > 0 ? node.linkChars / node.textChars : 0;

  if (node.inMain || node.inArticle) {
    const ariaLabel = (el.attribs["aria-label"] ?? "").trim().toLowerCase();
    const role = (el.attribs.role ?? "").trim().toLowerCase();
    const isPureNavigationHeader =
      ariaLabel.includes("navigation") ||
      ariaLabel.includes("menu") ||
      (role === "banner" && !node.hasH1) ||
      (node.hasNav && !node.hasH1 && !node.hasTable && linkRatio >= 0.7) ||
      (!node.hasH1 &&
        !node.hasCode &&
        !node.hasTable &&
        !node.hasTime &&
        node.nonBoilerplateHeadings === 0 &&
        linkRatio >= 0.75);
    return !isPureNavigationHeader;
  }

  if (doc.primaryH1Order !== null && node.endOrder < doc.primaryH1Order) {
    return false;
  }

  return (
    node.hasH1 ||
    ((node.hasTable || node.hasCode) && !node.hasNav) ||
    (exceedsShareCap(node.textChars, doc.bodyTextChars, 0.3) &&
      !node.hasNav &&
      linkRatio < 0.5)
  );
}

function shouldKeepSidebar(
  el: Element,
  node: NodeSummary,
  doc: DomStructureSummary,
  isClassOrIdMatch: boolean,
): boolean {
  if (node.hasMain || node.hasH1) {
    return true;
  }

  const boilerplateMatch = matchExplicitBoilerplate(el.attribs);
  if (boilerplateMatch !== null) {
    return exceedsShareCap(
      node.textChars,
      doc.bodyTextChars,
      boilerplateMatch.shareCap,
    );
  }

  const hasRichStructure = node.hasArticle || node.hasTable || node.hasCode;

  if (node.hasNav) {
    return (
      hasRichStructure ||
      (isClassOrIdMatch &&
        exceedsShareCap(node.textChars, doc.bodyTextChars, 0.3))
    );
  }

  if (node.boilerplateHeadings > 0 && node.nonBoilerplateHeadings === 0) {
    return false;
  }

  if (hasRichStructure || node.hasDl) {
    return true;
  }

  if (
    (isClassOrIdMatch || node.inMain) &&
    exceedsShareCap(node.textChars, doc.bodyTextChars, 0.3)
  ) {
    return true;
  }

  const linkRatio = node.textChars > 0 ? node.linkChars / node.textChars : 0;

  if (node.inMain && !node.inArticle) {
    return (
      node.hasProgressbar ||
      (node.hasTime &&
        (node.nonBoilerplateHeadings >= 1 || linkRatio < 0.85)) ||
      (node.nonBoilerplateHeadings >= 1 &&
        node.textChars > node.headingChars &&
        linkRatio < 0.9)
    );
  }

  if (!node.inMain && !node.inArticle) {
    return (
      node.hasTime &&
      node.nonBoilerplateHeadings >= 1 &&
      node.textChars > node.headingChars &&
      linkRatio < 0.75
    );
  }

  return false;
}

function shouldKeepFooter(
  kind: "footerTag" | "footerClassOrId",
  node: NodeSummary,
  doc: DomStructureSummary,
): boolean {
  if (node.hasMain || node.hasArticle || node.hasTable || node.hasCode) {
    return true;
  }
  return (
    kind === "footerClassOrId" &&
    exceedsShareCap(node.textChars, doc.bodyTextChars, 0.38)
  );
}

function shouldKeepShareCappedBoilerplate(
  el: Element,
  node: NodeSummary,
  doc: DomStructureSummary,
): boolean {
  if (node.hasMain || node.hasH1) {
    return true;
  }
  const boilerplateMatch = matchExplicitBoilerplate(el.attribs);
  return (
    boilerplateMatch !== null &&
    exceedsShareCap(
      node.textChars,
      doc.bodyTextChars,
      boilerplateMatch.shareCap,
    )
  );
}

function shouldKeepGuardedElement(
  kind: GuardedSelectorKind,
  el: Element,
  doc: DomStructureSummary,
): boolean {
  const hasSidebarLayoutModifier =
    (kind === "sidebarClassOrId" || kind === "asideTag") &&
    isSidebarLayoutModifier(el.attribs.class);
  if (kind === "sidebarClassOrId" && hasSidebarLayoutModifier) {
    return true;
  }
  const node = doc.nodes.get(el);
  if (!node) {
    return false;
  }
  switch (kind) {
    case "header":
      return shouldKeepHeader(el, node, doc);
    case "asideTag":
    case "sidebarClassOrId": {
      const isClassOrIdMatch =
        kind === "sidebarClassOrId" ||
        (!hasSidebarLayoutModifier &&
          (hasClassToken(el.attribs, SIDEBAR_CLASS_TOKENS) ||
            el.attribs.id?.trim().toLowerCase() === "sidebar"));
      return shouldKeepSidebar(el, node, doc, isClassOrIdMatch);
    }
    case "footerTag":
    case "footerClassOrId":
      return shouldKeepFooter(kind, node, doc);
    case "shareCappedBoilerplate":
      return shouldKeepShareCappedBoilerplate(el, node, doc);
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

const HAS_BOILERPLATE_CANDIDATE_RE =
  /(?:href\s*=\s*["']#|headerlink|header-anchor|anchor-link|hash-link|doc-anchor|mdx-header-anchor|td-heading-self-link|sl-anchor-link|role\s*=\s*["'](?:navigation|complementary|banner|contentinfo)["']|data-agent-docs-index|chat-assistant-sheet|table-of-contents|theme-doc-toc|bd-toc|breadcrumb|aria-hidden\s*=\s*["']true["']|aria-label\s*=\s*["'](?:table of contents|on this page|breadcrumb))/i;
const HEADING_TAG_RE = /<h[1-6]\b/gi;

const PERMALINK_CLASSES = new Set([
  "headerlink",
  "header-anchor",
  "anchor",
  "anchor-link",
  "hash-link",
  "doc-anchor",
  "mdx-header-anchor",
  "td-heading-self-link",
  "sl-anchor-link",
]);

const PERMALINK_LABEL_PREFIXES = [
  "permanent link",
  "permalink",
  "link to this heading",
  "link to this section",
  "link for this heading",
  "direct link to",
  "navigate to header",
  "heading self-link",
  "anchor link",
  "section titled",
];

const SKIP_LINK_CLASSES = new Set([
  "skip-link",
  "skip-to-content",
  "skip-to-content-link",
  "skip-main-content",
  "sl-skip-link",
  "md-skip",
  "vpskiplink",
  "mw-jump-link",
]);

const SKIP_LINK_TEXTS = new Set([
  "skip to content",
  "skip to main content",
  "skip to main",
  "skip to primary content",
  "skip to page content",
  "skip to article",
  "skip to article content",
  "skip to navigation",
  "skip to search",
  "skip navigation",
  "jump to content",
  "jump to main content",
  "jump to navigation",
  "jump to search",
]);

const SR_ONLY_CLASSES = new Set(["sr-only", "visually-hidden"]);

const BOILERPLATE_MAIN_SELECTOR = [
  '[role="navigation"]',
  '[role="complementary"]',
  ".breadcrumb",
  "#breadcrumb",
  '[aria-label="Breadcrumb" i]',
  '[aria-label="Breadcrumbs" i]',
  '[aria-label="Table of contents" i]',
  '[aria-label="On this page" i]',
  "#table-of-contents",
  ".table-of-contents",
  ".theme-doc-toc-mobile",
  ".theme-doc-toc-desktop",
  ".bd-toc",
  "[data-agent-docs-index]",
  '.sr-only[aria-hidden="true"]',
  '.visually-hidden[aria-hidden="true"]',
  "#chat-assistant-sheet",
].join(", ");

const BOILERPLATE_OUTSIDE_CONTENT_SELECTOR =
  '[role="banner"], [role="contentinfo"]';

const BOILERPLATE_PROTECTED_DESCENDANTS = "main, article, h1";

export type OnlyMainContentSectionHeadersMode = "off" | "shadow" | "enforce";
export type OnlyMainContentBoilerplateMode = "off" | "shadow" | "enforce";
export type OnlyMainContentMisfireFallbackMode = "off" | "shadow" | "enforce";

export function getOnlyMainContentSectionHeadersMode(
  env: Record<string, string | undefined> = process.env,
): OnlyMainContentSectionHeadersMode {
  const raw = env.ONLY_MAIN_CONTENT_SECTION_HEADERS_MODE?.trim().toLowerCase();
  if (raw === "off" || raw === "enforce" || raw === "shadow") {
    return raw;
  }
  return "shadow";
}

export function getOnlyMainContentBoilerplateMode(
  env: Record<string, string | undefined> = process.env,
): OnlyMainContentBoilerplateMode {
  const raw = env.ONLY_MAIN_CONTENT_BOILERPLATE_MODE?.trim().toLowerCase();
  if (raw === "off" || raw === "enforce" || raw === "shadow") {
    return raw;
  }
  return "shadow";
}

export function getOnlyMainContentMisfireFallbackMode(
  env: Record<string, string | undefined> = process.env,
): OnlyMainContentMisfireFallbackMode {
  const raw = env.ONLY_MAIN_CONTENT_MISFIRE_FALLBACK?.trim().toLowerCase();
  if (raw === "off" || raw === "enforce" || raw === "shadow") {
    return raw;
  }
  return "shadow";
}

function countTagMatches(html: string, pattern: RegExp): number {
  return html.match(pattern)?.length ?? 0;
}

function isTagBoundary(code: number): boolean {
  return (
    code === 62 ||
    code === 32 ||
    code === 9 ||
    code === 10 ||
    code === 13 ||
    code === 47
  );
}

function countHeadingAnchors(html: string): number {
  const lower = html.toLowerCase();
  let count = 0;
  let pos = 0;
  let unclosedMask = 0;

  while (pos < lower.length) {
    const openIdx = lower.indexOf("<h", pos);
    if (openIdx === -1 || openIdx + 3 >= lower.length) {
      break;
    }
    const levelCode = lower.charCodeAt(openIdx + 2);
    const afterCode = lower.charCodeAt(openIdx + 3);
    if (levelCode < 49 || levelCode > 54 || !isTagBoundary(afterCode)) {
      pos = openIdx + 2;
      continue;
    }
    const tagEnd = lower.indexOf(">", openIdx + 3);
    if (tagEnd === -1) {
      break;
    }
    const bit = 1 << (levelCode - 49);
    if ((unclosedMask & bit) !== 0) {
      pos = tagEnd + 1;
      continue;
    }
    const closeTag = `</h${lower[openIdx + 2]}>`;
    const closeIdx = lower.indexOf(closeTag, tagEnd + 1);
    if (closeIdx === -1) {
      unclosedMask |= bit;
      pos = tagEnd + 1;
      continue;
    }
    let scan = tagEnd + 1;
    while (scan < closeIdx) {
      const aIdx = lower.indexOf("<a", scan);
      if (aIdx === -1 || aIdx >= closeIdx) {
        break;
      }
      if (aIdx + 2 < closeIdx && isTagBoundary(lower.charCodeAt(aIdx + 2))) {
        count++;
      }
      scan = aIdx + 2;
    }
    pos = closeIdx + closeTag.length;
  }

  return count;
}

function hasClassToken(
  attribs: Record<string, string> | undefined,
  targets: Set<string>,
): boolean {
  const cls = attribs?.class;
  if (!cls) {
    return false;
  }
  return cls.split(/\s+/).some(tok => targets.has(tok.toLowerCase()));
}

function hasPermalinkLabel(
  attribs: Record<string, string> | undefined,
): boolean {
  if (!attribs) {
    return false;
  }
  for (const key of ["aria-label", "title"]) {
    const val = attribs[key]?.trim().toLowerCase();
    if (val && PERMALINK_LABEL_PREFIXES.some(p => val.startsWith(p))) {
      return true;
    }
  }
  return false;
}

function isPermalinkOnlyText(text: string, allowEmpty: boolean): boolean {
  let visibleGlyphs = 0;
  for (const ch of text) {
    if (/\s/.test(ch)) {
      continue;
    }
    const cp = ch.codePointAt(0);
    if (cp === undefined) {
      continue;
    }
    if (
      cp === 0x20_0b ||
      cp === 0x20_0c ||
      cp === 0x20_0d ||
      cp === 0x20_60 ||
      cp === 0xfe_ff ||
      cp === 0xad ||
      cp === 0xfe_0e ||
      cp === 0xfe_0f
    ) {
      continue;
    }
    const isPua =
      (cp >= 0xe0_00 && cp <= 0xf8_ff) ||
      (cp >= 0xf_00_00 && cp <= 0xf_ff_fd) ||
      (cp >= 0x10_00_00 && cp <= 0x10_ff_fd);
    const isSymbol =
      cp === 0xb6 ||
      cp === 0x23 ||
      cp === 0xa7 ||
      cp === 0x1_f5_17 ||
      cp === 0x26_d3 ||
      cp === 0x26_93;
    if (isPua || isSymbol) {
      visibleGlyphs++;
      if (visibleGlyphs > 2) {
        return false;
      }
      continue;
    }
    return false;
  }
  return allowEmpty || visibleGlyphs > 0;
}

function extractVisibleText(root: AnyNode, skipSrOnly: boolean): string {
  let out = "";
  const stack: Array<AnyNode> =
    "children" in root && Array.isArray(root.children)
      ? [...root.children].reverse()
      : [];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) {
      continue;
    }
    if (node.type === "text") {
      out += node.data;
      continue;
    }
    if (node.type === "tag") {
      if (node.name.toLowerCase() === "svg") {
        continue;
      }
      if (skipSrOnly && hasClassToken(node.attribs, SR_ONLY_CLASSES)) {
        continue;
      }
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push(node.children[i]);
      }
    }
  }
  return out;
}

const forceIncludeMainTags = [
  "#main",
  ...mainContentRoots,
  ".swoogo-cols",
  ".swoogo-text",
  ".swoogo-table-div",
  ".swoogo-space",
  ".swoogo-alert",
  ".swoogo-sponsors",
  ".swoogo-title",
  ".swoogo-tabs",
  ".swoogo-logo",
  ".swoogo-image",
  ".swoogo-button",
  ".swoogo-agenda",
];

const UI_ACTION_BUTTON_WORDS = new Set([
  "copy",
  "copy link",
  "copy code",
  "copied",
  "edit",
  "share",
  "close",
  "dismiss",
  "accept",
  "reject",
  "go",
  "submit",
  "search",
  "sign in",
  "log in",
  "follow",
  "subscribe",
  "menu",
  "toggle",
  "show more",
  "read more",
  "permalink",
]);

function isLabeledMetadataPillText(rawText: string): boolean {
  const nonWsLen = countNonWhitespaceChars(rawText);
  if (nonWsLen === 0 || nonWsLen > 120) {
    return false;
  }
  const trimmed = rawText.trim();
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx <= 0) {
    return false;
  }
  const label = trimmed.slice(0, colonIdx).trim();
  const value = trimmed.slice(colonIdx + 1).trim();
  if (
    label.length < 1 ||
    label.length > 30 ||
    value.length < 1 ||
    value.length > 80 ||
    value.startsWith("//")
  ) {
    return false;
  }
  return /[a-z]/i.test(label) && /^[a-z\s\-_/]+$/i.test(label);
}

function stripActionButtonsInContainers(
  soup: ReturnType<typeof load>,
  containers: Array<AnyNode>,
  mainContentRootSelector: string,
  forceIncludeSelector: string,
): void {
  const seen = new Set<AnyNode>();
  for (const container of containers) {
    soup(container)
      .find("button")
      .each((_, btn) => {
        if (seen.has(btn)) {
          return;
        }
        seen.add(btn);
        const $btn = soup(btn);
        if (
          $btn.closest("pre").length > 0 ||
          $btn.parents(mainContentRootSelector).length > 0 ||
          $btn.is(forceIncludeSelector) ||
          $btn.find(forceIncludeSelector).length > 0 ||
          $btn.find("h1, h2, h3, h4, h5, h6").length > 0
        ) {
          return;
        }
        const hasDescribedImg = $btn
          .find("img[alt]")
          .toArray()
          .some(
            img =>
              img.type === "tag" && (img.attribs.alt ?? "").trim().length > 0,
          );
        if (hasDescribedImg) {
          return;
        }
        const rawText = extractVisibleText(btn, false);
        const nonWsLen = countNonWhitespaceChars(rawText);
        if (nonWsLen > 150) {
          return;
        }
        const normalized = rawText.replaceAll(/\s+/g, " ").trim().toLowerCase();
        if (normalized.length > 0 && UI_ACTION_BUTTON_WORDS.has(normalized)) {
          $btn.remove();
          return;
        }
        if ($btn.find("code").length > 0 || $btn.closest("h1").length > 0) {
          return;
        }
        const heading = $btn.closest("h2, h3, h4, h5, h6")[0];
        if (
          heading &&
          countNonWhitespaceChars(extractVisibleText(heading, false)) ===
            nonWsLen &&
          nonWsLen > 0
        ) {
          return;
        }
        if (isLabeledMetadataPillText(rawText)) {
          return;
        }
        $btn.remove();
      });
  }
}

interface TransformHtmlFlags {
  preserveSectionHeaders: boolean;
  stripPermalinksAndBoilerplate: boolean;
}

const transformHtmlCheerio = (
  html: string,
  url: string,
  scrapeOptions: ScrapeOptions,
  flags: TransformHtmlFlags,
): string => {
  let soup = load(html);

  // Strip inert <template> subtrees before includeTags so selectors like "p" cannot clone them.
  soup("template").remove();

  // remove unwanted elements
  if (
    scrapeOptions.includeTags &&
    scrapeOptions.includeTags.some(x => x.trim().length !== 0)
  ) {
    // Create a new root element to hold the tags to keep
    const newRoot = load("<div></div>")("div");
    scrapeOptions.includeTags.forEach(tag => {
      soup(tag).each((_, element) => {
        newRoot.append(soup(element).clone());
      });
    });

    soup = load(newRoot.html() ?? "");
  }

  soup("script, style, noscript, meta, head").remove();

  if (
    scrapeOptions.excludeTags &&
    scrapeOptions.excludeTags.some(x => x.trim().length !== 0)
  ) {
    scrapeOptions.excludeTags.forEach(tag => {
      let elementsToRemove: Cheerio<AnyNode>;
      if (tag.startsWith("*") && tag.endsWith("*")) {
        let classMatch = false;

        const regexPattern = new RegExp(tag.slice(1, -1), "i");
        elementsToRemove = soup("*").filter((i, element) => {
          if (element.type === "tag") {
            const attributes = element.attribs;
            const tagNameMatches = regexPattern.test(element.name);
            const attributesMatch = Object.keys(attributes).some(attr =>
              regexPattern.test(`${attr}="${attributes[attr]}"`),
            );
            if (tag.startsWith("*.")) {
              classMatch = Object.keys(attributes).some(attr =>
                regexPattern.test(`class="${attributes[attr]}"`),
              );
            }
            return tagNameMatches || attributesMatch || classMatch;
          }
          return false;
        });
      } else {
        elementsToRemove = soup(tag);
      }
      elementsToRemove.remove();
    });
  }

  if (scrapeOptions.onlyMainContent) {
    soup(emptyNonMainFrames.join(",")).empty();

    const domSummary = computeDomStructureSummary(soup);
    const forceIncludeFilter = forceIncludeMainTags
      .map(x => `:not(${x}):not(:has(${x}))`)
      .join("");
    const mainContentRootSelector = mainContentRoots.join(",");
    const retainedGuardedContainers: Array<AnyNode> = [];

    excludeNonMainTags.forEach(tag => {
      const guardedKind = GUARDED_SELECTOR_KIND.get(tag);
      const elementsToRemove = soup(tag)
        .filter(forceIncludeFilter)
        .filter((_, el) => {
          if (soup(el).parents(mainContentRootSelector).length > 0) {
            return false;
          }
          if (
            guardedKind !== undefined &&
            el.type === "tag" &&
            shouldKeepGuardedElement(guardedKind, el, domSummary)
          ) {
            if (
              guardedKind === "header" ||
              guardedKind === "asideTag" ||
              guardedKind === "sidebarClassOrId"
            ) {
              retainedGuardedContainers.push(el);
            }
            return false;
          }
          return true;
        });

      elementsToRemove.remove();
    });

    stripActionButtonsInContainers(
      soup,
      retainedGuardedContainers,
      mainContentRootSelector,
      forceIncludeMainTags.join(", "),
    );

    if (flags.stripPermalinksAndBoilerplate) {
      const forceIncludeSelector = forceIncludeMainTags.join(", ");

      soup("h1 a, h2 a, h3 a, h4 a, h5 a, h6 a").each((_, el) => {
        const $el = soup(el);
        if (
          $el.is(forceIncludeSelector) ||
          $el.find(forceIncludeSelector).length > 0 ||
          $el.find("img, picture").length > 0
        ) {
          return;
        }
        const href = (el.attribs.href ?? "").trim();
        const isFragment = href.startsWith("#");
        const hasPermClass = hasClassToken(el.attribs, PERMALINK_CLASSES);
        if (!isFragment && !(hasPermClass && href.includes("#"))) {
          return;
        }
        const hasMarker = hasPermClass || hasPermalinkLabel(el.attribs);
        const visibleText = extractVisibleText(el, false);
        let shouldRemove = isPermalinkOnlyText(visibleText, hasMarker);
        if (!shouldRemove && hasMarker) {
          const nonSrText = extractVisibleText(el, true);
          if (isPermalinkOnlyText(nonSrText, true)) {
            const heading = $el.closest("h1, h2, h3, h4, h5, h6")[0];
            if (
              heading &&
              extractVisibleText(heading, true).trim().length >
                nonSrText.trim().length
            ) {
              shouldRemove = true;
            }
          }
        }
        if (shouldRemove) {
          $el.remove();
        }
      });

      soup('.sl-heading-wrapper > a.sl-anchor-link[href^="#"]').each(
        (_, el) => {
          const $el = soup(el);
          if (
            $el.is(forceIncludeSelector) ||
            $el.find(forceIncludeSelector).length > 0 ||
            $el.find("img, picture").length > 0
          ) {
            return;
          }
          if (isPermalinkOnlyText(extractVisibleText(el, true), true)) {
            $el.remove();
          }
        },
      );

      soup('a[href^="#"]').each((_, el) => {
        const $el = soup(el);
        if (
          $el.closest("pre, code").length > 0 ||
          $el.parents(mainContentRootSelector).length > 0 ||
          $el.is(forceIncludeSelector) ||
          $el.find(forceIncludeSelector).length > 0 ||
          $el.find("img, picture").length > 0
        ) {
          return;
        }
        const byClass = hasClassToken(el.attribs, SKIP_LINK_CLASSES);
        const byText =
          !byClass &&
          SKIP_LINK_TEXTS.has(
            extractVisibleText(el, false)
              .replaceAll(/\s+/g, " ")
              .trim()
              .toLowerCase(),
          );
        if (byClass || byText) {
          $el.remove();
        }
      });

      soup(BOILERPLATE_MAIN_SELECTOR).each((_, el) => {
        const $el = soup(el);
        if (
          $el.parents(mainContentRootSelector).length > 0 ||
          $el.is(forceIncludeSelector) ||
          $el.find(forceIncludeSelector).length > 0 ||
          $el.is(BOILERPLATE_PROTECTED_DESCENDANTS) ||
          $el.find(BOILERPLATE_PROTECTED_DESCENDANTS).length > 0
        ) {
          return;
        }
        $el.remove();
      });

      const outsideAncestorSelector = `${mainContentRootSelector}, ${headerContentAncestors}`;
      soup(BOILERPLATE_OUTSIDE_CONTENT_SELECTOR).each((_, el) => {
        const $el = soup(el);
        if (
          $el.parents(outsideAncestorSelector).length > 0 ||
          $el.is(forceIncludeSelector) ||
          $el.find(forceIncludeSelector).length > 0 ||
          $el.is(BOILERPLATE_PROTECTED_DESCENDANTS) ||
          $el.find(BOILERPLATE_PROTECTED_DESCENDANTS).length > 0
        ) {
          return;
        }
        $el.remove();
      });
    }
  }

  // always return biggest image
  soup("img[srcset]").each((_, el) => {
    const sizes = el.attribs.srcset.split(",").map(x => {
      const tok = x.trim().split(" ");
      return {
        url: tok[0],
        size: Number.parseInt((tok[1] ?? "1x").slice(0, -1), 10),
        isX: (tok[1] ?? "").endsWith("x"),
      };
    });

    if (sizes.every(x => x.isX) && el.attribs.src) {
      sizes.push({
        url: el.attribs.src,
        size: 1,
        isX: true,
      });
    }

    sizes.sort((a, b) => b.size - a.size);

    el.attribs.src = sizes[0]?.url;
  });

  // absolute links
  soup("img[src]").each((_, el) => {
    try {
      el.attribs.src = new URL(el.attribs.src, url).href;
    } catch {
      // Leave malformed src unchanged.
    }
  });
  soup("a[href]").each((_, el) => {
    try {
      el.attribs.href = new URL(el.attribs.href, url).href;
    } catch {
      // Leave malformed href unchanged.
    }
  });

  return soup.html();
};

type MisfireFallbackStatus = "recovered" | "no_recovery" | "error";

interface MisfireTelemetryMeta {
  canonicalLog: "only_main_content_misfire";
  module: "scrapeURL";
  method: "htmlTransform";
  mode: Exclude<OnlyMainContentMisfireFallbackMode, "off">;
  fallback_status: MisfireFallbackStatus;
  text_before_chars: number;
  text_after_chars: number;
  retention_percent: number;
  baseline_html_len: number;
  fallback_html_len?: number;
  html_len_delta?: number;
  fallback_text_chars?: number;
  text_chars_delta?: number;
  shadow_duration_ms?: number;
}

const logMisfireTelemetry = (
  mode: Exclude<OnlyMainContentMisfireFallbackMode, "off">,
  result: TransformHtmlCheckedResult,
  fallbackStatus: MisfireFallbackStatus,
  shadowDurationMs?: number,
): void => {
  const meta: MisfireTelemetryMeta = {
    canonicalLog: "only_main_content_misfire",
    module: "scrapeURL",
    method: "htmlTransform",
    mode,
    fallback_status: fallbackStatus,
    text_before_chars: result.textBeforeChars,
    text_after_chars: result.textAfterChars,
    retention_percent: result.retentionPercent,
    baseline_html_len: result.baselineHtmlLen,
  };
  if (fallbackStatus !== "error") {
    const fallbackHtmlLen = result.fallbackHtmlLen ?? result.baselineHtmlLen;
    const fallbackTextChars = result.fallbackTextChars ?? result.textAfterChars;
    meta.fallback_html_len = fallbackHtmlLen;
    meta.html_len_delta = fallbackHtmlLen - result.baselineHtmlLen;
    meta.fallback_text_chars = fallbackTextChars;
    meta.text_chars_delta = fallbackTextChars - result.textAfterChars;
  }
  if (shadowDurationMs !== undefined) {
    meta.shadow_duration_ms = shadowDurationMs;
  }
  logger.info("only_main_content_misfire", meta);
};

const runMisfireFallbackShadow = async (
  opts: TransformHtmlOptions,
  baselineResult: TransformHtmlCheckedResult,
): Promise<void> => {
  const startedAt = performance.now();
  try {
    const candidate = await transformHtmlChecked(opts, true);
    const shadowDurationMs =
      Math.round((performance.now() - startedAt) * 100) / 100;
    if (candidate.mainContentMisfired) {
      logMisfireTelemetry("shadow", candidate, "recovered", shadowDurationMs);
    } else {
      logMisfireTelemetry(
        "shadow",
        baselineResult,
        "no_recovery",
        shadowDurationMs,
      );
    }
  } catch {
    const shadowDurationMs =
      Math.round((performance.now() - startedAt) * 100) / 100;
    logMisfireTelemetry("shadow", baselineResult, "error", shadowDurationMs);
  }
};

const transformHtmlSingle = async (
  html: string,
  url: string,
  scrapeOptions: ScrapeOptions,
  flags: TransformHtmlFlags,
  suppressFallbackWarn = false,
  misfireMode: OnlyMainContentMisfireFallbackMode = "off",
): Promise<string> => {
  const effectiveExcludeTags = [
    ...(scrapeOptions.excludeTags ?? [])
      .map(x => x.trim())
      .filter(x => x.length !== 0),
    ...(scrapeOptions.includeFrames === false ? FRAME_EXCLUDE_SELECTORS : []),
  ];

  const opts: TransformHtmlOptions = {
    html,
    url,
    includeTags: (scrapeOptions.includeTags ?? [])
      .map(x => x.trim())
      .filter(x => x.length !== 0),
    excludeTags: effectiveExcludeTags,
    onlyMainContent: scrapeOptions.onlyMainContent,
    preserveSectionHeaders: flags.preserveSectionHeaders,
    stripPermalinksAndBoilerplate: flags.stripPermalinksAndBoilerplate,
  };

  try {
    if (!opts.onlyMainContent || misfireMode === "off") {
      return await transformHtml(opts);
    }
    const result = await transformHtmlChecked(opts, misfireMode === "enforce");
    if (result.mainContentMisfired) {
      if (misfireMode === "enforce") {
        logMisfireTelemetry("enforce", result, "recovered");
      } else {
        // Run fallback measurement detached so shadow mode adds no scrape latency.
        void runMisfireFallbackShadow(opts, result).catch(() => {});
      }
    }
    return result.html;
  } catch (error: unknown) {
    if (!suppressFallbackWarn) {
      logger.warn(
        "Failed to call html-transformer! Falling back to cheerio...",
        {
          error,
          module: "scrapeURL",
          method: "htmlTransform",
        },
      );
    }
  }

  return transformHtmlCheerio(
    html,
    url,
    scrapeOptions.includeFrames === false
      ? { ...scrapeOptions, excludeTags: effectiveExcludeTags }
      : scrapeOptions,
    flags,
  );
};

const runBoilerplateShadow = async (
  html: string,
  url: string,
  scrapeOptions: ScrapeOptions,
  baseline: string,
): Promise<void> => {
  const startedAt = performance.now();
  const candidate = await transformHtmlSingle(
    html,
    url,
    scrapeOptions,
    { preserveSectionHeaders: false, stripPermalinksAndBoilerplate: true },
    true,
  );
  const shadowDurationMs =
    Math.round((performance.now() - startedAt) * 100) / 100;

  if (candidate !== baseline) {
    const baselineHeadingCount = countTagMatches(baseline, HEADING_TAG_RE);
    const candidateHeadingCount = countTagMatches(candidate, HEADING_TAG_RE);
    const baselineHeadingAnchorCount = countHeadingAnchors(baseline);
    const candidateHeadingAnchorCount = countHeadingAnchors(candidate);

    logger.info("only_main_content_boilerplate_shadow", {
      canonicalLog: "only_main_content_boilerplate_shadow",
      mode: "shadow",
      baseline_html_len: baseline.length,
      candidate_html_len: candidate.length,
      html_len_delta: candidate.length - baseline.length,
      baseline_heading_count: baselineHeadingCount,
      candidate_heading_count: candidateHeadingCount,
      heading_count_delta: candidateHeadingCount - baselineHeadingCount,
      baseline_heading_anchor_count: baselineHeadingAnchorCount,
      candidate_heading_anchor_count: candidateHeadingAnchorCount,
      heading_anchor_count_delta:
        candidateHeadingAnchorCount - baselineHeadingAnchorCount,
      shadow_duration_ms: shadowDurationMs,
    });
  }
};

export const htmlTransform = async (
  html: string,
  url: string,
  scrapeOptions: ScrapeOptions,
) => {
  const preparedHtml =
    scrapeOptions.includeFrames === "auto" ? filterAutoFramesHtml(html) : html;

  if (!scrapeOptions.onlyMainContent) {
    return transformHtmlSingle(preparedHtml, url, scrapeOptions, {
      preserveSectionHeaders: false,
      stripPermalinksAndBoilerplate: false,
    });
  }

  const boilerplateMode = getOnlyMainContentBoilerplateMode();
  const misfireMode = getOnlyMainContentMisfireFallbackMode();
  const enforceBoilerplate = boilerplateMode === "enforce";

  const baseline = await transformHtmlSingle(
    preparedHtml,
    url,
    scrapeOptions,
    {
      preserveSectionHeaders: false,
      stripPermalinksAndBoilerplate: enforceBoilerplate,
    },
    false,
    misfireMode,
  );

  if (
    boilerplateMode === "shadow" &&
    HAS_BOILERPLATE_CANDIDATE_RE.test(preparedHtml)
  ) {
    void runBoilerplateShadow(preparedHtml, url, scrapeOptions, baseline).catch(
      () => {},
    );
  }

  return baseline;
};
