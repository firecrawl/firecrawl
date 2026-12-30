use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use kuchikiki::{
  ElementData, NodeDataRef, NodeRef,
  iter::{NodeEdge, NodeIterator},
};

const MIN_SHARE_CAP_BODY_CHARS: usize = 200;
const COOKIE_SHARE_CAP_PERCENT: usize = 55;
const RECIRC_SHARE_CAP_PERCENT: usize = 45;
const PROMO_SHARE_CAP_PERCENT: usize = 30;
const SIDEBAR_SHARE_CAP_PERCENT: usize = 30;
const FOOTER_SHARE_CAP_PERCENT: usize = 38;
const HEADER_SHARE_CAP_PERCENT: usize = 30;
const FALLBACK_SHARE_CAP_BODY_CHARS: usize = 400;
const MAX_HEADING_CAPTURE_BYTES: usize = 256;

const COOKIE_ATTR_TOKENS: &[&str] = &[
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
];

const RECIRC_ATTR_TOKENS: &[&str] = &[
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
];

const PROMO_ATTR_TOKENS: &[&str] = &[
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
];

const SIDEBAR_UTILITY_PREFIXES: &[&str] = &[
  "bg-", "text-", "border-", "ring-", "fill-", "stroke-", "shadow-", "from-", "to-", "via-",
  "has-", "with-",
];

const SIDEBAR_LAYOUT_MODIFIERS: &[&str] = &[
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

const BOILERPLATE_HEADINGS: &[&str] = &[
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
];

const BOILERPLATE_HEADING_PREFIXES: &[&str] =
  &["more from ", "recommended from ", "top comments ("];

const UI_ACTION_WORDS: &[&str] = &[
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
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BoilerplateKind {
  Cookie,
  Recirc,
  PromoOrChrome,
}

impl BoilerplateKind {
  pub(crate) fn share_cap_percent(self) -> usize {
    match self {
      Self::Cookie => COOKIE_SHARE_CAP_PERCENT,
      Self::Recirc => RECIRC_SHARE_CAP_PERCENT,
      Self::PromoOrChrome => PROMO_SHARE_CAP_PERCENT,
    }
  }
}

#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct NodeSummary {
  pub(crate) text_chars: usize,
  pub(crate) link_chars: usize,
  pub(crate) start_order: usize,
  pub(crate) end_order: usize,
  pub(crate) in_main: bool,
  pub(crate) in_article: bool,
  pub(crate) has_h1: bool,
  pub(crate) has_main: bool,
  pub(crate) has_article: bool,
  pub(crate) has_table: bool,
  pub(crate) has_code: bool,
  pub(crate) has_dl: bool,
  pub(crate) has_time: bool,
  pub(crate) has_progressbar: bool,
  pub(crate) has_nav: bool,
  pub(crate) non_boilerplate_headings: u16,
  pub(crate) boilerplate_headings: u16,
  pub(crate) heading_chars: usize,
}

impl NodeSummary {
  fn contains(&self, other: &NodeSummary) -> bool {
    self.start_order <= other.start_order && other.end_order <= self.end_order
  }

  fn overlaps(&self, other: &NodeSummary) -> bool {
    self.contains(other) || other.contains(self)
  }

  fn link_ratio_at_least(&self, percent: usize) -> bool {
    self.text_chars > 0
      && self.link_chars.saturating_mul(100) >= self.text_chars.saturating_mul(percent)
  }

  fn link_ratio_below(&self, percent: usize) -> bool {
    self.text_chars == 0
      || self.link_chars.saturating_mul(100) < self.text_chars.saturating_mul(percent)
  }
}

#[derive(Debug, Default)]
pub(crate) struct DomSummary {
  nodes: HashMap<usize, NodeSummary>,
  pub(crate) body_text_chars: usize,
  pub(crate) primary_h1_order: Option<usize>,
}

#[derive(Debug)]
struct TraversalFrame {
  key: usize,
  summary: NodeSummary,
  is_body: bool,
  is_main: bool,
  is_article: bool,
  is_nav: bool,
  is_footer: bool,
  is_link: bool,
  is_dl: bool,
  heading_level: u8,
  in_body_at_start: bool,
  in_nav_or_footer_at_start: bool,
}

#[derive(Debug)]
struct ActiveHeading {
  non_ws_chars: usize,
  text: String,
}

pub(crate) fn node_key(node: &NodeRef) -> usize {
  Rc::as_ptr(&node.0) as usize
}

fn parse_style_value(val: &str) -> (&str, bool) {
  let trimmed = val.trim();
  let Some(split_at) = trimmed.len().checked_sub(10) else {
    return (trimmed, false);
  };
  match (trimmed.get(..split_at), trimmed.get(split_at..)) {
    (Some(head), Some(tail)) if tail.eq_ignore_ascii_case("!important") => (head.trim(), true),
    _ => (trimmed, false),
  }
}

pub(crate) fn has_hidden_inline_style(style: &str) -> bool {
  let mut display_hidden = false;
  let mut display_important = false;
  let mut visibility_hidden = false;
  let mut visibility_important = false;

  for decl in style.split(';') {
    let Some((prop, raw_val)) = decl.split_once(':') else {
      continue;
    };
    let prop = prop.trim();
    let (val, important) = parse_style_value(raw_val);
    if val.is_empty() {
      continue;
    }
    if prop.eq_ignore_ascii_case("display") {
      if important || !display_important {
        display_hidden = val.eq_ignore_ascii_case("none");
        display_important = important;
      }
    } else if prop.eq_ignore_ascii_case("visibility") && (important || !visibility_important) {
      visibility_hidden = val.eq_ignore_ascii_case("hidden");
      visibility_important = important;
    }
  }

  display_hidden || visibility_hidden
}

fn is_skipped_element(el: &ElementData) -> bool {
  let tag = el.name.local.as_ref();
  if matches!(tag, "script" | "style" | "noscript" | "template" | "svg") {
    return true;
  }
  let attrs = el.attributes.borrow();
  attrs.get("hidden").is_some()
    || attrs
      .get("aria-hidden")
      .is_some_and(|v| v.trim().eq_ignore_ascii_case("true"))
    || attrs.get("style").is_some_and(has_hidden_inline_style)
}

fn heading_level(tag: &str) -> u8 {
  match tag {
    "h1" => 1,
    "h2" => 2,
    "h3" => 3,
    "h4" => 4,
    "h5" => 5,
    "h6" => 6,
    _ => 0,
  }
}

pub(crate) fn has_class_token_ci(el: &ElementData, targets: &[&str]) -> bool {
  el.attributes.borrow().get("class").is_some_and(|cls| {
    cls
      .split_whitespace()
      .any(|tok| targets.iter().any(|t| tok.eq_ignore_ascii_case(t)))
  })
}

fn has_role_ci(el: &ElementData, expected: &str) -> bool {
  el.attributes
    .borrow()
    .get("role")
    .is_some_and(|r| r.trim().eq_ignore_ascii_case(expected))
}

fn normalize_attr_value(val: &str) -> String {
  val.to_ascii_lowercase().replace('_', "-")
}

pub(crate) fn normalize_ws_lower(text: &str) -> String {
  let mut out = String::new();
  for word in text.split_whitespace() {
    if !out.is_empty() {
      out.push(' ');
    }
    out.push_str(&word.to_ascii_lowercase());
  }
  out
}

pub(crate) fn is_boilerplate_heading(text: &str) -> bool {
  let normalized = normalize_ws_lower(text);
  let trimmed = normalized.trim_end_matches([':', '?', '!']).trim();
  BOILERPLATE_HEADINGS.contains(&trimmed)
    || BOILERPLATE_HEADING_PREFIXES
      .iter()
      .any(|prefix| trimmed.starts_with(prefix))
}

impl DomSummary {
  pub(crate) fn analyze(document: &NodeRef) -> Self {
    let mut nodes: HashMap<usize, NodeSummary> = HashMap::new();
    let mut stack: Vec<TraversalFrame> = Vec::new();
    let mut dl_has_item: Vec<bool> = Vec::new();
    let mut active_headings: Vec<ActiveHeading> = Vec::new();

    let mut tick: usize = 0;
    let mut skip_depth: usize = 0;
    let mut body_depth: usize = 0;
    let mut main_depth: usize = 0;
    let mut article_depth: usize = 0;
    let mut nav_depth: usize = 0;
    let mut footer_depth: usize = 0;
    let mut link_depth: usize = 0;
    let mut heading_depth: usize = 0;

    let mut body_text_chars: usize = 0;
    let mut saw_body = false;
    let mut root_text_chars: usize = 0;
    let mut first_main_h1: Option<usize> = None;
    let mut first_body_h1: Option<usize> = None;

    for edge in document.traverse() {
      match edge {
        NodeEdge::Start(node) => {
          if let Some(el) = node.as_element() {
            if skip_depth > 0 {
              skip_depth = skip_depth.saturating_add(1);
              continue;
            }
            if is_skipped_element(el) {
              skip_depth = 1;
              continue;
            }

            tick = tick.saturating_add(1);
            let tag = el.name.local.as_ref();
            let is_body = tag == "body";
            let is_main = tag == "main" || has_role_ci(el, "main");
            let is_article = tag == "article";
            let is_nav = tag == "nav" || has_role_ci(el, "navigation");
            let is_footer = tag == "footer";
            let is_link = tag == "a";
            let is_dl = tag == "dl";
            let h_level = heading_level(tag);

            if let ("dt" | "dd", Some(top_dl)) = (tag, dl_has_item.last_mut()) {
              *top_dl = true;
            }

            let summary = NodeSummary {
              start_order: tick,
              in_main: main_depth > 0,
              in_article: article_depth > 0,
              has_main: is_main || has_class_token_ci(el, &["entry-content", "post-body"]),
              has_article: is_article,
              has_table: tag == "table",
              has_code: tag == "code" || tag == "pre",
              has_time: tag == "time" || tag == "relative-time",
              has_progressbar: has_role_ci(el, "progressbar"),
              has_nav: is_nav,
              ..NodeSummary::default()
            };

            let frame = TraversalFrame {
              key: node_key(&node),
              summary,
              is_body,
              is_main,
              is_article,
              is_nav,
              is_footer,
              is_link,
              is_dl,
              heading_level: h_level,
              in_body_at_start: body_depth > 0 || is_body,
              in_nav_or_footer_at_start: nav_depth > 0 || footer_depth > 0 || is_nav || is_footer,
            };

            if is_body {
              body_depth = body_depth.saturating_add(1);
            }
            if is_main {
              main_depth = main_depth.saturating_add(1);
            }
            if is_article {
              article_depth = article_depth.saturating_add(1);
            }
            if is_nav {
              nav_depth = nav_depth.saturating_add(1);
            }
            if is_footer {
              footer_depth = footer_depth.saturating_add(1);
            }
            if is_link {
              link_depth = link_depth.saturating_add(1);
            }
            if is_dl {
              dl_has_item.push(false);
            }
            if h_level > 0 {
              heading_depth = heading_depth.saturating_add(1);
              active_headings.push(ActiveHeading {
                non_ws_chars: 0,
                text: String::new(),
              });
            }

            stack.push(frame);
          } else if let Some(text_cell) = (skip_depth == 0).then(|| node.as_text()).flatten() {
            let text_ref = text_cell.borrow();
            let non_ws = text_ref.chars().filter(|c| !c.is_whitespace()).count();
            if let Some(top) = stack.last_mut() {
              top.summary.text_chars = top.summary.text_chars.saturating_add(non_ws);
              if link_depth > 0 {
                top.summary.link_chars = top.summary.link_chars.saturating_add(non_ws);
              }
              if heading_depth > 0 {
                top.summary.heading_chars = top.summary.heading_chars.saturating_add(non_ws);
              }
            } else {
              root_text_chars = root_text_chars.saturating_add(non_ws);
            }

            if let Some(heading) = active_headings.last_mut() {
              heading.non_ws_chars = heading.non_ws_chars.saturating_add(non_ws);
              for ch in text_ref.chars() {
                if heading.text.len().saturating_add(ch.len_utf8()) > MAX_HEADING_CAPTURE_BYTES {
                  break;
                }
                heading.text.push(ch);
              }
            }
          }
        }
        NodeEdge::End(node) => {
          if node.as_element().is_none() {
            continue;
          }
          if skip_depth > 0 {
            skip_depth = skip_depth.saturating_sub(1);
            continue;
          }

          let Some(mut frame) = stack.pop() else {
            continue;
          };

          tick = tick.saturating_add(1);
          frame.summary.end_order = tick;

          if frame.is_body {
            body_depth = body_depth.saturating_sub(1);
            saw_body = true;
            body_text_chars = body_text_chars.max(frame.summary.text_chars);
          }
          if frame.is_main {
            main_depth = main_depth.saturating_sub(1);
          }
          if frame.is_article {
            article_depth = article_depth.saturating_sub(1);
          }
          if frame.is_nav {
            nav_depth = nav_depth.saturating_sub(1);
          }
          if frame.is_footer {
            footer_depth = footer_depth.saturating_sub(1);
          }
          if frame.is_link {
            link_depth = link_depth.saturating_sub(1);
          }
          if frame.is_dl && dl_has_item.pop().unwrap_or(false) {
            frame.summary.has_dl = true;
          }
          if frame.heading_level > 0 {
            heading_depth = heading_depth.saturating_sub(1);
            if let Some(active) = active_headings.pop() {
              if frame.heading_level == 1 {
                if active.non_ws_chars > 0 && !frame.in_nav_or_footer_at_start {
                  frame.summary.has_h1 = true;
                  let order = frame.summary.start_order;
                  if frame.summary.in_main {
                    first_main_h1 = Some(first_main_h1.map_or(order, |prev| prev.min(order)));
                  }
                  if frame.in_body_at_start {
                    first_body_h1 = Some(first_body_h1.map_or(order, |prev| prev.min(order)));
                  }
                }
              } else if (1..=60).contains(&active.non_ws_chars) {
                if is_boilerplate_heading(&active.text) {
                  frame.summary.boilerplate_headings =
                    frame.summary.boilerplate_headings.saturating_add(1);
                } else {
                  frame.summary.non_boilerplate_headings =
                    frame.summary.non_boilerplate_headings.saturating_add(1);
                }
              }
            }
          }

          let finished = frame.summary;
          nodes.insert(frame.key, finished);

          if let Some(parent) = stack.last_mut() {
            parent.summary.text_chars = parent
              .summary
              .text_chars
              .saturating_add(finished.text_chars);
            parent.summary.link_chars = parent
              .summary
              .link_chars
              .saturating_add(finished.link_chars);
            parent.summary.heading_chars = parent
              .summary
              .heading_chars
              .saturating_add(finished.heading_chars);
            parent.summary.has_h1 |= finished.has_h1;
            parent.summary.has_main |= finished.has_main;
            parent.summary.has_article |= finished.has_article;
            parent.summary.has_table |= finished.has_table;
            parent.summary.has_code |= finished.has_code;
            parent.summary.has_dl |= finished.has_dl;
            parent.summary.has_time |= finished.has_time;
            parent.summary.has_progressbar |= finished.has_progressbar;
            parent.summary.has_nav |= finished.has_nav;
            parent.summary.non_boilerplate_headings = parent
              .summary
              .non_boilerplate_headings
              .saturating_add(finished.non_boilerplate_headings);
            parent.summary.boilerplate_headings = parent
              .summary
              .boilerplate_headings
              .saturating_add(finished.boilerplate_headings);
          } else {
            root_text_chars = root_text_chars.saturating_add(finished.text_chars);
          }
        }
      }
    }

    Self {
      nodes,
      body_text_chars: if saw_body {
        body_text_chars
      } else {
        root_text_chars
      },
      primary_h1_order: first_main_h1.or(first_body_h1),
    }
  }

  pub(crate) fn get(&self, node: &NodeRef) -> Option<NodeSummary> {
    self.nodes.get(&node_key(node)).copied()
  }

  pub(crate) fn contains_primary_h1(&self, summary: &NodeSummary) -> bool {
    self
      .primary_h1_order
      .is_some_and(|h1| summary.start_order <= h1 && h1 <= summary.end_order)
  }

  pub(crate) fn is_before_primary_h1(&self, summary: &NodeSummary) -> bool {
    self
      .primary_h1_order
      .is_some_and(|h1| summary.end_order < h1)
  }

  pub(crate) fn exceeds_share_cap(&self, summary: &NodeSummary, min_percent: usize) -> bool {
    self.body_text_chars >= MIN_SHARE_CAP_BODY_CHARS
      && summary.text_chars.saturating_mul(100) >= self.body_text_chars.saturating_mul(min_percent)
  }
}

pub(crate) fn classify_boilerplate(el: &ElementData) -> Option<BoilerplateKind> {
  let attrs = el.attributes.borrow();
  let mut matched_recirc = false;
  let mut matched_promo = false;

  for key in ["id", "class", "aria-label"] {
    let Some(val) = attrs.get(key) else {
      continue;
    };
    let normalized = normalize_attr_value(val);
    if COOKIE_ATTR_TOKENS
      .iter()
      .any(|tok| normalized.contains(tok))
    {
      return Some(BoilerplateKind::Cookie);
    }
    if RECIRC_ATTR_TOKENS
      .iter()
      .any(|tok| normalized.contains(tok))
    {
      matched_recirc = true;
    }
    if PROMO_ATTR_TOKENS.iter().any(|tok| normalized.contains(tok)) {
      matched_promo = true;
    }
  }

  if matched_recirc {
    Some(BoilerplateKind::Recirc)
  } else if matched_promo {
    Some(BoilerplateKind::PromoOrChrome)
  } else {
    None
  }
}

pub(crate) fn exceeds_container_share_cap(
  el: &NodeDataRef<ElementData>,
  dom: &DomSummary,
  fallback_percent: Option<usize>,
) -> bool {
  let Some(summary) = dom.get(el.as_node()) else {
    return false;
  };
  if let Some(kind) = classify_boilerplate(el) {
    return dom.exceeds_share_cap(&summary, kind.share_cap_percent());
  }
  fallback_percent.is_some_and(|percent| {
    dom.body_text_chars >= FALLBACK_SHARE_CAP_BODY_CHARS
      && summary.text_chars.saturating_mul(100) >= dom.body_text_chars.saturating_mul(percent)
  })
}

fn token_is_sidebar_layout_modifier(attr_token: &str) -> bool {
  let normalized = normalize_attr_value(attr_token);
  SIDEBAR_LAYOUT_MODIFIERS
    .iter()
    .any(|modifier| normalized.contains(modifier))
}

pub(crate) fn is_sidebar_layout_modifier(attr_val: &str) -> bool {
  attr_val
    .split_whitespace()
    .any(token_is_sidebar_layout_modifier)
}

pub(crate) fn is_removable_sidebar_class(class_str: &str) -> bool {
  if is_sidebar_layout_modifier(class_str) {
    return false;
  }
  class_str.split_whitespace().any(|tok| {
    let lower = tok.to_ascii_lowercase();
    lower.contains("sidebar")
      && !lower.contains(':')
      && !SIDEBAR_UTILITY_PREFIXES
        .iter()
        .any(|prefix| lower.starts_with(prefix))
  })
}

pub(crate) fn has_removable_sidebar_attr(el: &ElementData) -> bool {
  let attrs = el.attributes.borrow();
  let by_class = attrs.get("class").is_some_and(is_removable_sidebar_class);
  let by_id = attrs.get("id").is_some_and(|id| {
    let lower = id.to_ascii_lowercase();
    lower.contains("sidebar") && !token_is_sidebar_layout_modifier(&lower)
  });
  by_class || by_id
}

pub(crate) fn has_sidebar_class_or_id(el: &ElementData) -> bool {
  if el
    .attributes
    .borrow()
    .get("class")
    .is_some_and(is_sidebar_layout_modifier)
  {
    return false;
  }
  has_removable_sidebar_attr(el) || has_class_token_ci(el, &["side", "aside"])
}

fn is_header_element(el: &ElementData) -> bool {
  el.name.local.as_ref() == "header"
    || has_class_token_ci(el, &["header"])
    || el
      .attributes
      .borrow()
      .get("id")
      .is_some_and(|id| id.eq_ignore_ascii_case("header"))
}

pub(crate) fn should_keep_header(el: &NodeDataRef<ElementData>, dom: &DomSummary) -> bool {
  let Some(summary) = dom.get(el.as_node()) else {
    return false;
  };
  let contains_primary_h1 = dom.contains_primary_h1(&summary);
  let before_primary_h1 = dom.is_before_primary_h1(&summary);
  let in_content = summary.in_main || summary.in_article;

  let (aria_is_nav, is_banner_role) = {
    let attrs = el.attributes.borrow();
    let aria_nav = attrs.get("aria-label").is_some_and(|v| {
      let lower = v.to_ascii_lowercase();
      lower.contains("navigation") || lower.contains("menu")
    });
    let banner = attrs
      .get("role")
      .is_some_and(|r| r.trim().eq_ignore_ascii_case("banner"));
    (aria_nav, banner)
  };

  if summary.has_main || summary.has_article || contains_primary_h1 {
    return true;
  }

  if in_content {
    if aria_is_nav
      || (is_banner_role && !summary.has_h1)
      || (summary.has_nav
        && !summary.has_h1
        && !summary.has_table
        && summary.link_ratio_at_least(70))
      || (!summary.has_h1
        && !summary.has_code
        && !summary.has_table
        && !summary.has_time
        && summary.non_boilerplate_headings == 0
        && summary.link_ratio_at_least(75))
    {
      return false;
    }
    return true;
  }

  if before_primary_h1 {
    return false;
  }

  summary.has_h1
    || ((summary.has_table || summary.has_code) && !summary.has_nav)
    || (dom.exceeds_share_cap(&summary, HEADER_SHARE_CAP_PERCENT)
      && !summary.has_nav
      && summary.link_ratio_below(50))
}

pub(crate) fn should_keep_sidebar(
  el: &NodeDataRef<ElementData>,
  dom: &DomSummary,
  is_class_or_id_match: bool,
) -> bool {
  let Some(summary) = dom.get(el.as_node()) else {
    return false;
  };

  if summary.has_main || summary.has_h1 {
    return true;
  }

  if let Some(kind) = classify_boilerplate(el) {
    return dom.exceeds_share_cap(&summary, kind.share_cap_percent());
  }

  let has_rich_structure = summary.has_article || summary.has_table || summary.has_code;

  if summary.has_nav {
    return has_rich_structure
      || (is_class_or_id_match && dom.exceeds_share_cap(&summary, SIDEBAR_SHARE_CAP_PERCENT));
  }

  if summary.boilerplate_headings > 0 && summary.non_boilerplate_headings == 0 {
    return false;
  }

  if has_rich_structure || summary.has_dl {
    return true;
  }

  if (is_class_or_id_match || summary.in_main)
    && dom.exceeds_share_cap(&summary, SIDEBAR_SHARE_CAP_PERCENT)
  {
    return true;
  }

  if summary.in_main && !summary.in_article {
    return summary.has_progressbar
      || (summary.has_time
        && (summary.non_boilerplate_headings >= 1 || summary.link_ratio_below(85)))
      || (summary.non_boilerplate_headings >= 1
        && summary.text_chars > summary.heading_chars
        && summary.link_ratio_below(90));
  }

  if !summary.in_main && !summary.in_article {
    return summary.has_time
      && summary.non_boilerplate_headings >= 1
      && summary.text_chars > summary.heading_chars
      && summary.link_ratio_below(75);
  }

  false
}

pub(crate) fn should_keep_footer(
  el: &NodeDataRef<ElementData>,
  dom: &DomSummary,
  is_class_or_id_match: bool,
) -> bool {
  let Some(summary) = dom.get(el.as_node()) else {
    return false;
  };
  if summary.has_main || summary.has_article || summary.has_table || summary.has_code {
    return true;
  }
  is_class_or_id_match && dom.exceeds_share_cap(&summary, FOOTER_SHARE_CAP_PERCENT)
}

fn extract_button_visible_text(root: &NodeRef) -> String {
  let mut out = String::new();
  let mut skip_depth: usize = 0;

  for edge in root.traverse() {
    match edge {
      NodeEdge::Start(node) => {
        if node == *root {
          continue;
        }
        if let Some(el) = node.as_element() {
          if skip_depth > 0 {
            skip_depth = skip_depth.saturating_add(1);
          } else if is_skipped_element(el) {
            skip_depth = 1;
          }
        } else if let Some(text) = (skip_depth == 0).then(|| node.as_text()).flatten() {
          out.push_str(&text.borrow());
        }
      }
      NodeEdge::End(node) => {
        if node == *root {
          continue;
        }
        if node.as_element().is_some() && skip_depth > 0 {
          skip_depth = skip_depth.saturating_sub(1);
        }
      }
    }
  }
  out
}

fn is_labeled_metadata_pill(raw_text: &str, non_ws_len: usize) -> bool {
  if non_ws_len == 0 || non_ws_len > 120 {
    return false;
  }
  let trimmed = raw_text.trim();
  let Some((raw_label, raw_value)) = trimmed.split_once(':') else {
    return false;
  };
  let label = raw_label.trim();
  let value = raw_value.trim();
  let label_chars = label.chars().count();
  let value_chars = value.chars().count();

  (1..=30).contains(&label_chars)
    && (1..=80).contains(&value_chars)
    && !value.starts_with("//")
    && label.chars().any(char::is_alphabetic)
    && label
      .chars()
      .all(|c| c.is_alphabetic() || c.is_whitespace() || matches!(c, '-' | '_' | '/'))
}

pub(crate) fn should_keep_button(btn: &NodeDataRef<ElementData>, dom: &DomSummary) -> bool {
  let Some(summary) = dom.get(btn.as_node()) else {
    return false;
  };
  if summary.text_chars == 0 {
    return false;
  }

  let mut in_h1 = false;
  let mut in_kept_header = false;
  for anc in btn.as_node().ancestors().elements() {
    let tag = anc.name.local.as_ref();
    if tag == "nav"
      || tag == "footer"
      || has_role_ci(&anc, "navigation")
      || has_role_ci(&anc, "contentinfo")
      || classify_boilerplate(&anc) == Some(BoilerplateKind::Cookie)
    {
      return false;
    }
    if tag == "h1" {
      in_h1 = true;
    }
    if is_header_element(&anc) && should_keep_header(&anc, dom) {
      in_kept_header = true;
    }
  }

  let raw_text = extract_button_visible_text(btn.as_node());
  let normalized = normalize_ws_lower(&raw_text);
  if normalized.is_empty() || UI_ACTION_WORDS.contains(&normalized.as_str()) {
    return false;
  }

  summary.has_code
    || in_h1
    || ((summary.in_main || in_kept_header)
      && is_labeled_metadata_pill(&raw_text, summary.text_chars))
}

pub(crate) fn external_kept_header(
  body: &NodeRef,
  target: &NodeRef,
  dom: &DomSummary,
) -> Option<NodeRef> {
  let target_summary = dom.get(target)?;
  for el in body.descendants().elements() {
    if !is_header_element(&el) {
      continue;
    }
    let node = el.as_node();
    let Some(summary) = dom.get(node) else {
      continue;
    };
    if summary.overlaps(&target_summary) {
      continue;
    }
    if !dom.contains_primary_h1(&summary) {
      continue;
    }
    if summary.has_nav && summary.link_ratio_at_least(70) {
      continue;
    }
    return Some(node.clone());
  }
  None
}

pub(crate) fn external_metadata_sidebars(
  body: &NodeRef,
  target: &NodeRef,
  leading: Option<&NodeRef>,
  dom: &DomSummary,
) -> Vec<NodeRef> {
  let Some(target_summary) = dom.get(target) else {
    return Vec::new();
  };
  let leading_summary = leading.and_then(|lead| dom.get(lead));

  let mut kept: Vec<(NodeRef, NodeSummary)> = Vec::new();
  for el in body.descendants().elements() {
    let is_aside = el.name.local.as_ref() == "aside";
    let is_sidebar_container = is_aside || has_sidebar_class_or_id(&el);
    if !is_sidebar_container {
      continue;
    }
    let node = el.as_node();
    let Some(summary) = dom.get(node) else {
      continue;
    };
    if summary.overlaps(&target_summary)
      || leading_summary.is_some_and(|lead| summary.overlaps(&lead))
      || kept.iter().any(|(_, prev)| prev.overlaps(&summary))
    {
      continue;
    }
    if summary.has_nav || classify_boilerplate(&el).is_some() {
      continue;
    }
    if summary.has_dl || (summary.has_time && summary.non_boilerplate_headings >= 2) {
      kept.push((node.clone(), summary));
    }
  }
  kept.into_iter().map(|(node, _)| node).collect()
}

#[derive(Debug)]
struct SiblingFrame {
  is_header: bool,
  is_h1: bool,
  is_heading: bool,
  is_time: bool,
  is_dl: bool,
  has_time: bool,
  has_non_time_text: bool,
  has_heading: bool,
}

pub(crate) fn has_preserved_sibling_content(body_node: &NodeRef, art_node: &NodeRef) -> bool {
  let art_ancestors: HashSet<usize> = art_node
    .inclusive_ancestors()
    .map(|n| node_key(&n))
    .collect();

  let mut in_article_depth: usize = 0;
  let mut sibling_non_ws_chars: usize = 0;
  let mut has_sibling_heading = false;
  let mut header_depth: usize = 0;
  let mut h1_depth: usize = 0;
  let mut heading_depth: usize = 0;
  let mut time_depth: usize = 0;
  let mut dl_depth: usize = 0;
  let mut sibling_stack: Vec<SiblingFrame> = Vec::new();

  for edge in body_node.traverse() {
    match edge {
      NodeEdge::Start(node) => {
        if node == *art_node {
          in_article_depth = 1;
          continue;
        }
        if in_article_depth > 0 {
          if node.as_element().is_some() {
            in_article_depth = in_article_depth.saturating_add(1);
          }
          continue;
        }

        if let Some(el) = node.as_element() {
          if art_ancestors.contains(&node_key(&node)) {
            continue;
          }
          let tag = el.name.local.as_ref();
          if tag == "aside"
            || has_role_ci(el, "progressbar")
            || has_class_token_ci(el, &["sidebar"])
            || el
              .attributes
              .borrow()
              .get("class")
              .is_some_and(is_removable_sidebar_class)
          {
            return true;
          }
          if dl_depth > 0 && (tag == "dt" || tag == "dd") {
            return true;
          }

          let is_header = tag == "header" || has_class_token_ci(el, &["header"]);
          let is_h1 = tag == "h1";
          let is_heading = heading_level(tag) > 0;
          let is_time = matches!(tag, "time" | "relative-time");
          let is_dl = tag == "dl";

          if is_header {
            header_depth = header_depth.saturating_add(1);
          }
          if is_h1 {
            h1_depth = h1_depth.saturating_add(1);
          }
          if is_heading {
            heading_depth = heading_depth.saturating_add(1);
          }
          if is_time {
            time_depth = time_depth.saturating_add(1);
          }
          if is_dl {
            dl_depth = dl_depth.saturating_add(1);
          }

          sibling_stack.push(SiblingFrame {
            is_header,
            is_h1,
            is_heading,
            is_time,
            is_dl,
            has_time: false,
            has_non_time_text: false,
            has_heading: false,
          });
        } else if let Some(text) = node.as_text() {
          let non_ws = text.borrow().chars().filter(|c| !c.is_whitespace()).count();
          if non_ws > 0 {
            if header_depth > 0 && h1_depth == 0 {
              return true;
            }
            if h1_depth == 0 {
              sibling_non_ws_chars = sibling_non_ws_chars.saturating_add(non_ws);
            }
            if heading_depth > 0 {
              has_sibling_heading = true;
            }
            if let Some(top) = sibling_stack.last_mut() {
              if time_depth > 0 {
                top.has_time = true;
              } else {
                top.has_non_time_text = true;
              }
              if heading_depth > 0 {
                top.has_heading = true;
              }
            }
          }
        }
      }
      NodeEdge::End(node) => {
        if in_article_depth > 0 {
          if node == *art_node {
            in_article_depth = 0;
          } else if node.as_element().is_some() {
            in_article_depth = in_article_depth.saturating_sub(1);
          }
          continue;
        }
        if let Some(frame) = (node.as_element().is_some()
          && !art_ancestors.contains(&node_key(&node)))
        .then(|| sibling_stack.pop())
        .flatten()
        {
          if frame.is_header {
            header_depth = header_depth.saturating_sub(1);
          }
          if frame.is_h1 {
            h1_depth = h1_depth.saturating_sub(1);
          }
          if frame.is_heading {
            heading_depth = heading_depth.saturating_sub(1);
          }
          if frame.is_time {
            time_depth = time_depth.saturating_sub(1);
          }
          if frame.is_dl {
            dl_depth = dl_depth.saturating_sub(1);
          }
          if frame.has_time && (frame.has_non_time_text || frame.has_heading) {
            return true;
          }
          if let Some(parent) = sibling_stack.last_mut() {
            parent.has_time |= frame.has_time;
            parent.has_non_time_text |= frame.has_non_time_text;
            parent.has_heading |= frame.has_heading;
          }
        }
      }
    }
  }

  sibling_non_ws_chars >= 80 && has_sibling_heading
}
