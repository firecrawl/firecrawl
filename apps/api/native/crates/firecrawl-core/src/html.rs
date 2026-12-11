// Pre-existing HTML processing code exempt from strict workspace clippy denies.
#![allow(
  clippy::arithmetic_side_effects,
  clippy::collapsible_if,
  clippy::expect_used,
  clippy::indexing_slicing,
  clippy::needless_borrow,
  clippy::question_mark,
  clippy::unwrap_used
)]

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use kuchikiki::{
  ElementData, NodeDataRef, NodeRef, Selectors,
  iter::{NodeEdge, NodeIterator},
  parse_html,
  traits::TendrilSink,
};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;

static URL_REGEX: LazyLock<Regex> = LazyLock::new(|| {
  Regex::new(r#"url\(['"]?([^'")]+)['"]?\)"#).expect("URL_REGEX is a valid static regex pattern")
});

fn extract_base_href_from_document(
  document: &NodeRef,
  url: &Url,
) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
  if let Some(base) = document
    .select("base[href]")
    .map_err(|_| "Failed to select base href".to_string())?
    .next()
    .and_then(|base| base.attributes.borrow().get("href").map(|x| x.to_string()))
  {
    if let Ok(base) = url.join(&base) {
      return Ok(base.to_string());
    }
  }

  Ok(url.to_string())
}

/// Base URL of an already-parsed document: its `<base href>` if it has one,
/// otherwise the page URL.
pub fn base_href_of_document(document: &NodeRef, url: &Url) -> String {
  extract_base_href_from_document(document, url).unwrap_or_else(|_| url.to_string())
}

/// Extract the base href from an HTML document.
pub fn extract_base_href(
  html: &str,
  url: &str,
) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
  let document = parse_html().one(html).document_node;
  let url = Url::parse(url)?;
  extract_base_href_from_document(&document, &url)
}

/// Raw `href` of every link in an already-parsed document.
pub fn extract_links_from_document(document: &NodeRef) -> Result<Vec<String>, String> {
  let anchors: Vec<_> = document
    .select("a[href]")
    .map_err(|_| "Failed to select links".to_string())?
    .collect();

  let mut out: Vec<String> = Vec::new();

  for anchor in anchors {
    let mut href = match anchor.attributes.borrow().get("href") {
      Some(x) => x.to_string(),
      None => continue,
    };

    if href.starts_with("http:/") && !href.starts_with("http://") {
      href = format!("http://{}", &href[6..]);
    } else if href.starts_with("https:/") && !href.starts_with("https://") {
      href = format!("https://{}", &href[7..]);
    }

    out.push(href);
  }

  Ok(out)
}

/// Extract all links from an HTML document.
pub fn extract_links(html: &str) -> Result<Vec<String>, String> {
  let document = parse_html().one(html).document_node;
  extract_links_from_document(&document)
}

macro_rules! insert_meta_name {
  ($out:ident, $document:ident, $metaName:expr, $outName:expr) => {
    if let Some(x) = $document
      .select(&format!("meta[name=\"{}\"]", $metaName))
      .map_err(|_| "Failed to select meta name")?
      .next()
      .and_then(|description| {
        description
          .attributes
          .borrow()
          .get("content")
          .map(|x| x.to_string())
      })
    {
      $out.insert(($outName).to_string(), Value::String(x));
    }
  };
}

macro_rules! insert_meta_property {
  ($out:ident, $document:ident, $metaName:expr, $outName:expr) => {
    if let Some(x) = $document
      .select(&format!("meta[property=\"{}\"]", $metaName))
      .map_err(|_| "Failed to select meta property")?
      .next()
      .and_then(|description| {
        description
          .attributes
          .borrow()
          .get("content")
          .map(|x| x.to_string())
      })
    {
      $out.insert(($outName).to_string(), Value::String(x));
    }
  };
}

/// Extract metadata from an HTML document.
pub fn extract_metadata(
  html: &str,
) -> Result<HashMap<String, Value>, Box<dyn std::error::Error + Send + Sync>> {
  let document = parse_html().one(html).document_node;
  extract_metadata_from_document(&document)
}

/// Metadata of an already-parsed document.
pub fn extract_metadata_from_document(
  document: &NodeRef,
) -> Result<HashMap<String, Value>, Box<dyn std::error::Error + Send + Sync>> {
  let mut out = HashMap::<String, Value>::new();

  let head_node = document
    .select("head")
    .map_err(|_| "Failed to select head")?
    .next();

  let search_root = head_node.as_ref().map(|h| h.as_node()).unwrap_or(&document);

  if let Some(title) = search_root
    .select("title")
    .map_err(|_| "Failed to select title")?
    .next()
  {
    out.insert("title".to_string(), Value::String(title.text_contents()));
  }

  if let Some(favicon_link) = search_root
    .select("link[rel=\"icon\"]")
    .map_err(|_| "Failed to select favicon")?
    .next()
    .and_then(|x| x.attributes.borrow().get("href").map(|x| x.to_string()))
    .or_else(|| {
      search_root
        .select("link[rel*=\"icon\"]")
        .ok()
        .and_then(|mut x| {
          x.next()
            .and_then(|x| x.attributes.borrow().get("href").map(|x| x.to_string()))
        })
    })
  {
    out.insert("favicon".to_string(), Value::String(favicon_link));
  }

  if let Some(lang) = document
    .select("html[lang]")
    .map_err(|_| "Failed to select lang")?
    .next()
    .and_then(|x| x.attributes.borrow().get("lang").map(|x| x.to_string()))
  {
    out.insert("language".to_string(), Value::String(lang));
  }

  insert_meta_property!(out, search_root, "og:title", "ogTitle");
  insert_meta_property!(out, search_root, "og:description", "ogDescription");
  insert_meta_property!(out, search_root, "og:url", "ogUrl");
  insert_meta_property!(out, search_root, "og:image", "ogImage");
  insert_meta_property!(out, search_root, "og:audio", "ogAudio");
  insert_meta_property!(out, search_root, "og:determiner", "ogDeterminer");
  insert_meta_property!(out, search_root, "og:locale", "ogLocale");

  for meta in search_root
    .select("meta[property=\"og:locale:alternate\"]")
    .map_err(|_| "Failed to select og locale alternate")?
  {
    let attrs = meta.attributes.borrow();

    if let Some(content) = attrs.get("content") {
      if let Some(v) = out.get_mut("ogLocaleAlternate") {
        match v {
          Value::Array(x) => x.push(Value::String(content.to_string())),
          _ => unreachable!(),
        }
      } else {
        out.insert(
          "ogLocaleAlternate".to_string(),
          Value::Array(vec![Value::String(content.to_string())]),
        );
      }
    }
  }

  insert_meta_property!(out, document, "og:site_name", "ogSiteName");
  insert_meta_property!(out, document, "og:video", "ogVideo");
  insert_meta_name!(out, document, "article:section", "articleSection");
  insert_meta_name!(out, document, "article:tag", "articleTag");
  insert_meta_property!(out, document, "article:published_time", "publishedTime");
  insert_meta_property!(out, document, "article:modified_time", "modifiedTime");
  insert_meta_name!(out, document, "dcterms.keywords", "dcTermsKeywords");
  insert_meta_name!(out, document, "dc.description", "dcDescription");
  insert_meta_name!(out, document, "dc.subject", "dcSubject");
  insert_meta_name!(out, document, "dcterms.subject", "dcTermsSubject");
  insert_meta_name!(out, document, "dcterms.audience", "dcTermsAudience");
  insert_meta_name!(out, document, "dc.type", "dcType");
  insert_meta_name!(out, document, "dcterms.type", "dcTermsType");
  insert_meta_name!(out, document, "dc.date", "dcDate");
  insert_meta_name!(out, document, "dc.date.created", "dcDateCreated");
  insert_meta_name!(out, document, "dcterms.created", "dcTermsCreated");

  for meta in document
    .select("meta")
    .map_err(|_| "Failed to select meta")?
  {
    let meta = meta.as_node().as_element().unwrap();
    let attrs = meta.attributes.borrow();

    if let Some(name) = attrs
      .get("name")
      .or_else(|| attrs.get("property"))
      .or_else(|| attrs.get("itemprop"))
    {
      if let Some(content) = attrs.get("content") {
        if let Some(v) = out.get(name) {
          match v {
            Value::String(existing) => {
              if name == "description" {
                out.insert(
                  name.to_string(),
                  Value::String(format!("{existing}, {content}")),
                );
              } else if name != "title" {
                out.insert(
                  name.to_string(),
                  Value::Array(vec![
                    Value::String(existing.clone()),
                    Value::String(content.to_string()),
                  ]),
                );
              }
            }
            Value::Array(existing_array) => {
              if name == "description" {
                let mut values: Vec<String> = existing_array
                  .iter()
                  .filter_map(|v| match v {
                    Value::String(s) => Some(s.clone()),
                    _ => None,
                  })
                  .collect();
                values.push(content.to_string());
                out.insert(name.to_string(), Value::String(values.join(", ")));
              } else {
                match out.get_mut(name) {
                  Some(Value::Array(x)) => x.push(Value::String(content.to_string())),
                  _ => unreachable!(),
                }
              }
            }
            _ => unreachable!(),
          }
        } else {
          out.insert(name.to_string(), Value::String(content.to_string()));
        }
      }
    }
  }

  // Backfill title from og:title, twitter:title, or meta[name="title"] if primary extraction failed
  if !out.contains_key("title") {
    let fallback_title = out
      .get("ogTitle")
      .or_else(|| out.get("og:title"))
      .or_else(|| out.get("twitter:title"))
      .and_then(|v| match v {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        _ => None,
      });

    if let Some(title) = fallback_title {
      out.insert("title".to_string(), Value::String(title));
    }
  }

  Ok(out)
}

const EXCLUDE_NON_MAIN_TAGS: [&str; 50] = [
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
  "[aria-label=\"Cookie consent\" i]",
  "[role=\"dialog\"][aria-hidden=\"true\"]",
  ".fc-decoration",
  ".grecaptcha-badge",
  "[data-original-tag=\"iframe\"][src*=\"google.com/recaptcha/\"]",
  "[data-original-tag=\"iframe\"][src*=\"recaptcha.net/recaptcha/\"]",
  "[data-original-tag=\"iframe\"][src*=\"hcaptcha.com\"]",
  "[data-original-tag=\"iframe\"][src*=\"challenges.cloudflare.com\"]",
];

// Inlined documents of embedded players hold only player chrome, never page content.
const EMPTY_NON_MAIN_FRAMES: [&str; 3] = [
  "[data-original-tag=\"iframe\"][src*=\"player.vimeo.com/\"]",
  "[data-original-tag=\"iframe\"][src*=\"youtube.com/embed/\"]",
  "[data-original-tag=\"iframe\"][src*=\"youtube-nocookie.com/embed/\"]",
];

// CMS-declared main content containers: nothing inside them is stripped as non-main.
const MAIN_CONTENT_ROOTS: [&str; 1] = ["[data-cprole=\"mainContentContainer\"]"];

static MAIN_CONTENT_ROOT_SELECTORS: LazyLock<Option<Selectors>> =
  LazyLock::new(|| Selectors::compile(&MAIN_CONTENT_ROOTS.join(", ")).ok());

// Headers inside main or article are section headers, not site-wide banners.
const HEADER_NON_MAIN_SELECTORS: [&str; 3] = ["header", ".header", "#header"];

static HEADER_CONTENT_ANCESTORS: LazyLock<Option<Selectors>> =
  LazyLock::new(|| Selectors::compile("main, article").ok());

const FORCE_INCLUDE_MAIN_TAGS: [&str; 14] = [
  "#main",
  "[data-cprole=\"mainContentContainer\"]",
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

static FORCE_INCLUDE_SELECTORS: LazyLock<Option<Selectors>> =
  LazyLock::new(|| Selectors::compile(&FORCE_INCLUDE_MAIN_TAGS.join(", ")).ok());

/// Minimum substantive body text length required before judging a misfire.
const MISFIRE_MIN_TEXT_CHARS: usize = 2_000;

/// Misfire threshold: kept substantive text below this percent of pre-clean text.
const MISFIRE_MAX_KEPT_PERCENT: usize = 35;

/// Landmark roles stripped alongside tag/attribute rules during misfire fallback.
const MISFIRE_FALLBACK_EXCLUDES: [&str; 3] =
  ["[role=navigation]", "[role=banner]", "[role=contentinfo]"];

/// Non-content class/id selectors that stay excluded in fallback and text counts.
const ALWAYS_NON_MAIN_CLASS_SELECTORS: [&str; 8] = [
  ".ad",
  ".ads",
  ".advert",
  "#ad",
  ".cookie",
  "#cookie",
  ".fc-decoration",
  ".grecaptcha-badge",
];

static ALWAYS_NON_MAIN_CLASS_SELECTOR_LIST: LazyLock<Option<Selectors>> =
  LazyLock::new(|| Selectors::compile(&ALWAYS_NON_MAIN_CLASS_SELECTORS.join(", ")).ok());

#[derive(Debug)]
pub struct TransformHtmlChecked {
  pub html: String,
  pub main_content_misfired: bool,
  pub text_before_chars: usize,
  pub text_after_chars: usize,
  pub retention_percent: usize,
  pub baseline_html_len: usize,
  pub fallback_html_len: Option<usize>,
  pub fallback_text_chars: Option<usize>,
}

static BOILERPLATE_PROTECTED_DESCENDANTS: LazyLock<Option<Selectors>> =
  LazyLock::new(|| Selectors::compile("main, article, h1").ok());

static MEDIA_SELECTORS: LazyLock<Option<Selectors>> =
  LazyLock::new(|| Selectors::compile("img, picture").ok());

static CODE_ANCESTORS: LazyLock<Option<Selectors>> =
  LazyLock::new(|| Selectors::compile("pre, code").ok());

static HEADING_ANCESTORS: LazyLock<Option<Selectors>> =
  LazyLock::new(|| Selectors::compile("h1, h2, h3, h4, h5, h6").ok());

const PERMALINK_CLASSES: [&str; 9] = [
  "headerlink",
  "header-anchor",
  "anchor",
  "anchor-link",
  "hash-link",
  "doc-anchor",
  "mdx-header-anchor",
  "td-heading-self-link",
  "sl-anchor-link",
];

const PERMALINK_LABEL_PREFIXES: [&str; 10] = [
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

const SKIP_LINK_CLASSES: [&str; 8] = [
  "skip-link",
  "skip-to-content",
  "skip-to-content-link",
  "skip-main-content",
  "sl-skip-link",
  "md-skip",
  "vpskiplink",
  "mw-jump-link",
];

const SKIP_LINK_TEXTS: [&str; 14] = [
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
];

const SR_ONLY_CLASSES: [&str; 2] = ["sr-only", "visually-hidden"];

const BOILERPLATE_MAIN_SELECTOR: &str = concat!(
  "[role=\"navigation\"], ",
  "[role=\"complementary\"], ",
  ".breadcrumb, ",
  "#breadcrumb, ",
  "[aria-label=\"Breadcrumb\" i], ",
  "[aria-label=\"Breadcrumbs\" i], ",
  "[aria-label=\"Table of contents\" i], ",
  "[aria-label=\"On this page\" i], ",
  "#table-of-contents, ",
  ".table-of-contents, ",
  ".theme-doc-toc-mobile, ",
  ".theme-doc-toc-desktop, ",
  ".bd-toc, ",
  "[data-agent-docs-index], ",
  ".sr-only[aria-hidden=\"true\"], ",
  ".visually-hidden[aria-hidden=\"true\"], ",
  "#chat-assistant-sheet",
);

const BOILERPLATE_OUTSIDE_CONTENT_SELECTOR: &str = "[role=\"banner\"], [role=\"contentinfo\"]";

fn has_class_token(el: &kuchikiki::ElementData, targets: &[&str]) -> bool {
  el.attributes.borrow().get("class").is_some_and(|cls| {
    cls.split_whitespace().any(|tok| {
      targets
        .iter()
        .any(|target| tok.eq_ignore_ascii_case(target))
    })
  })
}

fn has_permalink_label(el: &kuchikiki::ElementData) -> bool {
  let attrs = el.attributes.borrow();
  for key in ["aria-label", "title"] {
    if let Some(val) = attrs.get(key) {
      let normalized = val.trim().to_ascii_lowercase();
      if PERMALINK_LABEL_PREFIXES
        .iter()
        .any(|prefix| normalized.starts_with(prefix))
      {
        return true;
      }
    }
  }
  false
}

fn is_permalink_only_text(text: &str, allow_empty: bool) -> bool {
  let mut visible_glyphs: usize = 0;
  for ch in text.chars() {
    if ch.is_whitespace() {
      continue;
    }
    let cp = ch as u32;
    if matches!(
      cp,
      0x200B | 0x200C | 0x200D | 0x2060 | 0xFEFF | 0x00AD | 0xFE0E | 0xFE0F
    ) {
      continue;
    }
    let is_pua = matches!(cp, 0xE000..=0xF8FF | 0xF0000..=0xFFFFD | 0x100000..=0x10FFFD);
    let is_symbol = matches!(cp, 0x00B6 | 0x0023 | 0x00A7 | 0x1F517 | 0x26D3 | 0x2693);
    if is_pua || is_symbol {
      visible_glyphs += 1;
      if visible_glyphs > 2 {
        return false;
      }
      continue;
    }
    return false;
  }
  allow_empty || visible_glyphs > 0
}

fn extract_visible_text(root: &NodeRef, skip_sr_only: bool) -> String {
  let mut out = String::new();
  let mut stack: Vec<NodeRef> = root.children().collect();
  stack.reverse();
  while let Some(node) = stack.pop() {
    if let Some(text) = node.as_text() {
      out.push_str(&text.borrow());
      continue;
    }
    if let Some(el) = node.as_element() {
      if el.name.local.as_ref().eq_ignore_ascii_case("svg") {
        continue;
      }
      if skip_sr_only && has_class_token(el, &SR_ONLY_CLASSES) {
        continue;
      }
      let children: Vec<NodeRef> = node.children().collect();
      for child in children.into_iter().rev() {
        stack.push(child);
      }
    }
  }
  out
}

fn normalize_whitespace_lower(text: &str) -> String {
  text
    .split_whitespace()
    .collect::<Vec<_>>()
    .join(" ")
    .to_ascii_lowercase()
}

fn matches_self_or_descendant(
  el: &kuchikiki::NodeDataRef<kuchikiki::ElementData>,
  selectors: &LazyLock<Option<Selectors>>,
) -> bool {
  selectors
    .as_ref()
    .is_some_and(|s| s.matches(el) || el.as_node().descendants().elements().any(|d| s.matches(&d)))
}

fn has_ancestor_matching(
  el: &kuchikiki::NodeDataRef<kuchikiki::ElementData>,
  selectors: &LazyLock<Option<Selectors>>,
) -> bool {
  selectors
    .as_ref()
    .is_some_and(|s| el.as_node().ancestors().elements().any(|a| s.matches(&a)))
}

fn strip_heading_permalinks_and_boilerplate(
  document: &NodeRef,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
  let heading_anchors: Vec<_> = document
    .select("h1 a, h2 a, h3 a, h4 a, h5 a, h6 a")
    .map_err(|_| "Failed to select heading anchors")?
    .collect();
  for anchor in heading_anchors {
    if matches_self_or_descendant(&anchor, &FORCE_INCLUDE_SELECTORS)
      || matches_self_or_descendant(&anchor, &MEDIA_SELECTORS)
    {
      continue;
    }
    let href = anchor
      .attributes
      .borrow()
      .get("href")
      .map(|s| s.trim().to_string())
      .unwrap_or_default();
    let is_fragment = href.starts_with('#');
    let has_perm_class = has_class_token(&anchor, &PERMALINK_CLASSES);
    if !is_fragment && !(has_perm_class && href.contains('#')) {
      continue;
    }
    let has_marker = has_perm_class || has_permalink_label(&anchor);
    let visible = extract_visible_text(anchor.as_node(), false);
    let mut should_remove = is_permalink_only_text(&visible, has_marker);
    if !should_remove && has_marker {
      let non_sr = extract_visible_text(anchor.as_node(), true);
      if is_permalink_only_text(&non_sr, true) {
        let heading = anchor
          .as_node()
          .ancestors()
          .elements()
          .find(|a| HEADING_ANCESTORS.as_ref().is_some_and(|s| s.matches(a)));
        if let Some(heading) = heading {
          let heading_text = extract_visible_text(heading.as_node(), true);
          if heading_text.trim().len() > non_sr.trim().len() {
            should_remove = true;
          }
        }
      }
    }
    if should_remove {
      anchor.as_node().detach();
    }
  }

  let sibling_anchors: Vec<_> = document
    .select(".sl-heading-wrapper > a.sl-anchor-link[href^=\"#\"]")
    .map_err(|_| "Failed to select sibling heading anchors")?
    .collect();
  for anchor in sibling_anchors {
    if matches_self_or_descendant(&anchor, &FORCE_INCLUDE_SELECTORS)
      || matches_self_or_descendant(&anchor, &MEDIA_SELECTORS)
    {
      continue;
    }
    if is_permalink_only_text(&extract_visible_text(anchor.as_node(), true), true) {
      anchor.as_node().detach();
    }
  }

  let fragment_links: Vec<_> = document
    .select("a[href^=\"#\"]")
    .map_err(|_| "Failed to select fragment links")?
    .collect();
  for link in fragment_links {
    if has_ancestor_matching(&link, &CODE_ANCESTORS)
      || has_ancestor_matching(&link, &MAIN_CONTENT_ROOT_SELECTORS)
      || matches_self_or_descendant(&link, &FORCE_INCLUDE_SELECTORS)
      || matches_self_or_descendant(&link, &MEDIA_SELECTORS)
    {
      continue;
    }
    let by_class = has_class_token(&link, &SKIP_LINK_CLASSES);
    let by_text = !by_class && {
      let normalized = normalize_whitespace_lower(&extract_visible_text(link.as_node(), false));
      SKIP_LINK_TEXTS.contains(&normalized.as_str())
    };
    if by_class || by_text {
      link.as_node().detach();
    }
  }

  let boilerplate_nodes: Vec<_> = document
    .select(BOILERPLATE_MAIN_SELECTOR)
    .map_err(|_| "Failed to select boilerplate nodes")?
    .collect();
  for node in boilerplate_nodes {
    if has_ancestor_matching(&node, &MAIN_CONTENT_ROOT_SELECTORS)
      || matches_self_or_descendant(&node, &FORCE_INCLUDE_SELECTORS)
      || matches_self_or_descendant(&node, &BOILERPLATE_PROTECTED_DESCENDANTS)
    {
      continue;
    }
    node.as_node().detach();
  }

  let outside_landmarks: Vec<_> = document
    .select(BOILERPLATE_OUTSIDE_CONTENT_SELECTOR)
    .map_err(|_| "Failed to select landmark boilerplate nodes")?
    .collect();
  for node in outside_landmarks {
    if has_ancestor_matching(&node, &MAIN_CONTENT_ROOT_SELECTORS)
      || has_ancestor_matching(&node, &HEADER_CONTENT_ANCESTORS)
      || matches_self_or_descendant(&node, &FORCE_INCLUDE_SELECTORS)
      || matches_self_or_descendant(&node, &BOILERPLATE_PROTECTED_DESCENDANTS)
    {
      continue;
    }
    node.as_node().detach();
  }

  Ok(())
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct TransformHtmlOptions {
  pub html: String,
  pub url: String,
  #[serde(default)]
  pub include_tags: Vec<String>,
  #[serde(default)]
  pub exclude_tags: Vec<String>,
  pub only_main_content: bool,
  #[serde(default)]
  pub preserve_section_headers: bool,
  #[serde(default)]
  pub strip_permalinks_and_boilerplate: bool,
}

struct ImageSource {
  url: String,
  size: f64,
  is_x: bool,
}

/// Deepest element nesting kept, counting the document node as level 1, in
/// line with the cap browsers apply while parsing.
const MAX_NESTING_DEPTH: usize = 512;

/// Moves elements nested deeper than `MAX_NESTING_DEPTH` up to that level as
/// siblings, keeping text order. kuchikiki serializes recursively, so unbounded nesting
/// overflows the stack.
fn limit_nesting_depth(document: &NodeRef) {
  let mut depth: usize = 0;
  let mut deepest_kept = Vec::new();
  for edge in document.traverse() {
    match edge {
      NodeEdge::Start(node) => {
        depth += 1;
        if depth == MAX_NESTING_DEPTH - 1 && node.children().any(|x| x.first_child().is_some()) {
          deepest_kept.push(node);
        }
      }
      NodeEdge::End(_) => depth -= 1,
    }
  }

  for node in deepest_kept {
    // A leading text or comment child stays inside its element.
    let moved: Vec<_> = node
      .descendants()
      .filter(|x| x.as_element().is_some() || x.previous_sibling().is_some())
      .collect();
    for descendant in moved {
      node.append(descendant);
    }
  }
}

fn collapsed_char_count(s: &str) -> usize {
  let mut count = 0usize;
  let mut in_ws = true;
  let mut pending_space = false;
  for ch in s.chars() {
    if ch.is_whitespace() {
      if !in_ws {
        pending_space = true;
        in_ws = true;
      }
    } else {
      if pending_space {
        count += 1;
        pending_space = false;
      }
      count += 1;
      in_ws = false;
    }
  }
  count
}

fn has_hidden_inline_style(style: &str) -> bool {
  for decl in style.split(';') {
    let Some((prop, val)) = decl.split_once(':') else {
      continue;
    };
    let prop = prop.trim();
    let val = val.trim();
    let val = val
      .len()
      .checked_sub(10)
      .filter(|&i| val.is_char_boundary(i) && val[i..].eq_ignore_ascii_case("!important"))
      .map(|i| val[..i].trim())
      .unwrap_or(val);
    if (prop.eq_ignore_ascii_case("display") && val.eq_ignore_ascii_case("none"))
      || (prop.eq_ignore_ascii_case("visibility") && val.eq_ignore_ascii_case("hidden"))
    {
      return true;
    }
  }
  false
}

fn is_non_main_iframe_src(src: &str) -> bool {
  src.contains("google.com/recaptcha/")
    || src.contains("recaptcha.net/recaptcha/")
    || src.contains("hcaptcha.com")
    || src.contains("challenges.cloudflare.com")
    || src.contains("player.vimeo.com/")
    || src.contains("youtube.com/embed/")
    || src.contains("youtube-nocookie.com/embed/")
}

fn compile_exclude_selectors(exclude_tags: &[String]) -> Vec<Selectors> {
  if exclude_tags.is_empty() {
    return Vec::new();
  }
  if let Ok(joined) = Selectors::compile(&exclude_tags.join(", ")) {
    return vec![joined];
  }
  exclude_tags
    .iter()
    .filter_map(|s| Selectors::compile(s).ok())
    .collect()
}

#[derive(Copy, Clone, Eq, PartialEq)]
enum ElementSkipKind {
  None,
  Hard,
  StructuralChrome,
}

fn classify_element_skip(
  el_ref: &NodeDataRef<ElementData>,
  in_main_content_root: bool,
  in_content_ancestor: bool,
  preserve_section_headers: bool,
  caller_excluded: &[Selectors],
) -> ElementSkipKind {
  let tag = el_ref.name.local.as_ref();
  if matches!(
    tag,
    "head" | "meta" | "noscript" | "style" | "script" | "template" | "svg" | "title" | "canvas"
  ) {
    return ElementSkipKind::Hard;
  }

  if caller_excluded.iter().any(|s| s.matches(el_ref)) {
    return ElementSkipKind::Hard;
  }

  let (is_hidden, is_chrome_attr, is_non_main_frame) = {
    let attrs = el_ref.attributes.borrow();
    let hidden = attrs.get("hidden").is_some()
      || attrs
        .get("aria-hidden")
        .is_some_and(|v| v.trim().eq_ignore_ascii_case("true"))
      || attrs.get("style").is_some_and(has_hidden_inline_style);
    let chrome_attr = attrs.get("role").is_some_and(|r| {
      let r = r.trim();
      r.eq_ignore_ascii_case("navigation")
        || r.eq_ignore_ascii_case("banner")
        || r.eq_ignore_ascii_case("contentinfo")
    }) || attrs
      .get("aria-label")
      .is_some_and(|v| v.trim().eq_ignore_ascii_case("cookie consent"));
    let non_main_frame = attrs.get("data-original-tag") == Some("iframe")
      && attrs.get("src").is_some_and(is_non_main_iframe_src);
    (hidden, chrome_attr, non_main_frame)
  };

  if is_hidden || is_non_main_frame {
    return ElementSkipKind::Hard;
  }

  if !in_main_content_root {
    let is_always_non_main_class = ALWAYS_NON_MAIN_CLASS_SELECTOR_LIST
      .as_ref()
      .is_some_and(|s| s.matches(el_ref));
    let is_structural_chrome = matches!(tag, "footer" | "nav" | "aside")
      || (tag == "header" && !(preserve_section_headers && in_content_ancestor))
      || is_chrome_attr
      || is_always_non_main_class;
    if is_structural_chrome {
      return ElementSkipKind::StructuralChrome;
    }
  }

  ElementSkipKind::None
}

struct ChromeFrame {
  chars: usize,
  has_force_include: bool,
}

/// Counts visible, non-link body text outside semantic page furniture, hidden
/// elements, and caller exclusions in a single O(N) non-mutating tree walk.
fn substantive_text_chars(
  document: &NodeRef,
  exclude_tags: &[String],
  preserve_section_headers: bool,
) -> usize {
  const FLAG_CHROME: u8 = 1 << 0;
  const FLAG_INTERACTIVE: u8 = 1 << 1;
  const FLAG_CONTENT_ANCESTOR: u8 = 1 << 2;
  const FLAG_MAIN_ROOT: u8 = 1 << 3;

  let caller_excluded = compile_exclude_selectors(exclude_tags);
  let mut total = 0usize;
  let mut hard_skip_depth = 0usize;
  let mut interactive_depth = 0usize;
  let mut content_ancestor_depth = 0usize;
  let mut main_content_root_depth = 0usize;
  let mut chrome_stack: Vec<ChromeFrame> = Vec::new();
  let mut element_flags: Vec<u8> = Vec::new();

  for edge in document.traverse() {
    match edge {
      NodeEdge::Start(node) => {
        if let Some(el_ref) = node.clone().into_element_ref() {
          if hard_skip_depth > 0 {
            hard_skip_depth += 1;
            continue;
          }
          let skip = classify_element_skip(
            &el_ref,
            main_content_root_depth > 0,
            content_ancestor_depth > 0,
            preserve_section_headers,
            &caller_excluded,
          );
          if skip == ElementSkipKind::Hard {
            hard_skip_depth = 1;
            continue;
          }

          let mut flags = 0u8;
          if skip == ElementSkipKind::StructuralChrome {
            flags |= FLAG_CHROME;
            chrome_stack.push(ChromeFrame {
              chars: 0,
              has_force_include: false,
            });
          }
          if !chrome_stack.is_empty()
            && FORCE_INCLUDE_SELECTORS
              .as_ref()
              .is_some_and(|s| s.matches(&el_ref))
          {
            if let Some(frame) = chrome_stack.last_mut() {
              frame.has_force_include = true;
            }
          }

          let tag = el_ref.name.local.as_ref();
          if matches!(
            tag,
            "a" | "button" | "select" | "option" | "textarea" | "input"
          ) {
            flags |= FLAG_INTERACTIVE;
            interactive_depth += 1;
          }
          if matches!(tag, "main" | "article") {
            flags |= FLAG_CONTENT_ANCESTOR;
            content_ancestor_depth += 1;
          }
          if MAIN_CONTENT_ROOT_SELECTORS
            .as_ref()
            .is_some_and(|s| s.matches(&el_ref))
          {
            flags |= FLAG_MAIN_ROOT;
            main_content_root_depth += 1;
          }
          element_flags.push(flags);
        } else if hard_skip_depth == 0 && interactive_depth == 0 {
          if let Some(text) = node.as_text() {
            let count = collapsed_char_count(&text.borrow());
            if let Some(frame) = chrome_stack.last_mut() {
              frame.chars += count;
            } else {
              total += count;
            }
          }
        }
      }
      NodeEdge::End(node) => {
        if node.as_element().is_none() {
          continue;
        }
        if hard_skip_depth > 0 {
          hard_skip_depth -= 1;
          continue;
        }
        let flags = element_flags.pop().unwrap_or(0);
        if flags & FLAG_INTERACTIVE != 0 {
          interactive_depth -= 1;
        }
        if flags & FLAG_CONTENT_ANCESTOR != 0 {
          content_ancestor_depth -= 1;
        }
        if flags & FLAG_MAIN_ROOT != 0 {
          main_content_root_depth -= 1;
        }
        if flags & FLAG_CHROME != 0 {
          if let Some(frame) = chrome_stack.pop() {
            if frame.has_force_include {
              if let Some(parent) = chrome_stack.last_mut() {
                parent.has_force_include = true;
                parent.chars += frame.chars;
              } else {
                total += frame.chars;
              }
            }
          }
        }
      }
    }
  }

  total
}

/// Transform and clean HTML content based on provided options.
pub fn transform_html(
  opts: TransformHtmlOptions,
) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
  let document = parse_html().one(opts.html.as_ref()).document_node;
  Ok(transform_document(document, &opts)?.to_string())
}

/// Like `transform_html`, and reports whether class/id main-content rules
/// stripped most of a long page's substantive body text. With `fallback`,
/// retries using only tag and attribute rules plus landmark role exclusions.
pub fn transform_html_checked(
  opts: TransformHtmlOptions,
  fallback: bool,
) -> Result<TransformHtmlChecked, Box<dyn std::error::Error + Send + Sync>> {
  let document = parse_html().one(opts.html.as_ref()).document_node;
  let check = opts.only_main_content && opts.include_tags.is_empty();
  let text_before_chars = if check {
    substantive_text_chars(&document, &opts.exclude_tags, opts.preserve_section_headers)
  } else {
    0
  };
  let cleaned = transform_document(document, &opts)?;
  let text_after_chars = if check {
    substantive_text_chars(&cleaned, &[], opts.preserve_section_headers)
  } else {
    0
  };
  let retention_percent = text_after_chars
    .saturating_mul(100)
    .checked_div(text_before_chars)
    .map_or(100, |p| p.min(100));
  let main_content_misfired = check
    && text_before_chars >= MISFIRE_MIN_TEXT_CHARS
    && text_after_chars.saturating_mul(100)
      < text_before_chars.saturating_mul(MISFIRE_MAX_KEPT_PERCENT);

  let baseline_html = cleaned.to_string();
  let baseline_html_len = baseline_html.len();

  if !(main_content_misfired && fallback) {
    return Ok(TransformHtmlChecked {
      html: baseline_html,
      main_content_misfired,
      text_before_chars,
      text_after_chars,
      retention_percent,
      baseline_html_len,
      fallback_html_len: None,
      fallback_text_chars: None,
    });
  }

  let again = parse_html().one(opts.html.as_ref()).document_node;
  let redone = transform_document_with(again, &opts, false)?;
  let fallback_text_chars = substantive_text_chars(&redone, &[], opts.preserve_section_headers);
  if fallback_text_chars <= text_after_chars {
    return Ok(TransformHtmlChecked {
      html: baseline_html,
      main_content_misfired: false,
      text_before_chars,
      text_after_chars,
      retention_percent,
      baseline_html_len,
      fallback_html_len: None,
      fallback_text_chars: None,
    });
  }
  let fallback_html = redone.to_string();
  let fallback_html_len = fallback_html.len();
  Ok(TransformHtmlChecked {
    html: fallback_html,
    main_content_misfired: true,
    text_before_chars,
    text_after_chars,
    retention_percent,
    baseline_html_len,
    fallback_html_len: Some(fallback_html_len),
    fallback_text_chars: Some(fallback_text_chars),
  })
}

/// Clean an already-parsed document with the same rules as `transform_html`,
/// without parsing it again. `opts.html` is ignored.
pub fn transform_document(
  document: NodeRef,
  opts: &TransformHtmlOptions,
) -> Result<NodeRef, Box<dyn std::error::Error + Send + Sync>> {
  transform_document_with(document, opts, true)
}

fn transform_document_with(
  mut document: NodeRef,
  opts: &TransformHtmlOptions,
  class_rules: bool,
) -> Result<NodeRef, Box<dyn std::error::Error + Send + Sync>> {
  limit_nesting_depth(&document);

  let url = Url::parse(&extract_base_href_from_document(
    &document,
    &Url::parse(&opts.url)?,
  )?)?;

  while let Ok(x) = document.select_first("template") {
    let node = x.as_node().clone();
    drop(x);

    if let Some(contents) = node
      .as_element()
      .and_then(|element| element.template_contents.clone())
    {
      for child in contents.children().collect::<Vec<_>>() {
        node.insert_before(child);
      }
    }

    node.detach();
  }

  if !opts.include_tags.is_empty() {
    let new_document = parse_html().one("<div></div>").document_node;
    let root = new_document
      .select_first("div")
      .map_err(|_| "Failed to select root element")?;

    for x in opts.include_tags.iter() {
      let matching_nodes: Vec<_> = document
        .select(x)
        .map_err(|_| "Failed to include_tags tags")?
        .collect();
      for tag in matching_nodes {
        root.as_node().append(tag.as_node().clone());
      }
    }

    document = new_document;
  }

  while let Ok(x) = document.select_first("head") {
    x.as_node().detach();
  }
  while let Ok(x) = document.select_first("meta") {
    x.as_node().detach();
  }
  while let Ok(x) = document.select_first("noscript") {
    x.as_node().detach();
  }
  while let Ok(x) = document.select_first("style") {
    x.as_node().detach();
  }
  while let Ok(x) = document.select_first("script") {
    x.as_node().detach();
  }

  for x in opts.exclude_tags.iter() {
    while let Ok(x) = document.select_first(x) {
      x.as_node().detach();
    }
  }

  if opts.only_main_content {
    let extra_excludes: &[&str] = if class_rules {
      &[]
    } else {
      &MISFIRE_FALLBACK_EXCLUDES
    };
    for x in EXCLUDE_NON_MAIN_TAGS.iter().chain(extra_excludes.iter()) {
      if !class_rules
        && (x.starts_with('.') || x.starts_with('#'))
        && !ALWAYS_NON_MAIN_CLASS_SELECTORS.contains(x)
      {
        continue;
      }
      let is_header_selector =
        opts.preserve_section_headers && HEADER_NON_MAIN_SELECTORS.contains(x);
      let matches: Vec<_> = document
        .select(x)
        .map_err(|_| "Failed to select tags")?
        .collect();
      for tag in matches {
        if tag.as_node().ancestors().elements().any(|a| {
          MAIN_CONTENT_ROOT_SELECTORS
            .as_ref()
            .is_some_and(|s| s.matches(&a))
            || (is_header_selector
              && HEADER_CONTENT_ANCESTORS
                .as_ref()
                .is_some_and(|s| s.matches(&a)))
        }) {
          continue;
        }
        if !FORCE_INCLUDE_MAIN_TAGS.iter().any(|x| {
          tag
            .as_node()
            .select(x)
            .is_ok_and(|mut x| x.next().is_some())
        }) {
          tag.as_node().detach();
        }
      }
    }

    for x in EMPTY_NON_MAIN_FRAMES.iter() {
      let frames: Vec<_> = document
        .select(x)
        .map_err(|_| "Failed to select frames")?
        .collect();
      for frame in frames {
        while let Some(child) = frame.as_node().first_child() {
          child.detach();
        }
      }
    }

    if opts.strip_permalinks_and_boilerplate {
      strip_heading_permalinks_and_boilerplate(&document)?;
    }
  }

  // Resolve images, including lazy-loaded ones. Many sites ship a tiny
  // placeholder in `src` and keep the real image in `data-srcset` / `data-src`,
  // swapping it in via JS only once the image scrolls into view. When the real
  // `srcset` isn't present yet, fall back to those lazy-load attributes so we
  // emit the actual image instead of the placeholder. Images that already have
  // a `srcset` are handled exactly as before.
  let imgs: Vec<_> = document
    .select("img")
    .map_err(|_| "Failed to select images")?
    .collect();
  for img in imgs {
    let srcset = {
      let attrs = img.attributes.borrow();
      attrs
        .get("srcset")
        .filter(|x| !x.trim().is_empty())
        .or_else(|| attrs.get("data-srcset").filter(|x| !x.trim().is_empty()))
        .map(|x| x.to_string())
    };

    let mut sizes: Vec<ImageSource> = srcset
      .map(|srcset| {
        srcset
          .split(',')
          .filter_map(|x| {
            let tok: Vec<&str> = x.trim().split(' ').collect();
            let last_token = tok[tok.len() - 1];
            let (last_token, last_token_used) = if tok.len() > 1
              && !last_token.is_empty()
              && (last_token.ends_with('x') || last_token.ends_with('w'))
            {
              (last_token, true)
            } else {
              ("1x", false)
            };

            if let Some((last_index, _)) = last_token.char_indices().last() {
              last_token[..last_index]
                .parse::<f64>()
                .ok()
                .filter(|x| x.is_finite())
                .map(|parsed_size| ImageSource {
                  url: if last_token_used {
                    tok[0..tok.len() - 1].join(" ")
                  } else {
                    tok.join(" ")
                  },
                  size: parsed_size,
                  is_x: last_token.ends_with('x'),
                })
            } else {
              None
            }
          })
          .collect()
      })
      .unwrap_or_default();

    if !sizes.is_empty() {
      if sizes.iter().all(|x| x.is_x) {
        if let Some(src) = img.attributes.borrow().get("src").map(|x| x.to_string()) {
          sizes.push(ImageSource {
            url: src,
            size: 1.0,
            is_x: true,
          });
        }
      }

      sizes.sort_by(|a, b| b.size.total_cmp(&a.size));

      if let Some(biggest) = sizes.first() {
        img
          .attributes
          .borrow_mut()
          .insert("src", biggest.url.clone());
      }
    } else {
      // No usable `srcset`/`data-srcset`: fall back to `data-src` for the
      // common lazy-load case where only a single image URL is deferred.
      let data_src = {
        let attrs = img.attributes.borrow();
        attrs
          .get("data-src")
          .filter(|x| !x.trim().is_empty())
          .map(|x| x.to_string())
      };
      if let Some(data_src) = data_src {
        img.attributes.borrow_mut().insert("src", data_src);
      }
    }
  }

  let src_images: Vec<_> = document
    .select("img[src]")
    .map_err(|_| "Failed to select src images")?
    .collect();
  for img in src_images {
    let old = img
      .attributes
      .borrow()
      .get("src")
      .map(|x| x.to_string())
      .ok_or("Failed to get src")?;
    if let Ok(new) = url.join(&old) {
      img.attributes.borrow_mut().insert("src", new.to_string());
    }
  }

  let href_anchors: Vec<_> = document
    .select("a[href]")
    .map_err(|_| "Failed to select href anchors")?
    .collect();
  for anchor in href_anchors {
    let old = anchor
      .attributes
      .borrow()
      .get("href")
      .map(|x| x.to_string())
      .ok_or("Failed to get href")?;
    if let Ok(new) = url.join(&old) {
      anchor
        .attributes
        .borrow_mut()
        .insert("href", new.to_string());
    }
  }

  Ok(document)
}

/// Extract inner text content from HTML body.
pub fn get_inner_json(html: &str) -> Result<String, &'static str> {
  parse_html()
    .one(html)
    .document_node
    .select_first("body")
    .map(|body| body.text_contents())
    .map_err(|_| "Failed to get inner JSON")
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct AttributeSelector {
  pub selector: String,
  pub attribute: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ExtractAttributesOptions {
  pub selectors: Vec<AttributeSelector>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ExtractedAttributeResult {
  pub selector: String,
  pub attribute: String,
  pub values: Vec<String>,
}

/// Extract specified attributes from HTML elements matching selectors.
pub fn extract_attributes(
  html: &str,
  options: &ExtractAttributesOptions,
) -> Result<Vec<ExtractedAttributeResult>, Box<dyn std::error::Error + Send + Sync>> {
  let document = parse_html().one(html).document_node;
  let mut results = Vec::new();

  for selector_config in &options.selectors {
    let mut values = Vec::new();

    let elements: Vec<_> = match document.select(&selector_config.selector).map_err(|_| {
      format!(
        "Failed to select with selector: {}",
        selector_config.selector
      )
    }) {
      Ok(x) => x.collect(),
      Err(_) => Vec::new(), // invalid selector => empty list
    };

    for element in elements {
      if let Some(attr_value) = element
        .attributes
        .borrow()
        .get(selector_config.attribute.as_str())
      {
        values.push(attr_value.to_string());
        continue;
      }

      if !selector_config.attribute.starts_with("data-") {
        let data_attr = format!("data-{}", selector_config.attribute);
        if let Some(attr_value) = element.attributes.borrow().get(data_attr.as_str()) {
          values.push(attr_value.to_string());
        }
      }
    }

    results.push(ExtractedAttributeResult {
      selector: selector_config.selector.clone(),
      attribute: selector_config.attribute.clone(),
      values,
    });
  }

  Ok(results)
}

/// Extract all image URLs from an HTML document.
pub fn extract_images(
  html: &str,
  base_url: &str,
) -> Result<Vec<String>, Box<dyn std::error::Error + Send + Sync>> {
  let document = parse_html().one(html).document_node;
  let base_url = Url::parse(base_url)?;
  let base_href = extract_base_href_from_document(&document, &base_url)?;
  let base_href_url = Url::parse(&base_href)?;
  let mut images = HashSet::<String>::new();

  let resolve_image_url = |src: &str| -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
    if src.trim().is_empty() {
      return Err("empty image URL".into());
    }
    if src.starts_with("data:") || src.starts_with("blob:") {
      return Ok(src.to_string());
    }
    if src.starts_with("http://") || src.starts_with("https://") {
      return Ok(src.to_string());
    }
    if src.starts_with("//") {
      let resolved = base_url.join(src)?;
      return Ok(resolved.to_string());
    }
    let resolved = base_href_url.join(src)?;
    Ok(resolved.to_string())
  };

  // <img>
  let img_elements: Vec<_> = match document
    .select("img")
    .map_err(|_| "Failed to select img tags")
  {
    Ok(x) => x.collect(),
    Err(e) => return Err(e.into()),
  };

  for img in img_elements {
    let attrs = img.attributes.borrow();

    if let Some(src) = attrs.get("src") {
      if let Ok(resolved) = resolve_image_url(src) {
        images.insert(resolved);
      }
    }

    if let Some(data_src) = attrs.get("data-src") {
      if let Ok(resolved) = resolve_image_url(data_src) {
        images.insert(resolved);
      }
    }

    if let Some(srcset) = attrs.get("srcset") {
      for part in srcset.split(',') {
        if let Some(url) = part.split_whitespace().next() {
          if !url.is_empty() {
            if let Ok(resolved) = resolve_image_url(url) {
              images.insert(resolved);
            }
          }
        }
      }
    }
  }

  // <picture><source>
  let source_elements: Vec<_> = match document
    .select("picture source")
    .map_err(|_| "Failed to select picture source")
  {
    Ok(x) => x.collect(),
    Err(_) => Vec::new(),
  };

  for source in source_elements {
    if let Some(srcset) = source.attributes.borrow().get("srcset") {
      for part in srcset.split(',') {
        if let Some(url) = part.split_whitespace().next() {
          if !url.is_empty() {
            if let Ok(resolved) = resolve_image_url(url) {
              images.insert(resolved);
            }
          }
        }
      }
    }
  }

  // OG/Twitter images
  let meta_selectors = [
    "meta[property=\"og:image\"]",
    "meta[property=\"og:image:url\"]",
    "meta[property=\"og:image:secure_url\"]",
    "meta[name=\"twitter:image\"]",
    "meta[name=\"twitter:image:src\"]",
    "meta[itemprop=\"image\"]",
  ];

  for selector in &meta_selectors {
    if let Ok(elements) = document.select(selector) {
      for element in elements {
        if let Some(content) = element.attributes.borrow().get("content") {
          if let Ok(resolved) = resolve_image_url(content) {
            images.insert(resolved);
          }
        }
      }
    }
  }

  // icons
  let link_selectors = [
    "link[rel*=\"icon\"]",
    "link[rel*=\"apple-touch-icon\"]",
    "link[rel*=\"image_src\"]",
  ];

  for selector in &link_selectors {
    if let Ok(elements) = document.select(selector) {
      for element in elements {
        if let Some(href) = element.attributes.borrow().get("href") {
          if let Ok(resolved) = resolve_image_url(href) {
            images.insert(resolved);
          }
        }
      }
    }
  }

  // <video poster="">
  if let Ok(video_elements) = document.select("video[poster]") {
    for video in video_elements {
      if let Some(poster) = video.attributes.borrow().get("poster") {
        if let Ok(resolved) = resolve_image_url(poster) {
          images.insert(resolved);
        }
      }
    }
  }

  // <... style="background: url(...)"> or <... style="background-image: url(...)">
  if let Ok(elements) = document.select("[style*=\"background\"]") {
    for element in elements {
      if let Some(style) = element.attributes.borrow().get("style") {
        for cap in URL_REGEX.captures_iter(style) {
          if let Some(url_match) = cap.get(1) {
            let url = url_match.as_str().trim();
            if !url.is_empty() {
              if let Ok(resolved) = resolve_image_url(url) {
                images.insert(resolved);
              }
            }
          }
        }
      }
    }
  }

  let filtered_images: Vec<String> = images
    .into_iter()
    .filter(|url| !url.to_lowercase().starts_with("javascript:"))
    .filter(|url| !url.is_empty())
    .filter(|url| url.starts_with("data:") || url.starts_with("blob:") || Url::parse(url).is_ok())
    .collect();

  Ok(filtered_images)
}

/// The synchronous body of `post_process_markdown`.
pub fn post_process_markdown_text(markdown: &str) -> String {
  let mut link_open_count = 0usize;
  let mut trailing_backslashes = 0usize;
  let mut out = String::with_capacity(markdown.len());
  let mut chars = markdown.chars().peekable();

  while let Some(ch) = chars.next() {
    match ch {
      '[' => {
        link_open_count += 1;
      }
      ']' => {
        link_open_count = link_open_count.saturating_sub(1);
      }
      _ => {}
    }

    let inside_link_content = link_open_count > 0;
    if inside_link_content && ch == '\r' && chars.peek() == Some(&'\n') {
      chars.next();
      if trailing_backslashes.is_multiple_of(2) {
        out.push('\\');
      }
      out.push('\r');
      out.push('\n');
      trailing_backslashes = 0;
      continue;
    }

    if inside_link_content && ch == '\n' {
      if trailing_backslashes.is_multiple_of(2) {
        out.push('\\');
      }
      out.push('\n');
    } else {
      out.push(ch);
    }

    if ch == '\\' {
      trailing_backslashes += 1;
    } else {
      trailing_backslashes = 0;
    }
  }

  remove_skip_to_content_links(&out)
}

fn remove_skip_to_content_links(input: &str) -> String {
  const LABEL: &str = "Skip to Content";
  const PREFIX_LEN: usize = 1 + LABEL.len() + 3; // "[Skip to Content](#"
  let bytes = input.as_bytes();
  let len = bytes.len();
  let mut out = String::with_capacity(len);
  let mut i = 0;

  while i < len {
    let Some(rel_open) = input[i..].find('[') else {
      out.push_str(&input[i..]);
      break;
    };

    let start = i + rel_open;
    if start > i {
      out.push_str(&input[i..start]);
    }

    if start + PREFIX_LEN <= len
      && bytes[start + 1..start + 1 + LABEL.len()].eq_ignore_ascii_case(LABEL.as_bytes())
      && &bytes[start + 1 + LABEL.len()..start + PREFIX_LEN] == b"](#"
    {
      if let Some(rel_close) = input[start + PREFIX_LEN..].find(')') {
        i = start + PREFIX_LEN + rel_close + 1;
        continue;
      }
      // No closing ')' exists in the remainder of the input, so no later
      // skip-to-content marker can be closed either.
      out.push_str(&input[start..]);
      break;
    }

    out.push('[');
    i = start + 1;
  }

  out
}

#[cfg(test)]
mod tests {
  use super::*;

  fn transform(html: &str, only_main_content: bool) -> String {
    transform_with_section_headers(html, only_main_content, false)
  }

  fn transform_with_section_headers(
    html: &str,
    only_main_content: bool,
    preserve_section_headers: bool,
  ) -> String {
    transform_with_options(html, only_main_content, preserve_section_headers, false)
  }

  fn transform_with_options(
    html: &str,
    only_main_content: bool,
    preserve_section_headers: bool,
    strip_permalinks_and_boilerplate: bool,
  ) -> String {
    transform_html(TransformHtmlOptions {
      html: html.to_string(),
      url: "https://example.com".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content,
      preserve_section_headers,
      strip_permalinks_and_boilerplate,
    })
    .expect("transform_html should succeed")
  }

  #[test]
  fn flattens_nesting_deeper_than_the_limit() {
    let depth = 20_000;
    let html = format!(
      "<body>{}<p>first</p><p>second</p>{}</body>",
      "<div>".repeat(depth),
      "</div>".repeat(depth)
    );

    let out = transform(&html, false);

    assert!(out.contains("<div></div><div></div>"));
    assert!(out.contains("<p>first</p><p>second</p>"));
  }

  #[test]
  fn preserves_template_content_including_nested_templates() {
    let html = r#"
      <html>
        <body>
          <main>
            <p>Visible summary</p>
            <template id="history-item">
              <p><strong>Full history text</strong> of the period.</p>
              <template><p>Nested template text</p></template>
            </template>
          </main>
        </body>
      </html>
    "#;

    for only_main_content in [true, false] {
      let out = transform(html, only_main_content);
      assert!(out.contains("Visible summary"), "{out}");
      assert!(out.contains("Full history text"), "{out}");
      assert!(out.contains("Nested template text"), "{out}");
      assert!(!out.contains("<template"), "{out}");
    }
  }

  #[test]
  fn strips_hidden_dialogs_and_modal_containers_when_only_main_content() {
    let html = r#"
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
    "#;

    let main_only = transform(html, true);
    assert!(main_only.contains("Primary regulation text"));
    assert!(!main_only.contains("Unsupported browser warning"));
    assert!(!main_only.contains("Site feedback form"));
    assert!(main_only.contains("Visible dialog content"));
    assert!(main_only.contains("Open dialog without aria-hidden"));

    let full = transform(html, false);
    assert!(full.contains("Primary regulation text"));
    assert!(full.contains("Unsupported browser warning"));
    assert!(full.contains("Site feedback form"));
    assert!(full.contains("Visible dialog content"));
    assert!(full.contains("Open dialog without aria-hidden"));
  }

  #[test]
  fn preserves_force_included_main_inside_modal_container_or_hidden_dialog() {
    let html = r#"
      <html>
        <body>
          <div class="modal-container"><div id="main"><p>Kept main</p></div></div>
          <div role="dialog" aria-hidden="true"><div id="main"><p>Kept dialog main</p></div></div>
          <main id="main" class="modal-container"><p>Kept self main</p></main>
        </body>
      </html>
    "#;

    let main_only = transform(html, true);
    assert!(main_only.contains("Kept main"));
    assert!(main_only.contains("Kept dialog main"));
    assert!(main_only.contains("Kept self main"));
  }

  #[test]
  fn keeps_widgets_inside_civicplus_main_content_container() {
    let html = r#"
      <html>
        <body>
          <nav class="siteNav">Site navigation</nav>
          <div class="widget widgetQuickLinks">Footer quick links</div>
          <div id="moduleContent" data-cprole="mainContentContainer">
            <div class="widget editor pageStyles"><p>Property tax details</p></div>
            <nav class="widget widgetPages"><a href="/1">Department list</a></nav>
          </div>
        </body>
      </html>
    "#;

    let main_only = transform(html, true);
    assert!(main_only.contains("Property tax details"));
    assert!(main_only.contains("Department list"));
    assert!(!main_only.contains("Site navigation"));
    assert!(!main_only.contains("Footer quick links"));
  }

  #[test]
  fn escapes_unescaped_newlines_in_links_without_double_escaping() {
    assert_eq!(
      post_process_markdown_text("[a\nb](https://example.com)"),
      "[a\\\nb](https://example.com)"
    );

    let single_escaped = "[Title with `/api`\\\nsubtitle](https://example.com/api)";
    assert_eq!(post_process_markdown_text(single_escaped), single_escaped);

    let blank_line_escaped = "[Heading\\\n\\\nDescription](https://example.com/card)";
    assert_eq!(
      post_process_markdown_text(blank_line_escaped),
      blank_line_escaped
    );

    assert_eq!(
      post_process_markdown_text("[literal\\\\\nnext](https://example.com)"),
      "[literal\\\\\\\nnext](https://example.com)"
    );

    let once = post_process_markdown_text("[line 1\n\nline 2](https://example.com)");
    assert_eq!(post_process_markdown_text(&once), once);

    assert_eq!(
      post_process_markdown_text("outside\n[inside\nlink](https://example.com)\nafter"),
      "outside\n[inside\\\nlink](https://example.com)\nafter"
    );

    assert_eq!(
      post_process_markdown_text("[a\r\nb](https://example.com)"),
      "[a\\\r\nb](https://example.com)"
    );
    let crlf_escaped = "[a\\\r\nb](https://example.com)";
    assert_eq!(post_process_markdown_text(crlf_escaped), crlf_escaped);
  }

  #[test]
  fn preserves_headers_inside_main_and_article_while_stripping_top_level_headers() {
    let html = r#"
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
    "#;

    let preserved = transform_with_section_headers(html, true, true);
    assert!(preserved.contains("Main Page Title"));
    assert!(preserved.contains("Section Header"));
    assert!(preserved.contains("Article Title"));
    assert!(preserved.contains("Main body"));
    assert!(preserved.contains("Article body"));
    assert!(!preserved.contains("Site Banner"));
    assert!(!preserved.contains("Topbar class header"));
    assert!(!preserved.contains("In-main nav"));
    assert!(!preserved.contains("Home / Docs"));
    assert!(!preserved.contains("In-main ad"));
    assert!(!preserved.contains("Share links"));

    let legacy = transform_with_section_headers(html, true, false);
    assert!(!legacy.contains("Main Page Title"));
    assert!(!legacy.contains("Section Header"));
    assert!(!legacy.contains("Article Title"));
    assert!(legacy.contains("Main body"));
    assert!(legacy.contains("Article body"));
  }

  #[test]
  fn removes_skip_to_content_links_and_preserves_unclosed_markers() {
    assert_eq!(
      remove_skip_to_content_links("[Skip to Content](#main)Hello"),
      "Hello"
    );
    assert_eq!(
      remove_skip_to_content_links("Before [skip to content](#sec-1) mid [SKIP TO CONTENT](#) end"),
      "Before  mid  end"
    );
    assert_eq!(
      remove_skip_to_content_links("café [Skip to Content](#héllo) 🌍 [Keep](https://example.com)"),
      "café  🌍 [Keep](https://example.com)"
    );
    assert_eq!(
      remove_skip_to_content_links("[Skip to Content](https://example.com)"),
      "[Skip to Content](https://example.com)"
    );
    assert_eq!(
      remove_skip_to_content_links(
        "start [Skip to Content](#a) keep [Skip to Content](#unclosed [Skip to Content](#also-unclosed"
      ),
      "start  keep [Skip to Content](#unclosed [Skip to Content](#also-unclosed"
    );
    assert_eq!(
      remove_skip_to_content_links("[Skip to Content](#first [Skip to Content](#second) tail"),
      " tail"
    );
    assert_eq!(
      remove_skip_to_content_links("[éééééééééé](#main)"),
      "[éééééééééé](#main)"
    );
  }

  #[test]
  fn handles_many_unclosed_skip_to_content_markers_in_linear_time() {
    let input = "[Skip to Content](#".repeat(50_000);
    let start = std::time::Instant::now();
    let out = post_process_markdown_text(&input);
    let elapsed = start.elapsed();

    assert_eq!(out, input);
    assert!(
      elapsed < std::time::Duration::from_secs(2),
      "post_process_markdown_text took too long ({elapsed:?}) on repeated unclosed markers"
    );
  }

  #[test]
  fn strips_heading_permalink_anchors_while_preserving_inline_heading_links() {
    let html = r##"
      <html>
        <body>
          <main>
            <h1 id="contributing">Contributing to MkDocs<a class="headerlink" href="#contributing" title="Permanent link"></a></h1>
            <h2 id="intro">Introduction <a class="header-anchor" href="#intro" aria-label="Permalink to Introduction">&#8203;</a></h2>
            <h2 id="install">Install<a class="headerlink" href="#install" title="Link to this heading">¶</a></h2>
            <h2 id="api"><a class="anchor-link" href="#api" aria-label="Navigate to header: API"></a><span>API</span></h2>
            <h3 id="overview">Overview <a href="#overview" title="Go to Overview">¶</a></h3>
            <h3 id="rustdoc"><a class="doc-anchor" href="#rustdoc">§</a>Traits</h3>
            <h2 id="sr-anchor">Section <a class="anchor" href="#sr-anchor"><span class="sr-only">Permalink to Section</span><svg></svg></a></h2>
            <div class="sl-heading-wrapper"><h2 id="quick">Quick Start</h2><a class="sl-anchor-link" href="#quick"><span class="sr-only">Section titled Quick Start</span></a></div>
            <h2 id="mdn"><a class="heading-anchor" href="#mdn">Try it</a></h2>
            <h2>Using <a href="#config">Config</a> options</h2>
            <h2><a href="https://example.com/guide">External Guide</a></h2>
            <h3><a href="#logo"><img src="/logo.png" alt="Logo" /></a></h3>
            <h3>Details <a href="#info" aria-label="More info"><svg></svg></a></h3>
          </main>
        </body>
      </html>
    "##;

    let cleaned = transform_with_options(html, true, false, true);
    assert!(cleaned.contains("Contributing to MkDocs"));
    assert!(cleaned.contains("Introduction"));
    assert!(cleaned.contains("Install"));
    assert!(cleaned.contains("API"));
    assert!(cleaned.contains("Overview"));
    assert!(cleaned.contains("Traits"));
    assert!(cleaned.contains("Section"));
    assert!(cleaned.contains("Quick Start"));
    assert!(!cleaned.contains("headerlink"));
    assert!(!cleaned.contains("header-anchor"));
    assert!(!cleaned.contains("anchor-link"));
    assert!(!cleaned.contains("doc-anchor"));
    assert!(!cleaned.contains("sl-anchor-link"));
    assert!(!cleaned.contains(""));
    assert!(!cleaned.contains("¶"));
    assert!(!cleaned.contains("§"));
    assert!(!cleaned.contains("Permalink to Section"));
    assert!(!cleaned.contains("Section titled Quick Start"));
    // Real links inside headings stay intact.
    assert!(cleaned.contains("Try it"));
    assert!(cleaned.contains("Config"));
    assert!(cleaned.contains("External Guide"));
    assert!(cleaned.contains("logo.png"));
    assert!(cleaned.contains("More info"));

    // Legacy mode leaves heading anchors untouched.
    let legacy = transform_with_options(html, true, false, false);
    assert!(legacy.contains("headerlink"));
    assert!(legacy.contains("header-anchor"));
  }

  #[test]
  fn strips_skip_links_and_leading_boilerplate_while_preserving_main_content() {
    let html = r##"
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
            <h1>Real Page Title</h1>
            <p>Primary documentation prose that must be preserved.</p>
            <p>See <a href="#details">details below</a> for more.</p>
            <a class="sr-only" href="#footnote-1">Footnote 1</a>
            <div role="banner"><p>Banner inside main stays</p></div>
          </main>
          <div role="complementary">
            <h1>Protected wrapper heading</h1>
            <p>Never strip containers holding h1 or main.</p>
          </div>
        </body>
      </html>
    "##;

    let cleaned = transform_with_options(html, true, false, true);
    assert!(cleaned.contains("Real Page Title"));
    assert!(cleaned.contains("Primary documentation prose that must be preserved."));
    assert!(cleaned.contains("details below"));
    assert!(cleaned.contains("Footnote 1"));
    assert!(cleaned.contains("Banner inside main stays"));
    assert!(cleaned.contains("Protected wrapper heading"));
    assert!(!cleaned.contains("Documentation Index"));
    assert!(!cleaned.contains("Skip to main content"));
    assert!(!cleaned.contains("Skip to content"));
    assert!(!cleaned.contains("Jump to content"));
    assert!(!cleaned.contains("Navigation"));
    assert!(!cleaned.contains("Section 1"));
    assert!(!cleaned.contains("Site banner notice"));
    assert!(!cleaned.contains("On this page"));
    assert!(!cleaned.contains("Assistant AI responses"));
    assert!(!cleaned.contains("Home"));

    // onlyMainContent: false leaves boilerplate intact.
    let full = transform_with_options(html, false, false, true);
    assert!(full.contains("Documentation Index"));
    assert!(full.contains("Skip to main content"));
  }

  fn checked(html: &str, fallback: bool) -> TransformHtmlChecked {
    transform_html_checked(
      TransformHtmlOptions {
        html: html.to_string(),
        url: "https://example.com".to_string(),
        include_tags: Vec::new(),
        exclude_tags: Vec::new(),
        only_main_content: true,
        preserve_section_headers: false,
        strip_permalinks_and_boilerplate: false,
      },
      fallback,
    )
    .expect("transform_html_checked should succeed")
  }

  fn article_in_widget(paragraphs: usize) -> String {
    let body =
      "<p>Article paragraph with enough words to count as real prose here.</p>".repeat(paragraphs);
    format!(
      r#"<html><body>
        <header><nav><a href="/">Home</a></nav></header>
        <main><article class="widget">{body}<aside class="sidebar"><p>Related</p></aside></article></main>
        <footer><p>Footer text</p></footer>
      </body></html>"#
    )
  }

  #[test]
  fn reports_and_redoes_paragraph_misfire_with_metrics() {
    let html = article_in_widget(40);

    let shadow = checked(&html, false);
    assert!(shadow.main_content_misfired);
    assert!(shadow.text_before_chars >= MISFIRE_MIN_TEXT_CHARS);
    assert_eq!(shadow.text_after_chars, 0);
    assert_eq!(shadow.retention_percent, 0);
    assert!(shadow.fallback_html_len.is_none());
    assert_eq!(shadow.html, transform(&html, true));

    let enforced = checked(&html, true);
    assert!(enforced.main_content_misfired);
    assert!(enforced.html.contains("Article paragraph"));
    assert!(!enforced.html.contains("Home"));
    assert!(!enforced.html.contains("Footer text"));
    assert!(!enforced.html.contains("Related"));
    assert!(enforced.fallback_html_len.unwrap() > enforced.baseline_html_len);
    assert!(enforced.fallback_text_chars.unwrap() >= MISFIRE_MIN_TEXT_CHARS);
  }

  #[test]
  fn catches_non_paragraph_misfires_across_tables_modals_docs_and_text_layers() {
    let table_rows =
      "<tr><th>Item</th><td>Quarterly metric description with concrete details and figures.</td><td>42.5</td></tr>"
        .repeat(40);
    let table_html = format!(
      r#"<html><body>
        <header><a href="/">Top</a></header>
        <div class="widget"><table>{table_rows}</table></div>
        <footer><p>Footer</p></footer>
      </body></html>"#
    );
    let table_res = checked(&table_html, true);
    assert!(table_res.main_content_misfired);
    assert!(table_res.html.contains("Quarterly metric description"));
    assert!(!table_res.html.contains("Footer"));

    let statute_lines =
      "SECTION 101. Regulatory compliance and reporting obligations for covered entities.\n"
        .repeat(40);
    let modal_html = format!(
      r#"<html><body>
        <header><a href="/">Portal</a></header>
        <div class="modal"><div class="modal-body"><pre>{statute_lines}</pre></div></div>
        <div role="dialog" aria-hidden="true"><p>Hidden alert</p></div>
        <footer>Footer</footer>
      </body></html>"#
    );
    let modal_res = checked(&modal_html, true);
    assert!(modal_res.main_content_misfired);
    assert!(modal_res.html.contains("SECTION 101"));
    assert!(!modal_res.html.contains("Hidden alert"));

    let nav_links = r#"<li><a href="/doc">Sidebar Documentation Link</a></li>"#.repeat(120);
    let dl_items =
      "<dt>maxRetries</dt><dd>Maximum retry count when an upstream service returns a transient status.</dd>"
        .repeat(40);
    let docs_html = format!(
      r#"<html><body>
        <nav><ul>{nav_links}</ul></nav>
        <div class="navigation"><dl>{dl_items}</dl></div>
        <div role="navigation"><a href="/extra">Landmark Nav</a></div>
      </body></html>"#
    );
    let docs_res = checked(&docs_html, true);
    assert!(docs_res.main_content_misfired);
    assert!(docs_res.html.contains("Maximum retry count"));
    assert!(!docs_res.html.contains("Sidebar Documentation Link"));
    assert!(!docs_res.html.contains("Landmark Nav"));

    let spans =
      "<span>Architectural overview of distributed request scheduling and backpressure.</span>"
        .repeat(40);
    let pdfjs_html = format!(
      r#"<html><body>
        <div id="toolbar"><button>Zoom In</button></div>
        <div class="overlay"><div class="page"><div class="textLayer">{spans}</div></div></div>
      </body></html>"#
    );
    let pdfjs_res = checked(&pdfjs_html, true);
    assert!(pdfjs_res.main_content_misfired);
    assert!(pdfjs_res.html.contains("Architectural overview"));
  }

  #[test]
  fn avoids_false_positives_on_chrome_heavy_pages_hidden_modals_and_caller_excludes() {
    let menu_links =
      r#"<li><a href="/cat">Mega Menu Navigation Category Item</a></li>"#.repeat(150);
    let footer_links = r#"<li><a href="/legal">Footer Legal Directory Link</a></li>"#.repeat(80);
    let chrome_heavy = format!(
      r#"<html><body>
        <aside><p>{}</p></aside>
        <div class="cookie"><p>{}</p></div>
        <div class="menu"><ul>{menu_links}</ul></div>
        <div class="modal" style="display: none"><p>{}</p></div>
        <div role="dialog" aria-hidden="true"><p>{}</p></div>
        <main><h1>Welcome</h1><p>Short landing summary.</p></main>
        <div class="footer"><ul>{footer_links}</ul></div>
      </body></html>"#,
      "Related sidebar paragraph prose. ".repeat(80),
      "Cookie policy consent banner text. ".repeat(80),
      "Hidden modal cookie settings description. ".repeat(80),
      "Unsupported browser dialog text. ".repeat(80),
    );
    let chrome_res = checked(&chrome_heavy, true);
    assert!(!chrome_res.main_content_misfired);
    assert_eq!(chrome_res.html, transform(&chrome_heavy, true));

    let caller_excluded = transform_html_checked(
      TransformHtmlOptions {
        html: article_in_widget(40).replace(r#"class="widget""#, r#"class="story""#),
        url: "https://example.com".to_string(),
        include_tags: Vec::new(),
        exclude_tags: vec![".story".to_string()],
        only_main_content: true,
        preserve_section_headers: false,
        strip_permalinks_and_boilerplate: false,
      },
      true,
    )
    .expect("transform_html_checked should succeed");
    assert!(!caller_excluded.main_content_misfired);
    assert!(!caller_excluded.html.contains("Article paragraph"));
  }

  #[test]
  fn preserves_base_href_resolution_when_exclude_tags_contains_base() {
    let body = "<p>Article paragraph with enough words to count as real prose here.</p>".repeat(40);
    let html = format!(
      r#"<html><head><base href="https://cdn.example.com/docs/"></head><body>
        <article class="widget"><a href="guide.html">Guide</a>{body}</article>
      </body></html>"#
    );
    let res = transform_html_checked(
      TransformHtmlOptions {
        html,
        url: "https://example.com/page".to_string(),
        include_tags: Vec::new(),
        exclude_tags: vec!["base".to_string()],
        only_main_content: true,
        preserve_section_headers: false,
        strip_permalinks_and_boilerplate: false,
      },
      true,
    )
    .expect("transform_html_checked should succeed");
    assert!(res.main_content_misfired);
    assert!(
      res
        .html
        .contains(r#"href="https://cdn.example.com/docs/guide.html""#)
    );
  }

  #[test]
  fn handles_nested_chrome_and_force_include_in_single_pass() {
    let body = "<p>Main body prose inside deeply nested chrome wrapper.</p>".repeat(50);
    let nested_with_main = format!(
      r#"{}<main id="main">{body}</main>{}"#,
      "<nav>".repeat(120),
      "</nav>".repeat(120),
    );
    let with_main = checked(&nested_with_main, true);
    assert!(with_main.text_before_chars >= MISFIRE_MIN_TEXT_CHARS);
    assert!(!with_main.main_content_misfired);

    let nested_chrome_only = format!(
      "{}<p>{}</p>{}<main><h1>Title</h1><p>Short.</p></main>",
      "<nav>".repeat(120),
      "Navigation prose without any force included main element. ".repeat(50),
      "</nav>".repeat(120),
    );
    let chrome_only = checked(&nested_chrome_only, true);
    assert!(!chrome_only.main_content_misfired);
    assert!(chrome_only.text_before_chars > 0 && chrome_only.text_before_chars < 50);

    let sibling_aside_in_rescued_nav = format!(
      r#"<html><body><nav><aside><p>{}</p></aside><main id="main"><p>Short main.</p></main></nav></body></html>"#,
      "Sidebar prose that must still be excluded. ".repeat(80),
    );
    let sibling_res = checked(&sibling_aside_in_rescued_nav, true);
    assert!(!sibling_res.main_content_misfired);
    assert!(sibling_res.text_before_chars > 0 && sibling_res.text_before_chars < 50);
  }

  #[test]
  fn strips_inert_template_elements() {
    let html = r#"<html><body>
      <main><h1>Documentation</h1><p>Visible body content.</p></main>
      <template id="app-config">{"settings":{"theme":"light"}}</template>
      <template><p>Inert template markup</p></template>
    </body></html>"#;

    for only_main in [true, false] {
      let out = transform(html, only_main);
      assert!(out.contains("Visible body content."));
      assert!(!out.contains("<template"));
      assert!(!out.contains("settings"));
      assert!(!out.contains("Inert template markup"));
    }

    let included = transform_html(TransformHtmlOptions {
      html: html.to_string(),
      url: "https://example.com".to_string(),
      include_tags: vec!["p".to_string(), "template".to_string()],
      exclude_tags: Vec::new(),
      only_main_content: false,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
    })
    .expect("transform_html should succeed");
    assert!(included.contains("Visible body content."));
    assert!(!included.contains("<template"));
    assert!(!included.contains("settings"));
    assert!(!included.contains("Inert template markup"));
  }
}
