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

const MAX_METADATA_HEADINGS: usize = 500;
const MAX_METADATA_HEADING_CHARS: usize = 1_000;
const MAX_METADATA_ALTERNATES: usize = 500;
const MAX_JSON_LD_ITEMS: usize = 50;
const MAX_JSON_LD_BLOCK_BYTES: usize = 256 * 1024;
const MAX_JSON_LD_TOTAL_BYTES: usize = 256 * 1024;

const RESERVED_STRUCTURED_METADATA_KEYS: [&str; 5] =
  ["canonicalUrl", "author", "alternates", "headings", "jsonLd"];

fn has_rel_token(rel: &str, expected: &str) -> bool {
  rel
    .split_whitespace()
    .any(|token| token.eq_ignore_ascii_case(expected))
}

fn extract_canonical_url(document: &NodeRef) -> Option<String> {
  let links = document.select("link[rel][href]").ok()?;
  for link in links {
    let attrs = link.attributes.borrow();
    let Some(rel) = attrs.get("rel") else {
      continue;
    };
    if !has_rel_token(rel, "canonical") {
      continue;
    }
    if let Some(href) = attrs.get("href").map(str::trim).filter(|s| !s.is_empty()) {
      return Some(href.to_string());
    }
  }
  None
}

fn extract_author(document: &NodeRef) -> Option<String> {
  const AUTHOR_SELECTORS: [&str; 7] = [
    "meta[name=\"author\" i]",
    "meta[property=\"article:author\" i]",
    "meta[name=\"article:author\" i]",
    "meta[property=\"og:author\" i]",
    "meta[name=\"og:author\" i]",
    "meta[property=\"book:author\" i]",
    "meta[itemprop=\"author\" i]",
  ];

  for selector in AUTHOR_SELECTORS {
    let Ok(matches) = document.select(selector) else {
      continue;
    };
    for node in matches {
      let attrs = node.attributes.borrow();
      if let Some(content) = attrs
        .get("content")
        .map(str::trim)
        .filter(|s| !s.is_empty())
      {
        return Some(content.to_string());
      }
    }
  }

  None
}

fn extract_alternates(document: &NodeRef) -> Vec<Value> {
  let mut alternates = Vec::new();
  let Ok(links) = document.select("link[rel][href]") else {
    return alternates;
  };

  for link in links {
    if alternates.len() >= MAX_METADATA_ALTERNATES {
      break;
    }
    let attrs = link.attributes.borrow();
    let Some(rel) = attrs.get("rel") else {
      continue;
    };
    if !has_rel_token(rel, "alternate") {
      continue;
    }
    let Some(href) = attrs.get("href").map(str::trim).filter(|s| !s.is_empty()) else {
      continue;
    };

    let mut entry = serde_json::Map::new();
    entry.insert("href".to_string(), Value::String(href.to_string()));

    if let Some(hreflang) = attrs
      .get("hreflang")
      .map(str::trim)
      .filter(|s| !s.is_empty())
    {
      entry.insert("hreflang".to_string(), Value::String(hreflang.to_string()));
    }
    if let Some(mime_type) = attrs.get("type").map(str::trim).filter(|s| !s.is_empty()) {
      entry.insert("type".to_string(), Value::String(mime_type.to_string()));
    }
    if let Some(title) = attrs.get("title").map(str::trim).filter(|s| !s.is_empty()) {
      entry.insert("title".to_string(), Value::String(title.to_string()));
    }

    alternates.push(Value::Object(entry));
  }

  alternates
}

fn extract_heading_text(root: &NodeRef) -> String {
  let mut out = String::new();
  let mut char_count = 0usize;
  let mut pending_space = false;
  let mut stack: Vec<NodeRef> = root.children().collect();
  stack.reverse();

  while let Some(node) = stack.pop() {
    if char_count >= MAX_METADATA_HEADING_CHARS {
      break;
    }
    if let Some(text) = node.as_text() {
      for ch in text.borrow().chars() {
        if ch.is_whitespace() {
          if char_count > 0 {
            pending_space = true;
          }
          continue;
        }
        if pending_space {
          if char_count + 1 >= MAX_METADATA_HEADING_CHARS {
            return out;
          }
          out.push(' ');
          char_count += 1;
          pending_space = false;
        }
        if char_count >= MAX_METADATA_HEADING_CHARS {
          return out;
        }
        out.push(ch);
        char_count += 1;
      }
      continue;
    }
    if let Some(el) = node.as_element() {
      let tag = el.name.local.as_ref();
      if tag.eq_ignore_ascii_case("script")
        || tag.eq_ignore_ascii_case("style")
        || tag.eq_ignore_ascii_case("noscript")
        || tag.eq_ignore_ascii_case("template")
      {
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

fn extract_headings(document: &NodeRef) -> Vec<Value> {
  let mut headings = Vec::new();
  let Ok(nodes) = document.select("h1, h2, h3, h4, h5, h6") else {
    return headings;
  };

  for heading in nodes {
    if headings.len() >= MAX_METADATA_HEADINGS {
      break;
    }
    let level: u64 = match heading.name.local.as_ref() {
      "h1" | "H1" => 1,
      "h2" | "H2" => 2,
      "h3" | "H3" => 3,
      "h4" | "H4" => 4,
      "h5" | "H5" => 5,
      "h6" | "H6" => 6,
      _ => continue,
    };
    let text = extract_heading_text(heading.as_node());
    if text.is_empty() {
      continue;
    }

    let mut entry = serde_json::Map::new();
    entry.insert("level".to_string(), Value::Number(level.into()));
    entry.insert("text".to_string(), Value::String(text));
    headings.push(Value::Object(entry));
  }

  headings
}

fn extract_json_ld(document: &NodeRef) -> Vec<Value> {
  let mut results = Vec::new();
  let mut total_bytes = 0usize;
  let Ok(scripts) = document.select("script[type]") else {
    return results;
  };

  for script in scripts {
    if results.len() >= MAX_JSON_LD_ITEMS || total_bytes >= MAX_JSON_LD_TOTAL_BYTES {
      break;
    }
    let is_json_ld = script
      .attributes
      .borrow()
      .get("type")
      .and_then(|t| t.split(';').next())
      .map(str::trim)
      .is_some_and(|t| t.eq_ignore_ascii_case("application/ld+json"));
    if !is_json_ld {
      continue;
    }

    let raw = script.text_contents();
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_JSON_LD_BLOCK_BYTES {
      continue;
    }

    let Ok(parsed) = serde_json::from_str::<Value>(trimmed) else {
      continue;
    };

    let candidates: Vec<Value> = match parsed {
      Value::Object(_) => vec![parsed],
      Value::Array(items) => items
        .into_iter()
        .filter(|item| matches!(item, Value::Object(_)))
        .collect(),
      _ => continue,
    };

    for candidate in candidates {
      if results.len() >= MAX_JSON_LD_ITEMS {
        break;
      }
      let Ok(serialized) = serde_json::to_string(&candidate) else {
        continue;
      };
      let size = serialized.len();
      if total_bytes.saturating_add(size) > MAX_JSON_LD_TOTAL_BYTES {
        continue;
      }
      total_bytes = total_bytes.saturating_add(size);
      results.push(candidate);
    }
  }

  results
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
      if RESERVED_STRUCTURED_METADATA_KEYS.contains(&name) {
        continue;
      }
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

  if let Some(canonical_url) = extract_canonical_url(document) {
    out.insert("canonicalUrl".to_string(), Value::String(canonical_url));
  }

  if let Some(author) = extract_author(document) {
    out.insert("author".to_string(), Value::String(author));
  }

  let alternates = extract_alternates(document);
  if !alternates.is_empty() {
    out.insert("alternates".to_string(), Value::Array(alternates));
  }

  let headings = extract_headings(document);
  if !headings.is_empty() {
    out.insert("headings".to_string(), Value::Array(headings));
  }

  let json_ld = extract_json_ld(document);
  if !json_ld.is_empty() {
    out.insert("jsonLd".to_string(), Value::Array(json_ld));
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

// Image galleries and lightboxes wrap content images in buttons; an alt text marks a content image.
fn wraps_described_image(btn: &NodeRef) -> bool {
  btn.select("img[alt]").is_ok_and(|mut imgs| {
    imgs.any(|img| {
      img
        .attributes
        .borrow()
        .get("alt")
        .is_some_and(|alt| !alt.trim().is_empty())
    })
  })
}

static PROTECTED_CONTENT_SELECTORS: LazyLock<Option<Selectors>> = LazyLock::new(|| {
  Selectors::compile("main, article, [role=\"main\" i], .entry-content, .post-body").ok()
});

static PROTECTED_PAGE_SELECTORS: LazyLock<Option<Selectors>> =
  LazyLock::new(|| Selectors::compile("main, [role=\"main\" i], .entry-content, .post-body").ok());

static MATH_OR_CODE_SELECTORS: LazyLock<Option<Selectors>> = LazyLock::new(|| {
  Selectors::compile(
    "pre, code, math, .katex, .MathJax, [class*=\"katex\" i], [class*=\"mathjax\" i], [class*=\"mjx\" i]",
  )
  .ok()
});

static BOILERPLATE_SECTION_PROTECTED: LazyLock<Option<Selectors>> =
  LazyLock::new(|| Selectors::compile("h1, article, main, pre, table, [role=\"main\" i]").ok());

static EXCLUDE_ALWAYS_CHROME_SELECTORS: LazyLock<Option<Selectors>> = LazyLock::new(|| {
  Selectors::compile(concat!(
    "tool-tip, [role=\"alertdialog\" i], [role=\"tooltip\" i], [role=\"search\" i], ",
    "[role=\"menu\" i], [role=\"menubar\" i], [role=\"toolbar\" i], ",
    "#onetrust-consent-sdk, #onetrust-banner-sdk, #CybotCookiebotDialog, ",
    "#truste-consent-track, #consent_blackbar, #osano-cm-window, ",
    ".cky-consent-container, .cky-modal, .cky-preference-center, ",
    "[id*=\"cookie-consent\" i], [id*=\"cookie-banner\" i], ",
    "[id*=\"cookie-notice\" i], [id*=\"cookie-modal\" i], ",
    "[class*=\"cookie-consent\" i], [class*=\"cookie-banner\" i], ",
    "[class*=\"cookie-notice\" i], [class*=\"cookie-modal\" i], ",
    "[class*=\"consent-banner\" i], [class*=\"awsccc-\"]",
  ))
  .ok()
});

static EXTRA_NON_MAIN_SELECTORS: LazyLock<Option<Selectors>> = LazyLock::new(|| {
  Selectors::compile(concat!(
    "[id*=\"sidebar\" i], .popover, .s-popover, .tooltip, ",
    "[class*=\"billboard\" i], .crayons-bb, ",
    ".social-share, .share-buttons, .article-share, .post-share, ",
    ".pagination, .pager, .newsletter, .subscribe-box, .signup-prompt, ",
    "[class*=\"signedOutBanner\" i], [class*=\"copy-feedback\" i], ",
    ".js-bottom-notice, .js-post-menu, .post-menu, .js-voting-container, ",
    "[data-testid=\"issue-viewer-metadata-container\"], [data-testid=\"headerSignUpButton\"], ",
    ".comment-respond, #respond, .toc, #toc, ",
    "devsite-feedback, devsite-page-rating, .devsite-content-data, ",
    "awsdocs-page-header-container, awsdocs-thumb-feedback",
  ))
  .ok()
});

static CARD_LIST_CHROME_SELECTORS: LazyLock<Option<Selectors>> = LazyLock::new(|| {
  Selectors::compile(concat!(
    ".related-posts, .related-articles, .related-content, ",
    ".recommended-posts, .popular-posts, #related-posts, .PopularPosts, ",
    ".comments-area, #substack-comments, #wpdcom, article section#comments",
  ))
  .ok()
});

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

fn strip_heading_permalinks(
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

  Ok(())
}

fn strip_skip_links_and_boilerplate(
  document: &NodeRef,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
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

fn strip_heading_permalinks_and_boilerplate(
  document: &NodeRef,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
  strip_heading_permalinks(document)?;
  strip_skip_links_and_boilerplate(document)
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
  #[serde(default)]
  pub use_gbdt_main_content: bool,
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
      .is_some_and(|s| s.matches(el_ref))
      || EXCLUDE_ALWAYS_CHROME_SELECTORS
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
  has_link_or_img: bool,
  has_force_include: bool,
}

struct VisibleContentSummary {
  substantive_chars: usize,
  has_link_or_img: bool,
}

fn has_non_empty_img_source(el_ref: &NodeDataRef<ElementData>) -> bool {
  let attrs = el_ref.attributes.borrow();
  ["src", "data-src", "srcset", "data-srcset"]
    .iter()
    .any(|attr| attrs.get(*attr).is_some_and(|v| !v.trim().is_empty()))
}

fn scan_visible_content(
  document: &NodeRef,
  exclude_tags: &[String],
  preserve_section_headers: bool,
) -> VisibleContentSummary {
  const FLAG_CHROME: u8 = 1 << 0;
  const FLAG_INTERACTIVE: u8 = 1 << 1;
  const FLAG_ANCHOR: u8 = 1 << 2;
  const FLAG_CONTENT_ANCESTOR: u8 = 1 << 3;
  const FLAG_MAIN_ROOT: u8 = 1 << 4;

  let caller_excluded = compile_exclude_selectors(exclude_tags);
  let mut total = 0usize;
  let mut has_link_or_img = false;
  let mut hard_skip_depth = 0usize;
  let mut interactive_depth = 0usize;
  let mut anchor_depth = 0usize;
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
              has_link_or_img: false,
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
          if tag == "img" && has_non_empty_img_source(&el_ref) {
            if let Some(frame) = chrome_stack.last_mut() {
              frame.has_link_or_img = true;
            } else {
              has_link_or_img = true;
            }
          }
          if matches!(
            tag,
            "a" | "button" | "select" | "option" | "textarea" | "input"
          ) {
            flags |= FLAG_INTERACTIVE;
            interactive_depth += 1;
          }
          if tag == "a" {
            flags |= FLAG_ANCHOR;
            anchor_depth += 1;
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
        } else if hard_skip_depth == 0 {
          if let Some(text) = node.as_text() {
            if interactive_depth == 0 {
              let count = collapsed_char_count(&text.borrow());
              if let Some(frame) = chrome_stack.last_mut() {
                frame.chars += count;
              } else {
                total += count;
              }
            } else if anchor_depth > 0 && text.borrow().chars().any(|c| !c.is_whitespace()) {
              if let Some(frame) = chrome_stack.last_mut() {
                frame.has_link_or_img = true;
              } else {
                has_link_or_img = true;
              }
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
        if flags & FLAG_ANCHOR != 0 {
          anchor_depth -= 1;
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
                parent.has_link_or_img |= frame.has_link_or_img;
              } else {
                total += frame.chars;
                has_link_or_img |= frame.has_link_or_img;
              }
            }
          }
        }
      }
    }
  }

  VisibleContentSummary {
    substantive_chars: total,
    has_link_or_img,
  }
}

/// Counts visible, non-link body text outside semantic page furniture, hidden
/// elements, and caller exclusions in a single O(N) non-mutating tree walk.
fn substantive_text_chars(
  document: &NodeRef,
  exclude_tags: &[String],
  preserve_section_headers: bool,
) -> usize {
  scan_visible_content(document, exclude_tags, preserve_section_headers).substantive_chars
}

fn select_all(node: &NodeRef, selector: &str) -> Vec<NodeDataRef<ElementData>> {
  node.select(selector).into_iter().flatten().collect()
}

fn has_ancestor_tag(node: &NodeRef, tag_name: &str) -> bool {
  node
    .ancestors()
    .elements()
    .any(|el| el.name.local.as_ref().eq_ignore_ascii_case(tag_name))
}

fn has_class_matching(el: &ElementData, exact: &[&str], substr: &[&str]) -> bool {
  el.attributes.borrow().get("class").is_some_and(|cls| {
    cls.split_whitespace().any(|tok| {
      let lower = tok.to_ascii_lowercase();
      exact.contains(&lower.as_str()) || substr.iter().any(|s| lower.contains(s))
    })
  })
}

fn lang_from_url(url: &Url) -> String {
  let filename = url
    .path()
    .rsplit('/')
    .next()
    .unwrap_or("")
    .to_ascii_lowercase();
  if filename == "dockerfile" || filename.starts_with("dockerfile.") {
    return "dockerfile".to_string();
  }
  let ext = filename.rsplit_once('.').map(|(_, e)| e).unwrap_or("");
  match ext {
    "rs" => "rust",
    "py" => "python",
    "ts" | "mts" | "cts" => "typescript",
    "js" | "mjs" | "cjs" => "javascript",
    "kt" | "kts" => "kotlin",
    "c" | "h" => "c",
    "cc" | "cpp" | "cxx" | "hpp" | "hh" => "cpp",
    "cs" => "csharp",
    "rb" => "ruby",
    "sh" | "bash" | "zsh" => "bash",
    "json" | "jsonc" => "json",
    "yaml" | "yml" => "yaml",
    "xml" | "plist" => "xml",
    "html" | "htm" => "html",
    "proto" => "protobuf",
    "tf" | "hcl" => "hcl",
    e if matches!(
      e,
      "tsx"
        | "jsx"
        | "go"
        | "java"
        | "swift"
        | "php"
        | "toml"
        | "css"
        | "scss"
        | "sql"
        | "dockerfile"
    ) =>
    {
      return e.to_string();
    }
    _ => "",
  }
  .to_string()
}

fn el_lang(el: &ElementData) -> Option<String> {
  let attrs = el.attributes.borrow();
  let mut parts = attrs.get("class")?.split_whitespace();
  while let Some(part) = parts.next() {
    let lower = part.to_ascii_lowercase();
    let candidate = if lower == "brush:" {
      parts.next().map(|next| next.to_ascii_lowercase())
    } else {
      ["language-", "lang-", "brush:"]
        .iter()
        .find_map(|prefix| lower.strip_prefix(prefix).map(str::to_string))
    };
    if let Some(raw) = candidate {
      let lang = raw.trim_matches(';');
      if !lang.is_empty()
        && lang
          .chars()
          .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
      {
        return Some(lang.to_string());
      }
    }
  }
  None
}

fn replace_with_pre(target: &NodeRef, code_text: &str, lang: &str) -> Option<NodeRef> {
  if code_text.trim().is_empty() {
    return None;
  }
  let clean_lang: String = lang
    .chars()
    .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
    .collect();
  let html = if clean_lang.is_empty() {
    "<pre><code></code></pre>".to_string()
  } else {
    format!("<pre><code class=\"language-{clean_lang}\"></code></pre>")
  };
  let frag = parse_html().one(html.as_str()).document_node;
  let pre = frag.select_first("pre").ok()?.as_node().clone();
  let code = pre.select_first("code").ok()?.as_node().clone();
  code.append(NodeRef::new_text(code_text.replace('\u{00a0}', " ")));
  pre.detach();
  target.insert_before(pre.clone());
  target.detach();
  Some(pre)
}

fn direct_child_tds(tr: &NodeRef) -> Vec<NodeDataRef<ElementData>> {
  tr.children()
    .filter_map(|c| c.into_element_ref())
    .filter(|e| e.name.local.as_ref().eq_ignore_ascii_case("td"))
    .collect()
}

fn strip_line_numbers_class(el: &ElementData) {
  let new_class = el.attributes.borrow().get("class").and_then(|cls| {
    let has_match = cls
      .split_whitespace()
      .any(|p| p.to_ascii_lowercase().contains("line-numbers"));
    has_match.then(|| {
      cls
        .split_whitespace()
        .filter(|p| !p.to_ascii_lowercase().contains("line-numbers"))
        .collect::<Vec<_>>()
        .join(" ")
    })
  });
  if let Some(new_cls) = new_class {
    el.attributes.borrow_mut().insert("class", new_cls);
  }
}

fn normalize_code_blocks(document: &NodeRef, url: &Url) -> Vec<NodeRef> {
  const GUTTER_EXACT: &[&str] = &[
    "gutter",
    "linenos",
    "blob-num",
    "hljs-ln-numbers",
    "hljs-ln-n",
  ];
  const GUTTER_SUBSTR: &[&str] = &["linenum", "line-num", "line-gutter"];
  const CODE_EXACT: &[&str] = &[
    "code",
    "source",
    "blob-code",
    "blob-code-inner",
    "js-file-line",
    "hljs-ln-code",
  ];
  const CODE_SUBSTR: &[&str] = &["linecontents", "line-content"];

  let origins = select_all(document, "pre.enlighter-origin, pre.EnlighterJSRAW");
  if !origins.is_empty() {
    for origin in origins {
      let mut attrs = origin.attributes.borrow_mut();
      attrs.remove("hidden");
      if attrs.get("style").is_some_and(has_hidden_inline_style) {
        attrs.remove("style");
      }
      let lang = attrs
        .get("data-enlighter-language")
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty() && !matches!(s.as_str(), "generic" | "null" | "raw"));
      if let Some(l) = lang {
        let existing = attrs.get("class").unwrap_or("").to_string();
        if !existing.contains("language-") {
          attrs.insert("class", format!("{existing} language-{l}"));
        }
      }
    }
    for d in select_all(document, ".enlighter-default") {
      d.as_node().detach();
    }
  }

  // Strip `line-numbers` tokens from <pre> and <code> because Go's RobustCodeBlock
  // treats any class containing "line-numbers" as a gutter and drops the block.
  for pre in select_all(document, "pre") {
    let node = pre.as_node();
    for j in select_all(
      node,
      ".line-numbers-rows, button, svg, [role=\"button\"], [class*=\"copy-btn\" i], [class*=\"copy-button\" i], .highlight__panel",
    ) {
      j.as_node().detach();
    }
    strip_line_numbers_class(&pre);
    for code in node.select("code").into_iter().flatten() {
      strip_line_numbers_class(&code);
    }
  }

  let mut viewer_pres = Vec::new();
  for ta in select_all(
    document,
    "textarea#read-only-cursor-text-area, textarea[data-testid=\"read-only-cursor-text-area\"]",
  ) {
    if let Some(pre) = replace_with_pre(
      ta.as_node(),
      &ta.as_node().text_contents(),
      &lang_from_url(url),
    ) {
      viewer_pres.push(pre);
    }
  }

  for tbl in select_all(document, "table") {
    let tbl_node = tbl.as_node();
    if has_ancestor_tag(tbl_node, "pre")
      || tbl_node.parent().is_none()
      || tbl_node
        .select("th")
        .is_ok_and(|mut it| it.next().is_some())
    {
      continue;
    }

    let trs: Vec<_> = tbl_node
      .select("tr")
      .into_iter()
      .flatten()
      .filter(|tr| {
        tr.as_node()
          .ancestors()
          .find(|p| {
            p == tbl_node
              || p
                .as_element()
                .is_some_and(|el| el.name.local.as_ref().eq_ignore_ascii_case("table"))
          })
          .as_ref()
          == Some(tbl_node)
      })
      .collect();
    if trs.is_empty() {
      continue;
    }

    let mut lang = el_lang(&tbl)
      .or_else(|| {
        tbl_node
          .parent()
          .and_then(|p| p.into_element_ref())
          .and_then(|p| el_lang(&p))
      })
      .unwrap_or_default();

    if trs.len() == 1 {
      let tds = direct_child_tds(trs[0].as_node());
      if tds.len() == 2
        && has_class_matching(&tds[0], GUTTER_EXACT, GUTTER_SUBSTR)
        && (has_class_matching(&tds[1], CODE_EXACT, CODE_SUBSTR)
          || tds[1]
            .as_node()
            .select("pre, .line")
            .is_ok_and(|mut it| it.next().is_some()))
      {
        let code_text = if let Ok(pre_el) = tds[1].as_node().select_first("pre") {
          if lang.is_empty() {
            lang = el_lang(&pre_el)
              .or_else(|| {
                pre_el
                  .as_node()
                  .select_first("code")
                  .ok()
                  .and_then(|c| el_lang(&c))
              })
              .unwrap_or_default();
          }
          pre_el.as_node().text_contents()
        } else {
          let lines: Vec<String> = tds[1]
            .as_node()
            .select(".line")
            .into_iter()
            .flatten()
            .map(|l| l.as_node().text_contents().replace('\r', ""))
            .collect();
          if lines.is_empty() {
            tds[1].as_node().text_contents()
          } else {
            lines.join("\n")
          }
        };
        if lang.is_empty() {
          lang = lang_from_url(url);
        }
        replace_with_pre(tbl_node, &code_text, &lang);
      }
      continue;
    }

    let mut matched_rows = 0usize;
    let mut lines = Vec::with_capacity(trs.len());
    for tr in &trs {
      let tds = direct_child_tds(tr.as_node());
      if tds.len() != 2 {
        continue;
      }
      let has_line_attr = tds[0].attributes.borrow().get("data-line-number").is_some();
      if (has_line_attr || has_class_matching(&tds[0], GUTTER_EXACT, GUTTER_SUBSTR))
        && (has_line_attr || has_class_matching(&tds[1], CODE_EXACT, CODE_SUBSTR))
      {
        matched_rows += 1;
        let raw = tds[1].as_node().text_contents().replace('\r', "");
        let line = raw.strip_prefix('\n').unwrap_or(&raw);
        lines.push(line.strip_suffix('\n').unwrap_or(line).to_string());
      }
    }

    if matched_rows >= 2 && matched_rows == trs.len() {
      if lang.is_empty() {
        lang = lang_from_url(url);
      }
      replace_with_pre(tbl_node, &lines.join("\n"), &lang);
    }
  }

  viewer_pres
}

fn non_ws_len(node: &NodeRef) -> usize {
  node
    .descendants()
    .text_nodes()
    .map(|t| t.borrow().chars().filter(|c| !c.is_whitespace()).count())
    .sum()
}

fn has_non_ws_text(node: &NodeRef) -> bool {
  node
    .descendants()
    .text_nodes()
    .any(|t| t.borrow().chars().any(|c| !c.is_whitespace()))
}

fn body_non_ws_len(document: &NodeRef) -> usize {
  document
    .select_first("body")
    .ok()
    .map_or(0, |b| non_ws_len(b.as_node()))
}

fn has_math_or_diagram_ancestor(node: &NodeRef) -> bool {
  const SUBSTRS: &[&str] = &["katex", "mathjax", "mjx", "mermaid", "diagram", "chart"];
  node.ancestors().elements().any(|el| {
    let tag = el.name.local.as_ref();
    tag.eq_ignore_ascii_case("math")
      || tag.eq_ignore_ascii_case("mjx-container")
      || tag.eq_ignore_ascii_case("figure")
      || has_class_matching(&el, &[], SUBSTRS)
  })
}

fn is_collapsible_or_tabpanel_el(el: &NodeDataRef<ElementData>) -> bool {
  let tag = el.name.local.as_ref();
  tag.eq_ignore_ascii_case("details")
    || tag.ends_with("-tabs")
    || tag.contains("expandable")
    || el.attributes.borrow().get("tab-id").is_some()
    || el
      .attributes
      .borrow()
      .get("role")
      .is_some_and(|r| r.eq_ignore_ascii_case("tabpanel"))
    || has_class_matching(
      el,
      &["tabs"],
      &["-tabs", "tabs-", "tab-content", "tabpanel", "collapsible"],
    )
}

fn is_collapsible_or_tabpanel(node: &NodeRef) -> bool {
  node
    .inclusive_ancestors()
    .elements()
    .any(|el| is_collapsible_or_tabpanel_el(&el))
}

fn is_sidebar_layout_class(class_str: &str) -> bool {
  const UTILITY_PREFIXES: &[&str] = &[
    "bg-", "text-", "border-", "ring-", "fill-", "stroke-", "shadow-", "from-", "to-", "via-",
    "has-", "with-",
  ];
  class_str
    .split_whitespace()
    .map(str::to_ascii_lowercase)
    .any(|lower| {
      lower.contains("sidebar")
        && !lower.contains(':')
        && !UTILITY_PREFIXES.iter().any(|p| lower.starts_with(p))
        && !lower.contains("-with-sidebar")
        && !lower.contains("has-sidebar")
    })
}

fn is_boilerplate_section_heading(text: &str) -> bool {
  const HEADINGS: &[&str] = &[
    "related posts",
    "related articles",
    "related guides",
    "related courses",
    "related tools",
    "related questions",
    "related topics",
    "related reading",
    "recommended posts",
    "recommended articles",
    "recommended reading",
    "you might also like",
    "you may also like",
    "you might also like this video",
    "popular posts",
    "recent posts",
    "featured tool",
    "did this page help you",
    "was this page helpful",
    "leave a reply",
    "leave a comment",
    "top comments (0)",
    "explore related questions",
    "subscribe to our newsletter",
    "sign up for our newsletter",
    "share this article",
    "share this post",
    "recently added to this guide",
  ];
  let clean = normalize_whitespace_lower(text);
  HEADINGS.contains(&clean.trim_end_matches([':', '?', '!']))
}

fn is_protected_el(el: &NodeDataRef<ElementData>, page_only: bool) -> bool {
  has_ancestor_matching(el, &MAIN_CONTENT_ROOT_SELECTORS)
    || matches_self_or_descendant(el, &FORCE_INCLUDE_SELECTORS)
    || matches_self_or_descendant(
      el,
      if page_only {
        &PROTECTED_PAGE_SELECTORS
      } else {
        &PROTECTED_CONTENT_SELECTORS
      },
    )
}

fn detach_where(
  document: &NodeRef,
  selector: &str,
  mut keep: impl FnMut(&NodeDataRef<ElementData>) -> bool,
) {
  for el in select_all(document, selector) {
    if el.as_node().parent().is_some() && !keep(&el) {
      el.as_node().detach();
    }
  }
}

fn detach_compiled(
  document: &NodeRef,
  selectors: &LazyLock<Option<Selectors>>,
  mut keep: impl FnMut(&NodeDataRef<ElementData>) -> bool,
) {
  let Some(sel) = selectors.as_ref() else {
    return;
  };
  let matches: Vec<_> = document
    .descendants()
    .elements()
    .filter(|el| sel.matches(el))
    .collect();
  for el in matches {
    if el.as_node().parent().is_some() && !keep(&el) {
      el.as_node().detach();
    }
  }
}

fn has_outside_force_include(body: &NodeRef, target: &NodeRef) -> bool {
  FORCE_INCLUDE_SELECTORS.as_ref().is_some_and(|s| {
    body
      .inclusive_descendants()
      .elements()
      .any(|el| s.matches(&el) && !el.as_node().inclusive_ancestors().any(|a| a == *target))
  })
}

fn external_h1(body: &NodeRef, target: &NodeRef, min_len: usize) -> (bool, Option<NodeRef>) {
  let target_has_h1 = target
    .select("h1")
    .into_iter()
    .flatten()
    .any(|h| non_ws_len(h.as_node()) >= min_len);
  let outside = body
    .select("h1")
    .into_iter()
    .flatten()
    .map(|h| h.as_node().clone())
    .find(|h| {
      !h.inclusive_ancestors().any(|a| a == *target) && (min_len..=250).contains(&non_ws_len(h))
    });
  (target_has_h1, outside)
}

fn replace_body_contents(body_node: &NodeRef, heading: Option<NodeRef>, content: NodeRef) {
  // Appending an ancestor of body under body makes the tree cyclic and later traversals never end.
  if body_node.inclusive_ancestors().any(|a| a == content) {
    return;
  }
  if let Some(ref h) = heading {
    h.detach();
  }
  content.detach();
  while let Some(child) = body_node.first_child() {
    child.detach();
  }
  if let Some(h) = heading {
    body_node.append(h);
  }
  body_node.append(content);
}

fn scope_to_main_content(document: &NodeRef, viewer_pres: &[NodeRef]) {
  let Ok(body) = document.select_first("body") else {
    return;
  };
  let body_node = body.as_node();
  if MAIN_CONTENT_ROOT_SELECTORS.as_ref().is_some_and(|s| {
    body_node
      .inclusive_descendants()
      .elements()
      .any(|el| s.matches(&el))
  }) {
    return;
  }

  let body_len = non_ws_len(body_node);
  if body_len == 0 {
    return;
  }

  let mut scoped_to_main = false;
  let main_candidate = ["main", "[role=\"main\" i]"]
    .iter()
    .flat_map(|sel| {
      body_node
        .select(sel)
        .into_iter()
        .flatten()
        .filter(move |m| *sel != "main" || !has_ancestor_tag(m.as_node(), "main"))
        .map(|m| {
          let len = non_ws_len(m.as_node());
          (m.as_node().clone(), len)
        })
    })
    .filter(|(_, len)| *len >= 150 && (*len * 100 >= body_len * 25 || *len >= 1000))
    .max_by_key(|(_, len)| *len);

  if let Some((main_node, _)) = main_candidate {
    if main_node != *body_node && !has_outside_force_include(body_node, &main_node) {
      let (has_h1, outside_h1) = external_h1(body_node, &main_node, 2);
      replace_body_contents(body_node, if has_h1 { None } else { outside_h1 }, main_node);
      scoped_to_main = true;
    }
  }

  let root_len = non_ws_len(body_node);
  if root_len == 0 {
    return;
  }

  if let Some(pre_node) = viewer_pres
    .iter()
    .find(|p| p.inclusive_ancestors().any(|a| a == *body_node))
  {
    let pre_len = non_ws_len(pre_node);
    if pre_len >= 300
      && pre_len * 100 >= root_len * 30
      && !has_outside_force_include(body_node, pre_node)
    {
      let (_, h1_node) = external_h1(body_node, pre_node, 1);
      replace_body_contents(body_node, h1_node, pre_node.clone());
      return;
    }
  }

  let top_articles: Vec<_> = body_node
    .select("article")
    .into_iter()
    .flatten()
    .filter(|a| !has_ancestor_tag(a.as_node(), "article"))
    .collect();
  if top_articles.len() == 1 {
    let art_node = top_articles[0].as_node().clone();
    let art_len = non_ws_len(&art_node);
    let min_pct = if scoped_to_main { 25 } else { 35 };
    let dominant = art_len >= 300
      && (art_len * 100 >= root_len * min_pct || (scoped_to_main && art_len >= 1000));
    if dominant && !has_outside_force_include(body_node, &art_node) {
      let (has_h1, outside_h1) = external_h1(body_node, &art_node, 2);
      replace_body_contents(body_node, if has_h1 { None } else { outside_h1 }, art_node);
    }
  }
}

fn clean_relative_time_and_boilerplate_sections(document: &NodeRef, prune_sections: bool) {
  // Serialized Shadow DOM places <span part="root"> beside light-DOM fallback text, doubling dates.
  for rt in select_all(document, "relative-time") {
    let node = rt.as_node();
    let has_direct_text = node
      .children()
      .any(|c| c.as_text().is_some_and(|t| !t.borrow().trim().is_empty()));
    if has_direct_text {
      for r in select_all(node, "span[part=\"root\"]") {
        r.as_node().detach();
      }
    }
  }

  if !prune_sections {
    return;
  }
  let root_len = body_non_ws_len(document);
  if root_len < 150 {
    return;
  }

  for el in select_all(document, "section, div") {
    let node = el.as_node();
    if node.parent().is_none() {
      continue;
    }
    let lead_text = node
      .children()
      .filter_map(|c| c.into_element_ref())
      .find(|c| has_non_ws_text(c.as_node()))
      .map(|c| {
        if matches!(
          c.name.local.as_ref(),
          "h2" | "h3" | "h4" | "h5" | "h6" | "p" | "header"
        ) {
          c.as_node().text_contents()
        } else {
          c.as_node()
            .select_first("h2, h3, h4, h5, h6")
            .ok()
            .map(|h| h.as_node().text_contents())
            .unwrap_or_default()
        }
      })
      .unwrap_or_default();
    let trimmed = lead_text.trim();
    if trimmed.is_empty() || trimmed.len() > 80 || !is_boilerplate_section_heading(trimmed) {
      continue;
    }
    if has_ancestor_matching(&el, &MAIN_CONTENT_ROOT_SELECTORS)
      || matches_self_or_descendant(&el, &FORCE_INCLUDE_SELECTORS)
      || matches_self_or_descendant(&el, &BOILERPLATE_SECTION_PROTECTED)
    {
      continue;
    }
    let el_len = non_ws_len(node);
    if el_len > 0 && el_len * 100 < root_len * 65 {
      node.detach();
    }
  }
}

fn is_heading_only_button(node: &NodeRef, btn_len: usize) -> bool {
  btn_len > 0
    && HEADING_ANCESTORS.as_ref().is_some_and(|s| {
      node
        .ancestors()
        .elements()
        .find(|a| s.matches(a))
        .is_some_and(|h| non_ws_len(h.as_node()) == btn_len)
    })
}

const POST_GBDT_HIDDEN_GUARD_MIN_CHARS: usize = 200;
const POST_GBDT_HIDDEN_GUARD_MIN_PERCENT: usize = 50;

#[derive(Copy, Clone, Eq, PartialEq)]
enum HiddenDomGuard {
  Legacy,
  PostGbdt,
}

static HIDDEN_MODAL_OVERLAY_SELECTORS: LazyLock<Option<Selectors>> =
  LazyLock::new(|| Selectors::compile(".modal, .modal-container, .popup, #modal, .overlay").ok());

fn is_hidden_chrome_el(el: &NodeDataRef<ElementData>) -> bool {
  let tag = el.name.local.as_ref();
  if matches!(tag, "nav" | "aside" | "footer" | "header") {
    return true;
  }
  let has_chrome_attr = {
    let attrs = el.attributes.borrow();
    attrs.get("role").is_some_and(|r| {
      let r = r.trim();
      r.eq_ignore_ascii_case("dialog")
        || r.eq_ignore_ascii_case("navigation")
        || r.eq_ignore_ascii_case("banner")
        || r.eq_ignore_ascii_case("contentinfo")
    }) || attrs
      .get("aria-label")
      .is_some_and(|v| v.trim().eq_ignore_ascii_case("cookie consent"))
  };
  has_chrome_attr
    || EXCLUDE_ALWAYS_CHROME_SELECTORS
      .as_ref()
      .is_some_and(|s| s.matches(el))
    || ALWAYS_NON_MAIN_CLASS_SELECTOR_LIST
      .as_ref()
      .is_some_and(|s| s.matches(el))
    || HIDDEN_MODAL_OVERLAY_SELECTORS
      .as_ref()
      .is_some_and(|s| s.matches(el))
}

struct HiddenScanFrame {
  node: NodeRef,
  is_hidden: bool,
  in_main_root_ancestor: bool,
  child_in_main_root: bool,
  in_code_or_math_ancestor: bool,
  child_in_code_or_math: bool,
  in_collapsible_or_tab: bool,
  in_chrome: bool,
  has_protected_self_or_desc: bool,
  has_math_or_code_self_or_desc: bool,
  non_ws_chars: usize,
}

fn strip_post_gbdt_hidden_dom(document: &NodeRef) {
  let Ok(body) = document.select_first("body") else {
    return;
  };
  let mut stack: Vec<HiddenScanFrame> = Vec::new();
  let mut to_detach: Vec<NodeRef> = Vec::new();
  let mut hidden_candidates: Vec<(NodeRef, usize)> = Vec::new();
  let mut effective_body_len = 0usize;

  for edge in body.as_node().traverse() {
    match edge {
      NodeEdge::Start(node) => {
        if let Some(el_ref) = node.clone().into_element_ref() {
          let (parent_in_main_root, parent_in_code_or_math, parent_in_tab, parent_in_chrome) =
            match stack.last() {
              Some(p) => (
                p.child_in_main_root,
                p.child_in_code_or_math,
                p.in_collapsible_or_tab,
                p.in_chrome,
              ),
              None => (false, false, false, false),
            };
          let is_hidden = {
            let attrs = el_ref.attributes.borrow();
            attrs.get("hidden").is_some()
              || attrs.get("style").is_some_and(has_hidden_inline_style)
              || attrs
                .get("aria-hidden")
                .is_some_and(|v| v.trim().eq_ignore_ascii_case("true"))
          };
          let matches_main_root = MAIN_CONTENT_ROOT_SELECTORS
            .as_ref()
            .is_some_and(|s| s.matches(&el_ref));
          let matches_code_or_math_tag = el_ref.name.local.as_ref().eq_ignore_ascii_case("math")
            || CODE_ANCESTORS.as_ref().is_some_and(|s| s.matches(&el_ref));
          let has_protected_self = FORCE_INCLUDE_SELECTORS
            .as_ref()
            .is_some_and(|s| s.matches(&el_ref))
            || PROTECTED_PAGE_SELECTORS
              .as_ref()
              .is_some_and(|s| s.matches(&el_ref));
          let has_math_or_code_self = MATH_OR_CODE_SELECTORS
            .as_ref()
            .is_some_and(|s| s.matches(&el_ref));
          stack.push(HiddenScanFrame {
            node,
            is_hidden,
            in_main_root_ancestor: parent_in_main_root,
            child_in_main_root: parent_in_main_root || matches_main_root,
            in_code_or_math_ancestor: parent_in_code_or_math,
            child_in_code_or_math: parent_in_code_or_math || matches_code_or_math_tag,
            in_collapsible_or_tab: parent_in_tab || is_collapsible_or_tabpanel_el(&el_ref),
            in_chrome: parent_in_chrome || is_hidden_chrome_el(&el_ref),
            has_protected_self_or_desc: has_protected_self,
            has_math_or_code_self_or_desc: has_math_or_code_self,
            non_ws_chars: 0,
          });
        } else if let Some(text) = node.as_text() {
          let count = text.borrow().chars().filter(|c| !c.is_whitespace()).count();
          if let Some(top) = stack.last_mut() {
            top.non_ws_chars = top.non_ws_chars.saturating_add(count);
          } else {
            effective_body_len = effective_body_len.saturating_add(count);
          }
        }
      }
      NodeEdge::End(node) => {
        if node.as_element().is_none() {
          continue;
        }
        let Some(frame) = stack.pop() else {
          continue;
        };
        let protected = frame.in_main_root_ancestor
          || frame.in_code_or_math_ancestor
          || frame.in_collapsible_or_tab
          || frame.has_protected_self_or_desc
          || frame.has_math_or_code_self_or_desc;
        let mut drop_now = false;
        if frame.is_hidden && !protected {
          if frame.in_chrome {
            to_detach.push(frame.node);
            drop_now = true;
          } else {
            hidden_candidates.push((frame.node, frame.non_ws_chars));
          }
        }
        if !drop_now {
          let counts_in_body = !frame.in_chrome || frame.has_protected_self_or_desc;
          if let Some(parent) = stack.last_mut() {
            parent.has_protected_self_or_desc |= frame.has_protected_self_or_desc;
            parent.has_math_or_code_self_or_desc |= frame.has_math_or_code_self_or_desc;
            if counts_in_body {
              parent.non_ws_chars = parent.non_ws_chars.saturating_add(frame.non_ws_chars);
            }
          } else if counts_in_body {
            effective_body_len = effective_body_len.saturating_add(frame.non_ws_chars);
          }
        }
      }
    }
  }

  for node in to_detach {
    node.detach();
  }
  for (node, node_len) in hidden_candidates {
    let keep = effective_body_len >= POST_GBDT_HIDDEN_GUARD_MIN_CHARS
      && node_len >= POST_GBDT_HIDDEN_GUARD_MIN_CHARS
      && node_len.saturating_mul(100)
        >= effective_body_len.saturating_mul(POST_GBDT_HIDDEN_GUARD_MIN_PERCENT);
    if !keep {
      node.detach();
    }
  }
}

fn strip_hidden_dom_svg_and_inputs(document: &NodeRef, guard: HiddenDomGuard) {
  detach_where(document, "svg", |svg| {
    let node = svg.as_node();
    has_ancestor_tag(node, "pre")
      || has_math_or_diagram_ancestor(node)
      || is_protected_el(svg, false)
      || (!has_ancestor_tag(node, "a")
        && !has_ancestor_tag(node, "button")
        && svg
          .attributes
          .borrow()
          .get("aria-hidden")
          .is_none_or(|v| !v.eq_ignore_ascii_case("true"))
        && node.select("text").is_ok_and(|mut it| it.next().is_some()))
  });

  detach_where(document, "select, input, textarea", |el| {
    has_ancestor_tag(el.as_node(), "pre") || has_ancestor_matching(el, &MAIN_CONTENT_ROOT_SELECTORS)
  });

  if guard == HiddenDomGuard::PostGbdt {
    strip_post_gbdt_hidden_dom(document);
    return;
  }

  detach_where(document, "[hidden], [style]", |el| {
    let is_hidden = {
      let attrs = el.attributes.borrow();
      attrs.get("hidden").is_some() || attrs.get("style").is_some_and(has_hidden_inline_style)
    };
    !is_hidden
      || has_ancestor_matching(el, &CODE_ANCESTORS)
      || has_ancestor_tag(el.as_node(), "math")
      || is_collapsible_or_tabpanel(el.as_node())
      || is_protected_el(el, false)
      || matches_self_or_descendant(el, &MATH_OR_CODE_SELECTORS)
  });

  detach_where(document, "[aria-hidden=\"true\" i]", |el| {
    let node = el.as_node();
    has_ancestor_matching(el, &CODE_ANCESTORS)
      || has_ancestor_tag(node, "math")
      || is_collapsible_or_tabpanel(node)
      || is_protected_el(el, false)
      || matches_self_or_descendant(el, &MATH_OR_CODE_SELECTORS)
  });
}

fn empty_frame_children(
  document: &NodeRef,
  include_raw_iframes: bool,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
  let raw = include_raw_iframes.then_some("iframe");
  for selector in EMPTY_NON_MAIN_FRAMES.iter().copied().chain(raw) {
    let frames: Vec<_> = document
      .select(selector)
      .map_err(|_| "Failed to select frames")?
      .collect();
    for frame in frames {
      while let Some(child) = frame.as_node().first_child() {
        child.detach();
      }
    }
  }
  Ok(())
}

fn strip_chrome_and_hidden_dom(
  document: &NodeRef,
  class_rules: bool,
  hidden_guard: HiddenDomGuard,
) {
  detach_compiled(document, &EXCLUDE_ALWAYS_CHROME_SELECTORS, |el| {
    has_ancestor_tag(el.as_node(), "pre") || is_protected_el(el, false)
  });

  strip_hidden_dom_svg_and_inputs(document, hidden_guard);

  detach_where(document, "button", |btn| {
    let node = btn.as_node();
    let btn_len = non_ws_len(node);
    has_ancestor_tag(node, "pre")
      || has_ancestor_matching(btn, &MAIN_CONTENT_ROOT_SELECTORS)
      || matches_self_or_descendant(btn, &FORCE_INCLUDE_SELECTORS)
      || matches_self_or_descendant(btn, &HEADING_ANCESTORS)
      || is_heading_only_button(node, btn_len)
      || btn_len > 150
      || wraps_described_image(node)
  });

  let body_total_len = body_non_ws_len(document);
  detach_where(document, "form", |form| {
    let node = form.as_node();
    is_protected_el(form, false)
      || node.select("h1").is_ok_and(|mut it| it.next().is_some())
      || (body_total_len > 0 && non_ws_len(node) * 100 >= body_total_len * 35)
  });

  if !class_rules {
    return;
  }

  let body_len = body_non_ws_len(document);
  let over_size_guard = |node: &NodeRef| body_len >= 400 && non_ws_len(node) * 100 >= body_len * 40;

  for (selectors, page_only) in [
    (&EXTRA_NON_MAIN_SELECTORS, false),
    (&CARD_LIST_CHROME_SELECTORS, true),
  ] {
    detach_compiled(document, selectors, |el| {
      has_ancestor_tag(el.as_node(), "pre")
        || is_protected_el(el, page_only)
        || over_size_guard(el.as_node())
    });
  }

  detach_where(document, "[class*=\"sidebar\" i]", |el| {
    let is_sidebar = el
      .attributes
      .borrow()
      .get("class")
      .is_some_and(is_sidebar_layout_class);
    !is_sidebar
      || has_ancestor_matching(el, &CODE_ANCESTORS)
      || is_protected_el(el, false)
      || over_size_guard(el.as_node())
  });
}

#[derive(Copy, Clone)]
enum MainContentPass {
  None,
  Legacy {
    class_rules: bool,
    hidden_guard: HiddenDomGuard,
  },
  PostGbdt,
}

fn strip_post_gbdt_hygiene(
  document: &NodeRef,
  strip_boilerplate: bool,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
  empty_frame_children(document, true)?;
  strip_hidden_dom_svg_and_inputs(document, HiddenDomGuard::PostGbdt);

  detach_where(document, "button", |btn| {
    let node = btn.as_node();
    let btn_len = non_ws_len(node);
    let has_meta_or_accordion = {
      let attrs = btn.attributes.borrow();
      attrs.get("aria-expanded").is_some()
        || attrs.get("aria-controls").is_some()
        || attrs.get("aria-selected").is_some()
        || attrs.get("aria-pressed").is_some()
        || attrs.get("itemprop").is_some()
        || attrs.get("data-license").is_some()
        || attrs.get("data-meta").is_some()
        || attrs.get("data-tag").is_some()
        || attrs.get("data-value").is_some()
        || attrs
          .get("role")
          .is_some_and(|r| r.eq_ignore_ascii_case("tab"))
    };
    has_ancestor_tag(node, "pre")
      || has_ancestor_matching(btn, &MAIN_CONTENT_ROOT_SELECTORS)
      || matches_self_or_descendant(btn, &FORCE_INCLUDE_SELECTORS)
      || matches_self_or_descendant(btn, &HEADING_ANCESTORS)
      || is_heading_only_button(node, btn_len)
      || wraps_described_image(node)
      || (btn_len > 0 && has_ancestor_matching(btn, &PROTECTED_CONTENT_SELECTORS))
      || (btn_len > 0 && has_meta_or_accordion)
      || btn_len > 40
  });

  strip_heading_permalinks(document)?;
  if strip_boilerplate {
    strip_skip_links_and_boilerplate(document)?;
  }

  detach_where(document, "a", |anchor| {
    let node = anchor.as_node();
    has_ancestor_tag(node, "pre")
      || has_ancestor_matching(anchor, &MAIN_CONTENT_ROOT_SELECTORS)
      || matches_self_or_descendant(anchor, &FORCE_INCLUDE_SELECTORS)
      || non_ws_len(node) > 0
      || node
        .select("img, picture, video, audio, svg, canvas, math")
        .is_ok_and(|mut it| it.next().is_some())
  });

  clean_relative_time_and_boilerplate_sections(document, false);
  Ok(())
}

/// Transform and clean HTML content based on provided options.
fn needs_pre_prune_code_normalization(html: &str) -> bool {
  html.contains("read-only-cursor-text-area")
    || html.contains("enlighter-origin")
    || html.contains("EnlighterJSRAW")
    || html.contains("FileContents")
    || html.contains("brush:")
    || html.contains("code-block-line-gutter")
    || html.contains("data-line-number")
    || html.contains("line-numbers-rows")
}

fn has_visible_body_content(document: &NodeRef) -> bool {
  let Ok(body) = document.select_first("body") else {
    return false;
  };
  let body_node = body.as_node();
  if has_non_ws_text(body_node) {
    return true;
  }
  body_node.select("img").is_ok_and(|mut imgs| {
    imgs.any(|img| {
      img
        .attributes
        .borrow()
        .get("src")
        .is_some_and(|src| !src.trim().is_empty())
    })
  })
}

struct HiddenPreflightFrame {
  is_hidden: bool,
  in_chrome: bool,
  has_protected_self_or_desc: bool,
  non_ws_chars: usize,
}

fn has_recoverable_hidden_content(document: &NodeRef) -> bool {
  let Ok(body) = document.select_first("body") else {
    return false;
  };
  let mut hard_skip_depth = 0usize;
  let mut stack: Vec<HiddenPreflightFrame> = Vec::new();

  for edge in body.as_node().traverse() {
    match edge {
      NodeEdge::Start(node) => {
        if let Some(el_ref) = node.clone().into_element_ref() {
          if hard_skip_depth > 0 {
            hard_skip_depth = hard_skip_depth.saturating_add(1);
            continue;
          }
          let tag = el_ref.name.local.as_ref();
          let is_non_main_frame = {
            let attrs = el_ref.attributes.borrow();
            attrs.get("data-original-tag") == Some("iframe")
              && attrs.get("src").is_some_and(is_non_main_iframe_src)
          };
          if matches!(
            tag,
            "head"
              | "meta"
              | "noscript"
              | "style"
              | "script"
              | "template"
              | "svg"
              | "title"
              | "canvas"
              | "select"
              | "input"
              | "textarea"
          ) || is_non_main_frame
          {
            hard_skip_depth = 1;
            continue;
          }

          let parent_in_chrome = stack.last().is_some_and(|p| p.in_chrome);
          let is_hidden = {
            let attrs = el_ref.attributes.borrow();
            attrs.get("hidden").is_some()
              || attrs.get("style").is_some_and(has_hidden_inline_style)
              || attrs
                .get("aria-hidden")
                .is_some_and(|v| v.trim().eq_ignore_ascii_case("true"))
          };
          let has_protected_self = MAIN_CONTENT_ROOT_SELECTORS
            .as_ref()
            .is_some_and(|s| s.matches(&el_ref))
            || FORCE_INCLUDE_SELECTORS
              .as_ref()
              .is_some_and(|s| s.matches(&el_ref))
            || PROTECTED_PAGE_SELECTORS
              .as_ref()
              .is_some_and(|s| s.matches(&el_ref));
          stack.push(HiddenPreflightFrame {
            is_hidden,
            in_chrome: parent_in_chrome || is_hidden_chrome_el(&el_ref),
            has_protected_self_or_desc: has_protected_self,
            non_ws_chars: 0,
          });
        } else if hard_skip_depth == 0 {
          if let Some(text) = node.as_text() {
            if let Some(top) = stack.last_mut() {
              let count = text.borrow().chars().filter(|c| !c.is_whitespace()).count();
              top.non_ws_chars = top.non_ws_chars.saturating_add(count);
            }
          }
        }
      }
      NodeEdge::End(node) => {
        if node.as_element().is_none() {
          continue;
        }
        if hard_skip_depth > 0 {
          hard_skip_depth = hard_skip_depth.saturating_sub(1);
          continue;
        }
        let Some(frame) = stack.pop() else {
          continue;
        };
        if frame.is_hidden
          && ((frame.has_protected_self_or_desc && frame.non_ws_chars > 0)
            || (!frame.in_chrome && frame.non_ws_chars >= POST_GBDT_HIDDEN_GUARD_MIN_CHARS))
        {
          return true;
        }
        if let Some(parent) = stack.last_mut() {
          parent.has_protected_self_or_desc |= frame.has_protected_self_or_desc;
          if !frame.in_chrome || frame.has_protected_self_or_desc {
            parent.non_ws_chars = parent.non_ws_chars.saturating_add(frame.non_ws_chars);
          }
        }
      }
    }
  }
  false
}

fn has_recoverable_unpruned_content(document: &NodeRef, preserve_section_headers: bool) -> bool {
  let summary = scan_visible_content(document, &[], preserve_section_headers);
  summary.substantive_chars > 0
    || summary.has_link_or_img
    || has_recoverable_hidden_content(document)
}

fn finalize_gbdt_document(
  pruned_html: &str,
  unpruned_html: &str,
  opts_without_only_main: &TransformHtmlOptions,
  preserve_section_headers: bool,
) -> Result<NodeRef, Box<dyn std::error::Error + Send + Sync>> {
  let document = parse_html().one(pruned_html).document_node;
  let cleaned =
    transform_document_with(document, opts_without_only_main, MainContentPass::PostGbdt)?;
  if has_visible_body_content(&cleaned) {
    return Ok(cleaned);
  }
  let unpruned = parse_html().one(unpruned_html).document_node;
  if !has_recoverable_unpruned_content(&unpruned, preserve_section_headers) {
    return Ok(cleaned);
  }
  let legacy_opts = TransformHtmlOptions {
    only_main_content: true,
    ..opts_without_only_main.clone()
  };
  let legacy_fallback = transform_document_with(
    unpruned,
    &legacy_opts,
    MainContentPass::Legacy {
      class_rules: false,
      hidden_guard: HiddenDomGuard::PostGbdt,
    },
  )?;
  if has_visible_body_content(&legacy_fallback) {
    return Ok(legacy_fallback);
  }
  let sanitized = parse_html().one(unpruned_html).document_node;
  transform_document_with(sanitized, opts_without_only_main, MainContentPass::None)
}

fn transform_html_gbdt_document(
  opts: &TransformHtmlOptions,
) -> Result<NodeRef, Box<dyn std::error::Error + Send + Sync>> {
  let mut pre_base_url: Option<String> = None;
  let mut pre_html: Option<String> = None;
  let pruned = if !opts.exclude_tags.is_empty() || needs_pre_prune_code_normalization(&opts.html) {
    let doc = parse_html().one(opts.html.as_ref()).document_node;
    limit_nesting_depth(&doc);
    let resolved_base = extract_base_href_from_document(&doc, &Url::parse(&opts.url)?)?;
    let base_url = Url::parse(&resolved_base)?;
    while let Ok(base_el) = doc.select_first("base") {
      base_el.as_node().detach();
    }
    pre_base_url = Some(resolved_base);
    for selector in &opts.exclude_tags {
      while let Ok(matched) = doc.select_first(selector) {
        matched.as_node().detach();
      }
    }
    normalize_code_blocks(&doc, &base_url);
    let serialized = doc.to_string();
    let out = crate::main_content::prune_main_content_html(&serialized);
    pre_html = Some(serialized);
    out
  } else {
    crate::main_content::prune_main_content_html(&opts.html)
  };
  let opts_without_only_main = TransformHtmlOptions {
    html: String::new(),
    url: pre_base_url.unwrap_or_else(|| opts.url.clone()),
    include_tags: Vec::new(),
    exclude_tags: Vec::new(),
    only_main_content: false,
    preserve_section_headers: opts.preserve_section_headers,
    strip_permalinks_and_boilerplate: opts.strip_permalinks_and_boilerplate,
    use_gbdt_main_content: false,
  };
  let unpruned_html = pre_html.as_deref().unwrap_or(opts.html.as_str());
  finalize_gbdt_document(
    pruned.as_str(),
    unpruned_html,
    &opts_without_only_main,
    opts.preserve_section_headers,
  )
}

pub fn transform_html(
  opts: TransformHtmlOptions,
) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
  if opts.only_main_content && opts.use_gbdt_main_content && opts.include_tags.is_empty() {
    return Ok(transform_html_gbdt_document(&opts)?.to_string());
  }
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
  let cleaned = if check && opts.use_gbdt_main_content {
    transform_html_gbdt_document(&opts)?
  } else {
    transform_document(document, &opts)?
  };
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
  let redone = transform_document_with(
    again,
    &opts,
    MainContentPass::Legacy {
      class_rules: false,
      hidden_guard: HiddenDomGuard::Legacy,
    },
  )?;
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
  if opts.only_main_content && opts.use_gbdt_main_content && opts.include_tags.is_empty() {
    limit_nesting_depth(&document);
    let resolved_base = extract_base_href_from_document(&document, &Url::parse(&opts.url)?)?;
    let base_url = Url::parse(&resolved_base)?;
    while let Ok(base_el) = document.select_first("base") {
      base_el.as_node().detach();
    }
    for selector in &opts.exclude_tags {
      while let Ok(matched) = document.select_first(selector) {
        matched.as_node().detach();
      }
    }
    normalize_code_blocks(&document, &base_url);
    let serialized = document.to_string();
    let pruned = crate::main_content::prune_main_content_html(&serialized);
    let opts_without_only_main = TransformHtmlOptions {
      html: String::new(),
      url: resolved_base,
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: false,
      preserve_section_headers: opts.preserve_section_headers,
      strip_permalinks_and_boilerplate: opts.strip_permalinks_and_boilerplate,
      use_gbdt_main_content: false,
    };
    return finalize_gbdt_document(
      pruned.as_str(),
      &serialized,
      &opts_without_only_main,
      opts.preserve_section_headers,
    );
  }
  transform_document_with(
    document,
    opts,
    MainContentPass::Legacy {
      class_rules: true,
      hidden_guard: HiddenDomGuard::Legacy,
    },
  )
}

fn transform_document_with(
  mut document: NodeRef,
  opts: &TransformHtmlOptions,
  main_content_pass: MainContentPass,
) -> Result<NodeRef, Box<dyn std::error::Error + Send + Sync>> {
  limit_nesting_depth(&document);

  let url = Url::parse(&extract_base_href_from_document(
    &document,
    &Url::parse(&opts.url)?,
  )?)?;

  while let Ok(x) = document.select_first("template") {
    x.as_node().detach();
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

  let viewer_pres = normalize_code_blocks(&document, &url);

  match main_content_pass {
    MainContentPass::PostGbdt => {
      strip_post_gbdt_hygiene(&document, opts.strip_permalinks_and_boilerplate)?;
    }
    MainContentPass::Legacy {
      class_rules,
      hidden_guard,
    } if opts.only_main_content => {
      if hidden_guard == HiddenDomGuard::PostGbdt {
        empty_frame_children(&document, true)?;
      }
      strip_chrome_and_hidden_dom(&document, class_rules, hidden_guard);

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

      if hidden_guard == HiddenDomGuard::Legacy {
        empty_frame_children(&document, false)?;
      }

      if opts.strip_permalinks_and_boilerplate {
        strip_heading_permalinks_and_boilerplate(&document)?;
      }

      if class_rules && opts.include_tags.is_empty() {
        scope_to_main_content(&document, &viewer_pres);
      }

      clean_relative_time_and_boilerplate_sections(&document, class_rules);
    }
    MainContentPass::None | MainContentPass::Legacy { .. } => {}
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

/// Extract the body text of a browser-wrapped JSON document (Chrome's `<pre>` viewer).
/// Input that is not markup, such as a raw JSON body, is returned verbatim.
pub fn get_inner_json(html: &str) -> Result<String, &'static str> {
  if !html
    .trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
    .starts_with('<')
  {
    return Ok(html.to_string());
  }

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

fn parse_fence_line(line: &str) -> Option<(u8, usize, &str)> {
  let trimmed = line.trim_start_matches([' ', '\t']);
  let ch = *trimmed.as_bytes().first()?;
  if ch != b'`' && ch != b'~' {
    return None;
  }
  let count = trimmed.bytes().take_while(|&b| b == ch).count();
  (count >= 3).then(|| (ch, count, &trimmed[count..]))
}

fn byte_run_len(bytes: &[u8], start: usize, target: u8) -> usize {
  bytes[start..].iter().take_while(|&&b| b == target).count()
}

fn find_code_span_end(
  bytes: &[u8],
  start: usize,
  failed_ticks: &mut HashSet<usize>,
) -> Option<usize> {
  let ticks = byte_run_len(bytes, start, b'`');
  if failed_ticks.contains(&ticks) {
    return None;
  }
  let mut j = start + ticks;
  while j < bytes.len() {
    if bytes[j] == b'`' {
      let run = byte_run_len(bytes, j, b'`');
      if run == ticks {
        return Some(j + run);
      }
      j += run;
    } else {
      j += 1;
    }
  }
  failed_ticks.insert(ticks);
  None
}

fn match_link_delimiters(input: &str) -> HashMap<usize, usize> {
  let bytes = input.as_bytes();
  let mut pairs = HashMap::new();
  let mut bracket_stack = Vec::new();
  let mut paren_stack = Vec::new();
  let mut failed_ticks = HashSet::new();
  let mut i = 0;

  while i < bytes.len() {
    match bytes[i] {
      b'\\' if i + 1 < bytes.len() => {
        i += 2;
        continue;
      }
      b'`' => {
        if let Some(end) = find_code_span_end(bytes, i, &mut failed_ticks) {
          pairs.insert(i, end);
          i = end;
        } else {
          i += byte_run_len(bytes, i, b'`');
        }
        continue;
      }
      b'[' => bracket_stack.push(i),
      b']' => {
        if let Some(open) = bracket_stack.pop() {
          pairs.insert(open, i);
        }
      }
      b'(' => paren_stack.push(i),
      b')' => {
        if let Some(open) = paren_stack.pop() {
          pairs.insert(open, i + 1);
        }
      }
      b'\n' => paren_stack.clear(),
      _ => {}
    }
    i += 1;
  }

  pairs
}

fn is_noise_fragment_link(label: &str, dest: &str) -> bool {
  if !dest.contains('#') {
    return false;
  }
  let trimmed = label.trim();
  trimmed.is_empty()
    || matches!(
      trimmed,
      "#" | "¶" | "§" | "🔗" | "Permalink" | "Direct link to heading"
    )
    || trimmed.eq_ignore_ascii_case("skip to content")
    || trimmed.eq_ignore_ascii_case("skip to main content")
    || trimmed.eq_ignore_ascii_case("skip navigation")
    || trimmed.eq_ignore_ascii_case("skip to main")
}

fn escape_link_label(label: &str, out: &mut String) {
  if !label.contains('\n') {
    out.push_str(label);
    return;
  }
  let mut trailing_backslashes = 0usize;
  let mut chars = label.chars().peekable();
  while let Some(ch) = chars.next() {
    if ch == '\r' && chars.peek() == Some(&'\n') {
      chars.next();
      if trailing_backslashes.is_multiple_of(2) {
        out.push('\\');
      }
      out.push_str("\r\n");
      trailing_backslashes = 0;
      continue;
    }
    if ch == '\n' && trailing_backslashes.is_multiple_of(2) {
      out.push('\\');
    }
    out.push(ch);
    trailing_backslashes = if ch == '\\' {
      trailing_backslashes + 1
    } else {
      0
    };
  }
}

fn process_prose_segment(input: &str, out: &mut String) {
  if !input.contains(')') {
    out.push_str(input);
    return;
  }

  let pairs = match_link_delimiters(input);
  let bytes = input.as_bytes();
  let mut plain_start = 0usize;
  let mut i = 0usize;

  let flush_plain = |out: &mut String, start: usize, end: usize| {
    if start < end {
      let chunk = &input[start..end];
      if chunk.contains("](#") {
        out.push_str(&remove_skip_to_content_links(chunk));
      } else {
        out.push_str(chunk);
      }
    }
  };

  while i < bytes.len() {
    if bytes[i] == b'`' {
      if let Some(&end) = pairs.get(&i) {
        flush_plain(out, plain_start, i);
        out.push_str(&input[i..end]);
        i = end;
        plain_start = i;
        continue;
      }
    }

    let is_img = bytes[i] == b'!' && bytes.get(i + 1) == Some(&b'[');
    if is_img || bytes[i] == b'[' {
      let open_b = i + usize::from(is_img);
      if let Some(&close_b) = pairs.get(&open_b) {
        if bytes.get(close_b + 1) == Some(&b'(') {
          if let Some(&end_p) = pairs.get(&(close_b + 1)) {
            flush_plain(out, plain_start, i);
            if is_img {
              out.push_str(&input[i..end_p]);
            } else {
              let label = &input[open_b + 1..close_b];
              let dest = &input[close_b + 2..end_p - 1];
              if !is_noise_fragment_link(label, dest) {
                out.push('[');
                escape_link_label(label, out);
                out.push_str(&input[close_b..end_p]);
              }
            }
            i = end_p;
            plain_start = i;
            continue;
          }
        }
      }
    }

    i += 1;
  }

  flush_plain(out, plain_start, bytes.len());
}

/// The synchronous body of `post_process_markdown`.
pub fn post_process_markdown_text(markdown: &str) -> String {
  let mut out = String::with_capacity(markdown.len());
  let mut prose_start = 0usize;
  let mut pos = 0usize;
  let mut active_fence: Option<(u8, usize)> = None;

  for segment in markdown.split_inclusive('\n') {
    let line_no_nl = segment.trim_end_matches(['\r', '\n']);
    let next_pos = pos + segment.len();

    if let Some((f_char, f_len)) = active_fence {
      out.push_str(segment);
      if let Some((c, n, rest)) = parse_fence_line(line_no_nl) {
        if c == f_char && n >= f_len && rest.trim().is_empty() {
          active_fence = None;
          prose_start = next_pos;
        }
      }
    } else if let Some((c, n, rest)) = parse_fence_line(line_no_nl) {
      if !(c == b'`' && rest.contains('`')) {
        if prose_start < pos {
          process_prose_segment(&markdown[prose_start..pos], &mut out);
        }
        active_fence = Some((c, n));
        out.push_str(segment);
      }
    }

    pos = next_pos;
  }

  if active_fence.is_none() && prose_start < markdown.len() {
    process_prose_segment(&markdown[prose_start..], &mut out);
  }

  out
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

  #[test]
  fn get_inner_json_returns_raw_json_verbatim() {
    let raw = "{\"a\": \"<b>bold<\\/b>\", \"b\": \"x &amp; y\"}";
    assert_eq!(get_inner_json(raw).unwrap(), raw);
    let with_bom = format!("\u{feff}\n{raw}");
    assert_eq!(get_inner_json(&with_bom).unwrap(), with_bom);
  }

  #[test]
  fn get_inner_json_unwraps_chrome_pre_viewer() {
    let wrapped = r#"<html><head><meta name="color-scheme" content="light dark"></head><body><pre style="word-wrap: break-word; white-space: pre-wrap;">{"a": "&lt;b&gt;bold&lt;/b&gt;"}</pre></body></html>"#;
    assert_eq!(get_inner_json(wrapped).unwrap(), r#"{"a": "<b>bold</b>"}"#);
  }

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

  fn transform_with_url(
    html: &str,
    url: &str,
    only_main_content: bool,
    preserve_section_headers: bool,
    strip_permalinks_and_boilerplate: bool,
  ) -> String {
    transform_html(TransformHtmlOptions {
      html: html.to_string(),
      url: url.to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content,
      preserve_section_headers,
      strip_permalinks_and_boilerplate,
      use_gbdt_main_content: false,
    })
    .expect("transform_html should succeed")
  }

  fn transform_with_options(
    html: &str,
    only_main_content: bool,
    preserve_section_headers: bool,
    strip_permalinks_and_boilerplate: bool,
  ) -> String {
    transform_with_url(
      html,
      "https://example.com",
      only_main_content,
      preserve_section_headers,
      strip_permalinks_and_boilerplate,
    )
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
        use_gbdt_main_content: false,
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
        use_gbdt_main_content: false,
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
        use_gbdt_main_content: false,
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
      use_gbdt_main_content: false,
    })
    .expect("transform_html should succeed");
    assert!(included.contains("Visible body content."));
    assert!(!included.contains("<template"));
    assert!(!included.contains("settings"));
    assert!(!included.contains("Inert template markup"));
  }

  #[test]
  fn post_process_preserves_code_brackets_and_drops_only_fragment_noise_links() {
    let md = concat!(
      "[Skip to content](https://example.com/page#main)\n\n",
      "## API [#](https://example.com/page#api)\n\n",
      "Intro [multi\nline](https://example.com), `[a\nb]`, operator[](size_t i), ",
      "[Permalink](https://example.com/p), [`foo`](https://example.com/foo), and ![icon](https://example.com/i.png).\n\n",
      "```json\n{\n  \"items\": [\n    \"one\",\n    \"two\"\n  ]\n}\n```\n\n",
      "1. Nested:\n\n    ```json\n    {\n      \"nested\": [\n        \"a\",\n        \"b\"\n      ]\n    }\n    ```\n",
    );
    let out = post_process_markdown_text(md);
    assert!(!out.contains("Skip to content"));
    assert!(!out.contains("[#]"));
    assert!(out.contains("[multi\\\nline](https://example.com)"));
    assert!(out.contains("operator[](size_t i)"));
    assert!(out.contains("[Permalink](https://example.com/p)"));
    assert!(out.contains("[`foo`](https://example.com/foo)"));
    assert!(out.contains("![icon](https://example.com/i.png)"));
    assert!(out.contains("```json\n{\n  \"items\": [\n    \"one\",\n    \"two\"\n  ]\n}\n```"));
    assert!(out.contains("    ```json\n    {\n      \"nested\": [\n        \"a\",\n        \"b\"\n      ]\n    }\n    ```"));
    assert!(!out.contains("\"one\",\\"));
    assert!(!out.contains("\"a\",\\"));
  }

  #[test]
  fn normalizes_code_tables_prism_enlighter_and_blob_viewer() {
    let cases = [
      (
        r#"<html><body><table class="FileContents">
          <tr><td class="FileContents-lineNum" data-line-number="1"></td><td class="FileContents-lineContents"><span>void</span> <span>Foo()</span> {</td></tr>
          <tr><td class="FileContents-lineNum" data-line-number="2"></td><td class="FileContents-lineContents">  return;</td></tr>
          <tr><td class="FileContents-lineNum" data-line-number="3"></td><td class="FileContents-lineContents">}</td></tr>
        </table></body></html>"#,
        "https://example.googlesource.com/src/foo.cc",
        "<pre><code class=\"language-cpp\">void Foo() {\n  return;\n}</code></pre>",
        "<table",
      ),
      (
        r#"<html><body><table class="brush: js; toolbar: false;"><tr>
          <td class="gutter"><div class="line">01</div><div class="line">02</div></td>
          <td class="code"><div class="line">let x = 1;</div><div class="line">&nbsp;&nbsp;return x;</div></td>
        </tr></table></body></html>"#,
        "https://example.com/post",
        "<pre><code class=\"language-js\">let x = 1;\n  return x;</code></pre>",
        "<table",
      ),
      (
        r#"<html><body><table>
          <tr><td class="code-block-line-gutter">1</td><td class="code">const a = 1;</td></tr>
          <tr><td class="code-block-line-gutter">2</td><td class="code">const b = 2;</td></tr>
        </table></body></html>"#,
        "https://example.com/app.ts",
        "<pre><code class=\"language-typescript\">const a = 1;\nconst b = 2;</code></pre>",
        "<table",
      ),
      (
        r#"<html><body><pre class="has-line-numbers language-ts"><button>Copy</button><code class="line-numbers">const a = 1;</code><span class="line-numbers-rows"><span></span></span></pre></body></html>"#,
        "https://example.com/guide",
        "class=\"language-ts\"",
        "line-numbers",
      ),
      (
        r#"<html><body><pre class="EnlighterJSRAW" style="display: none" data-enlighter-language="python">def greet():
    return "hi"</pre><div class="enlighter-default"><span>def greet():</span></div></body></html>"#,
        "https://example.com/py",
        "language-python",
        "display: none",
      ),
      (
        r#"<html><body><textarea id="read-only-cursor-text-area">FROM alpine:3.20</textarea></body></html>"#,
        "https://github.com/org/repo/blob/main/Dockerfile",
        "<pre><code class=\"language-dockerfile\">FROM alpine:3.20</code></pre>",
        "<textarea",
      ),
    ];
    for (html, url, expected, absent) in cases {
      let out = transform_with_url(html, url, true, false, false);
      assert!(out.contains(expected), "expected {expected:?} in {out:?}");
      assert!(!out.contains(absent), "unexpected {absent:?} in {out:?}");
    }

    let data_table = "<html><body><table><tr><td>Key</td><td>Value</td></tr><tr><td>A</td><td>1</td></tr></table></body></html>";
    assert!(transform(data_table, true).contains("<table"));

    let partial = r#"<html><body><table>
      <tr><td data-line-number="1"></td><td class="code">a();</td></tr>
      <tr><td data-line-number="2"></td><td class="code">b();</td></tr>
      <tr><td colspan="2">kept summary row</td></tr>
    </table></body></html>"#;
    let out_partial = transform(partial, true);
    assert!(out_partial.contains("<table") && out_partial.contains("kept summary row"));
  }

  #[test]
  fn strips_chrome_hidden_dom_controls_and_boilerplate_while_keeping_tabs_diagrams_and_math() {
    let html = r##"<html><body>
      <div id="onetrust-consent-sdk" role="dialog">Cookie Preferences</div>
      <div role="SEARCH"><input type="text" value="q" /><button>Go</button></div>
      <h2><button>FAQ Accordion Heading</button></h2>
      <h2>Section <button>Copy</button></h2>
      <div hidden>Hidden banner</div>
      <div style="display: none">Inline hidden banner</div>
      <div aria-hidden="true">Aria hidden banner</div>
      <form><p>Subscribe</p><input type="email" /></form>
      <div class="newsletter"><p>Weekly digest</p></div>
      <div class="docs-sidebar"><p>Sidebar links</p></div>
      <div class="bg-token-sidebar-surface-primary"><p>Tailwind sidebar token kept</p></div>
      <div class="related-posts"><article><h3>Recommended Card</h3></article></div>
      <section><h2>Related Posts</h2><a href="/other">Other</a></section>
      <p>Primary guide text with enough words to exceed the minimum length threshold for boilerplate section pruning cleanly on pages without a main landmark.</p>
      <details><div style="display: none"><p>Hidden flag details.</p></div></details>
      <div role="tabpanel" hidden><p>Inactive tab panel.</p></div>
      <div role="tabpanel" aria-hidden="true"><p>Aria-hidden tab panel.</p></div>
      <div class="tabs" hidden><p>Class tab container.</p></div>
      <div style="display: none"><code>hidden_code_snippet()</code></div>
      <svg><text>Request Flow</text></svg>
      <mjx-container><svg><path d="M0 0"></path></svg></mjx-container>
      <a href="#top"><svg><title>icon-noise</title></svg>Top</a>
      <pre class="EnlighterJSRAW" style="display: none" data-enlighter-language="python">def kept(): pass</pre>
      <div class="enlighter-default"><span>dup</span></div>
      <p>Updated <relative-time datetime="2026-01-01"><span part="root">on Jan 1, 2026</span>on Jan 1, 2026</relative-time>.</p>
    </body></html>"##;
    let out = transform(html, true);
    for keep in [
      "Primary guide text",
      "FAQ Accordion Heading",
      "Tailwind sidebar token kept",
      "Hidden flag details.",
      "Inactive tab panel.",
      "Aria-hidden tab panel.",
      "Class tab container.",
      "hidden_code_snippet()",
      "Request Flow",
      "<mjx-container><svg>",
      "def kept(): pass",
    ] {
      assert!(out.contains(keep), "expected {keep:?} in {out:?}");
    }
    for drop in [
      "Cookie Preferences",
      "Hidden banner",
      "Inline hidden banner",
      "Aria hidden banner",
      "Subscribe",
      "Weekly digest",
      "Sidebar links",
      "Recommended Card",
      "Related Posts",
      "icon-noise",
      "<input",
      "Go</button>",
      "Copy</button>",
    ] {
      assert!(!out.contains(drop), "unexpected {drop:?} in {out:?}");
    }
    assert_eq!(out.matches("on Jan 1, 2026").count(), 1);

    let gallery = r#"<html><body><main><div><button><img alt="Front photo" src="https://cdn.example.com/front.jpg"></button><button><img alt="" src="https://cdn.example.com/icon.svg">Close</button></div><p>Item details for this product.</p></main></body></html>"#;
    let gallery_out = transform(gallery, true);
    assert!(
      gallery_out.contains("front.jpg"),
      "expected gallery image in {gallery_out:?}"
    );
    assert!(
      !gallery_out.contains("icon.svg"),
      "unexpected icon button in {gallery_out:?}"
    );

    let form_page = "<html><body><h2>Contact</h2><form><p>Fill out your name, email, and company details to contact support.</p></form></body></html>";
    assert!(transform(form_page, true).contains("Fill out your name"));
  }

  #[test]
  fn scopes_to_main_dominant_article_or_code_viewer_and_respects_guards() {
    let long_prose = "Detailed technical documentation paragraph covering request handling and structured extraction. ".repeat(5);
    let article_page = format!(
      "<html><body><h1></h1><h1>Guide Title</h1><div class=\"promo\">Promo chrome</div><article><p>{long_prose}</p></article></body></html>"
    );
    let out_art = transform(&article_page, true);
    assert!(out_art.contains("<h1>Guide Title</h1>"));
    assert!(out_art.contains("Detailed technical documentation"));
    assert!(!out_art.contains("Promo chrome"));

    let code = "fn item() { println!(\"hello\"); }\n".repeat(15);
    let viewer_page = format!(
      "<html><body><h1>main.rs</h1><div class=\"repo-chrome\">Blame History</div><textarea id=\"read-only-cursor-text-area\">{code}</textarea></body></html>"
    );
    let out_viewer = transform_with_url(
      &viewer_page,
      "https://github.com/org/repo/blob/main/src/main.rs",
      true,
      false,
      false,
    );
    assert!(out_viewer.contains("<h1>main.rs</h1>"));
    assert!(out_viewer.contains("language-rust"));
    assert!(!out_viewer.contains("Blame History"));

    let role_main_wins = format!(
      "<html><body><div class=\"brand\"><h1>Site</h1></div><main><p>Small shell widget text that still crosses one hundred and fifty non whitespace characters for testing selection against role main containers.</p></main><div role=\"main\"><h1>Main Guide</h1><p>{long_prose}</p></div></body></html>"
    );
    let out_role_main = transform(&role_main_wins, true);
    assert!(out_role_main.contains("<h1>Main Guide</h1>"));
    assert!(!out_role_main.contains("Site"));

    let forced_outside = format!(
      "<html><body id=\"main\"><main><p>{long_prose}</p></main><div><p>Force included sibling</p></div></body></html>"
    );
    assert!(transform(&forced_outside, true).contains("Force included sibling"));

    let role_main_on_html = format!(
      "<html role=\"main\"><head><title>T</title></head><body><div><p>{long_prose}</p></div></body></html>"
    );
    assert!(transform(&role_main_on_html, true).contains("Detailed technical documentation"));

    let cookie_heavy = format!(
      "<html><body><div id=\"onetrust-consent-sdk\"><p>{}</p></div><main><p>{long_prose}</p></main></body></html>",
      "Cookie consent preference details for third party vendors. ".repeat(60),
    );
    let res = checked(&cookie_heavy, false);
    assert!(!res.main_content_misfired);
    assert!(!res.html.contains("Cookie consent preference"));
  }

  #[test]
  fn extract_metadata_extracts_canonical_author_alternates_headings_and_json_ld() {
    let html = r#"
      <html lang="en">
        <head>
          <title>Article Title</title>
          <link rel="canonical" href="/articles/rust-guide">
          <link rel="alternate" href="/fr/articles/rust-guide" hreflang="fr" title="French">
          <link rel="alternate" href="/rss.xml" type="application/rss+xml" title="RSS Feed">
          <link rel="alternate" href="">
          <meta property="article:author" content="Ada Lovelace">
          <script type="application/ld+json">
            {"@context":"https://schema.org","@type":"Article","headline":"Rust Guide"}
          </script>
          <script type="application/ld+json; charset=utf-8">
            [{"@type":"BreadcrumbList","itemListElement":[]}, "ignored-primitive", {"@type":"Organization","name":"Firecrawl"}]
          </script>
          <script type="application/ld+json">
            { malformed json that should be ignored
          </script>
        </head>
        <body>
          <header><h1>  Main   Title  </h1></header>
          <main>
            <h2>Section <span>One</span><script>ignore()</script></h2>
            <h3>   </h3>
            <h4>Sub <em>heading</em></h4>
          </main>
          <footer><h6>Footer Note</h6></footer>
        </body>
      </html>
    "#;

    let meta = extract_metadata(html).expect("extract_metadata succeeds");
    assert_eq!(
      meta.get("canonicalUrl"),
      Some(&Value::String("/articles/rust-guide".to_string()))
    );
    assert_eq!(
      meta.get("author"),
      Some(&Value::String("Ada Lovelace".to_string()))
    );

    let alternates = meta
      .get("alternates")
      .and_then(Value::as_array)
      .expect("alternates array");
    assert_eq!(alternates.len(), 2);
    assert_eq!(
      alternates[0],
      serde_json::json!({
        "href": "/fr/articles/rust-guide",
        "hreflang": "fr",
        "title": "French"
      })
    );
    assert_eq!(
      alternates[1],
      serde_json::json!({
        "href": "/rss.xml",
        "type": "application/rss+xml",
        "title": "RSS Feed"
      })
    );

    let headings = meta
      .get("headings")
      .and_then(Value::as_array)
      .expect("headings array");
    assert_eq!(
      headings,
      &vec![
        serde_json::json!({ "level": 1, "text": "Main Title" }),
        serde_json::json!({ "level": 2, "text": "Section One" }),
        serde_json::json!({ "level": 4, "text": "Sub heading" }),
        serde_json::json!({ "level": 6, "text": "Footer Note" }),
      ]
    );

    let json_ld = meta
      .get("jsonLd")
      .and_then(Value::as_array)
      .expect("jsonLd array");
    assert_eq!(json_ld.len(), 3);
    assert_eq!(json_ld[0]["@type"], "Article");
    assert_eq!(json_ld[1]["@type"], "BreadcrumbList");
    assert_eq!(json_ld[2]["@type"], "Organization");
  }

  #[test]
  fn extract_metadata_caps_headings_and_json_ld_and_omits_empty() {
    let empty =
      extract_metadata("<html><head><title>Plain</title></head><body><p>Hello</p></body></html>")
        .expect("extract_metadata succeeds");
    assert!(!empty.contains_key("canonicalUrl"));
    assert!(!empty.contains_key("author"));
    assert!(!empty.contains_key("alternates"));
    assert!(!empty.contains_key("headings"));
    assert!(!empty.contains_key("jsonLd"));

    let long_heading = "é".repeat(1500);
    let mut many_headings = format!("<h1>{long_heading}</h1>");
    for i in 0..520 {
      many_headings.push_str(&format!("<h2>Heading {i}</h2>"));
    }
    let capped = extract_metadata(&format!("<html><body>{many_headings}</body></html>"))
      .expect("extract_metadata succeeds");
    let headings = capped
      .get("headings")
      .and_then(Value::as_array)
      .expect("headings array");
    assert_eq!(headings.len(), 500);
    assert_eq!(
      headings[0]["text"].as_str().expect("text").chars().count(),
      1000
    );

    let huge_payload = "x".repeat(300 * 1024);
    let huge_ld = format!(
      r#"<html><head><script type="application/ld+json">{{"big":"{huge_payload}"}}</script><script type="application/ld+json">{{"@type":"WebPage"}}</script></head></html>"#
    );
    let ld_meta = extract_metadata(&huge_ld).expect("extract_metadata succeeds");
    let json_ld = ld_meta
      .get("jsonLd")
      .and_then(Value::as_array)
      .expect("jsonLd array");
    assert_eq!(json_ld.len(), 1);
    assert_eq!(json_ld[0]["@type"], "WebPage");
  }

  #[test]
  fn gbdt_main_content_resolves_base_href_applies_excludes_and_respects_include_tags() {
    let html = r#"<html>
      <head>
        <base href="https://cdn.example.com/docs/">
        <script>window.__DATA__ = 1;</script>
      </head>
      <body>
        <header class="site-header"><nav><a href="/">Home</a> <a href="/pricing">Pricing</a> <a href="/login">Login</a></nav></header>
        <aside class="cookie-banner"><p>We use cookies to improve your browsing experience. Accept all cookies.</p></aside>
        <main>
          <article>
            <h1>Storage Engine Design</h1>
            <p>Our arena allocator lays out every parsed node in a flat buffer so sequential scans stay resident in CPU cache across millions of HTML documents.</p>
            <p>Detailed buffer invariants and alignment rules are documented in the <a href="guide/layout.html">layout guide</a> for contributors working on the parser.</p>
            <figure><img data-src="img/diagram.png" alt="diagram"></figure>
            <div class="callout-remove"><p>Custom excluded callout paragraph that caller asked to strip explicitly.</p></div>
          </article>
        </main>
        <footer class="site-footer"><p>&copy; 2026 Example Corp.</p><a href="/privacy">Privacy</a></footer>
      </body>
    </html>"#;

    let gbdt_out = transform_html(TransformHtmlOptions {
      html: html.to_string(),
      url: "https://example.com/article".to_string(),
      include_tags: Vec::new(),
      exclude_tags: vec![".callout-remove".to_string()],
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("transform_html with use_gbdt_main_content should succeed");

    assert!(gbdt_out.contains("Storage Engine Design"));
    assert!(gbdt_out.contains(r#"href="https://cdn.example.com/docs/guide/layout.html""#));
    assert!(gbdt_out.contains(r#"src="https://cdn.example.com/docs/img/diagram.png""#));
    assert!(!gbdt_out.contains("Custom excluded callout"));
    assert!(!gbdt_out.contains("We use cookies"));
    assert!(!gbdt_out.contains("Example Corp."));
    assert!(!gbdt_out.contains("__DATA__"));

    let checked = transform_html_checked(
      TransformHtmlOptions {
        html: html.to_string(),
        url: "https://example.com/article".to_string(),
        include_tags: Vec::new(),
        exclude_tags: vec![".callout-remove".to_string()],
        only_main_content: true,
        preserve_section_headers: false,
        strip_permalinks_and_boilerplate: false,
        use_gbdt_main_content: true,
      },
      true,
    )
    .expect("transform_html_checked with use_gbdt_main_content should succeed");
    assert!(!checked.main_content_misfired);
    assert_eq!(checked.retention_percent, 100);
    assert_eq!(checked.baseline_html_len, checked.html.len());
    assert_eq!(checked.html, gbdt_out);

    let included_gbdt = transform_html(TransformHtmlOptions {
      html: html.to_string(),
      url: "https://example.com/article".to_string(),
      include_tags: vec![".callout-remove".to_string()],
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("explicit include_tags should skip GBDT pruning");
    let included_legacy = transform_html(TransformHtmlOptions {
      html: html.to_string(),
      url: "https://example.com/article".to_string(),
      include_tags: vec![".callout-remove".to_string()],
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: false,
    })
    .expect("explicit include_tags legacy should succeed");
    assert!(included_gbdt.contains("Custom excluded callout"));
    assert!(!included_gbdt.contains("Storage Engine Design"));
    assert_eq!(included_gbdt, included_legacy);

    let doc_opts = TransformHtmlOptions {
      html: String::new(),
      url: "https://example.com/article".to_string(),
      include_tags: Vec::new(),
      exclude_tags: vec![".callout-remove".to_string()],
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    };
    let doc_out = transform_document(parse_html().one(html).document_node, &doc_opts)
      .expect("transform_document with use_gbdt_main_content should succeed")
      .to_string();
    assert!(doc_out.contains("Storage Engine Design"));
    assert!(doc_out.contains(r#"href="https://cdn.example.com/docs/guide/layout.html""#));
    assert!(!doc_out.contains("We use cookies"));
    assert!(!doc_out.contains("Custom excluded callout"));

    let default_off = transform_html(TransformHtmlOptions {
      html: html.to_string(),
      url: "https://example.com/article".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: false,
    })
    .expect("default OFF transform_html should succeed");
    assert_eq!(
      default_off,
      transform_with_url(html, "https://example.com/article", true, false, false)
    );

    let code = "fn item() { println!(\"hello\"); }\n".repeat(15);
    let viewer_html = format!(
      r#"<html><body><nav><a href="/">Repo</a> <a href="/issues">Issues</a></nav><div><span>Raw</span><span>Blame</span><textarea id="read-only-cursor-text-area">{code}</textarea></div></body></html>"#
    );
    let viewer_out = transform_html(TransformHtmlOptions {
      html: viewer_html,
      url: "https://github.com/org/repo/blob/main/src/main.rs".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("GBDT transform should preserve normalized blob viewer code");
    assert!(viewer_out.contains("language-rust"));
    assert!(viewer_out.contains("println!"));

    let rel_base_html = r#"<html><head><base href="docs/"></head><body>
      <div class="drop-me"><p>Drop</p></div>
      <main><article><h1>Relative Base Guide</h1><p>Resolving a relative base href once keeps every link pointed at the intended section without duplicating path segments, as documented in the <a href="guide.html">architecture guide</a>.</p></article></main>
    </body></html>"#;
    let rel_base_out = transform_html(TransformHtmlOptions {
      html: rel_base_html.to_string(),
      url: "https://example.com/site/page.html".to_string(),
      include_tags: Vec::new(),
      exclude_tags: vec![".drop-me".to_string()],
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("relative base href with exclude_tags should resolve once");
    assert!(rel_base_out.contains(r#"href="https://example.com/site/docs/guide.html""#));
    assert!(!rel_base_out.contains("/docs/docs/"));
  }

  #[test]
  fn gbdt_post_hygiene_strips_empty_svg_anchors_hidden_dom_and_permalinks_while_keeping_license_buttons()
   {
    let html = r##"<html><body>
      <main>
        <article>
          <h1>Model Card <a href="#model-card">#</a></h1>
          <h2>Specifications <a href="#specs">¶</a><a href="#sec">§</a></h2>
          <button>License: apache-2.0</button>
          <p>This open weights model supports long context summarization and structured extraction across technical documentation.</p>
          <p>Updated <relative-time datetime="2026-01-01"><span part="root">on Jan 1, 2026</span>on Jan 1, 2026</relative-time>.</p>
          <a href="/icon-only"><svg viewBox="0 0 16 16"><path d="M0 0h16v16H0z"/></svg></a>
          <a href="/keep-img"><img src="https://example.com/chart.png" alt="Chart"></a>
          <div hidden><p>Hidden attribute notice with enough prose to pass block scoring if the hidden attribute guard were missing.</p></div>
          <div style="display: none"><p>Display none notice with enough prose to pass block scoring if inline hidden style stripping were missing.</p></div>
          <div style="visibility: hidden"><p>Visibility hidden notice with enough prose to pass block scoring if visibility stripping were missing.</p></div>
          <div aria-hidden="true"><p>Aria hidden notice with enough prose to pass block scoring if aria hidden stripping were missing from hygiene.</p></div>
          <div style="display: none"><article><p>Hidden nested article preview that must be removed even when wrapping an article landmark.</p></article></div>
          <div role="tabpanel" aria-hidden="true"><p>Tab panel content stays visible when a tabbed documentation section carries enough substantive documentation text for readers.</p></div>
          <pre><code><span aria-hidden="true">const</span> x = 1;</code></pre>
          <select><option>Choose version</option></select>
          <input type="text" value="search">
          <textarea>Draft comment</textarea>
          <iframe src="https://example.com/embed">Fallback iframe text</iframe>
        </article>
      </main>
    </body></html>"##;

    let out = transform_html(TransformHtmlOptions {
      html: html.to_string(),
      url: "https://example.com/models/demo".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("transform_html with use_gbdt_main_content should succeed");

    assert!(out.contains("Model Card"));
    assert!(out.contains("License: apache-2.0"));
    assert!(out.contains("Tab panel content stays visible"));
    assert!(out.contains("const</span> x = 1;"));
    assert!(out.contains(r#"href="https://example.com/keep-img""#));
    assert!(out.contains(r#"src="https://example.com/chart.png""#));
    assert_eq!(out.matches("on Jan 1, 2026").count(), 1);

    assert!(!out.contains("/icon-only"));
    assert!(!out.contains("<svg"));
    assert!(!out.contains("Hidden attribute notice"));
    assert!(!out.contains("Display none notice"));
    assert!(!out.contains("Visibility hidden notice"));
    assert!(!out.contains("Aria hidden notice"));
    assert!(!out.contains("Hidden nested article preview"));
    assert!(!out.contains("Choose version"));
    assert!(!out.contains("Draft comment"));
    assert!(!out.contains("Fallback iframe text"));
    assert!(!out.contains("#model-card"));
    assert!(!out.contains("#specs"));
    assert!(!out.contains("#sec"));

    let non_main_buttons = r##"<html><body>
      <a href="#content" class="skip-link">Skip to content</a>
      <div class="content">
        <h1>Release Notes</h1>
        <p>This release lowers tail latency across ingestion workers and keeps every parser allocation bounded during concurrent scrapes. <button>Follow</button> <button aria-expanded="false">Expand details</button></p>
      </div>
    </body></html>"##;
    let btn_out = transform_html(TransformHtmlOptions {
      html: non_main_buttons.to_string(),
      url: "https://example.com/releases".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: true,
      use_gbdt_main_content: true,
    })
    .expect("transform_html on non-main button page should succeed");

    assert!(btn_out.contains("Expand details"));
    assert!(!btn_out.contains("<button>Follow</button>"));
    assert!(!btn_out.contains("Skip to content"));
  }

  #[test]
  fn gbdt_post_hygiene_preserves_large_hidden_main_wrapper_while_stripping_hidden_chrome() {
    let mut sections = String::new();
    for idx in 1..=56 {
      sections.push_str(&format!(
        "<h2>Section {idx}: Distributed Storage Internals</h2>\
         <p>Node {idx} persists write-ahead log segments to local NVMe volumes before acknowledging replication quorums across availability zones. \
         Compaction merges immutable sorted runs while keeping tail read latency bounded under steady ingestion load.</p>\
         <p>Operators inspect segment checksums and manifest snapshots during rolling upgrades to verify byte-level durability for section {idx}.</p>"
      ));
    }
    let long_cookie = "We store cookies to measure traffic and personalize consent preferences across partner networks. ".repeat(4);
    let long_menu = "<li><a href=\"/nav\">Navigation item</a></li>".repeat(12);
    let spa_html = format!(
      r#"<html><body>
        <div role="dialog"><p>Accept site cookies</p><button>Accept</button></div>
        <div id="app" aria-hidden="true">
          <h1>Storage Engine Architecture</h1>
          {sections}
          <span aria-hidden="true">decorative-icon</span>
          <div style="display: none"><p>Small hidden tooltip notice.</p></div>
          <div id="onetrust-consent-sdk" hidden><p>{long_cookie}</p></div>
          <div role="menu" style="display: none"><ul>{long_menu}</ul></div>
        </div>
      </body></html>"#
    );
    assert!(spa_html.len() > 20_000);

    let out = transform_html(TransformHtmlOptions {
      html: spa_html,
      url: "https://example.com/docs/storage".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("transform_html on aria-hidden SPA wrapper should succeed");

    assert!(out.contains("Storage Engine Architecture"), "got: {out}");
    assert!(out.contains("Section 1: Distributed Storage Internals"));
    assert!(out.contains("Section 56: Distributed Storage Internals"));
    assert!(!out.contains("decorative-icon"));
    assert!(!out.contains("Small hidden tooltip notice."));
    assert!(!out.contains("onetrust-consent-sdk"));
    assert!(!out.contains("Navigation item"));

    let display_none_wrapper = format!(
      r#"<html><body>
        <p>Brief header note.</p>
        <div class="tab-shell" style="display: none">
          <h1>Release Highlights</h1>
          <p>{}</p>
        </div>
      </body></html>"#,
      "The release reduces memory overhead across worker processes and improves query planner stability. ".repeat(5)
    );
    let dn_out = transform_html(TransformHtmlOptions {
      html: display_none_wrapper,
      url: "https://example.com/releases".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("transform_html on display:none main wrapper should succeed");
    assert!(dn_out.contains("Release Highlights"), "got: {dn_out}");
    assert!(dn_out.contains("improves query planner stability"));

    let protected_main_html = r#"<html><body>
      <div role="dialog"><p>Sign up for weekly updates and newsletter alerts across every channel.</p></div>
      <div id="root" aria-hidden="true">
        <main><h1>Status</h1><p>All regions operational with normal latency.</p></main>
      </div>
    </body></html>"#;
    let main_out = transform_html(TransformHtmlOptions {
      html: protected_main_html.to_string(),
      url: "https://example.com/status".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("transform_html on aria-hidden wrapper containing main should succeed");
    assert!(
      main_out.contains("All regions operational"),
      "got: {main_out}"
    );

    let normal_hidden_html = format!(
      r#"<html><body>
        <main><article>
          <h1>Database Tuning</h1>
          <p>{}</p>
          <div hidden><p>{}</p></div>
          <div style="display: none"><p>{}</p></div>
          <div aria-hidden="true"><p>{}</p></div>
        </article></main>
      </body></html>"#,
      "Connection pooling avoids process creation spikes and keeps cache hit ratios predictable under bursty workloads. ".repeat(8),
      "Hidden menu announcement text that is long enough to exceed two hundred characters on its own but remains a small minority of the page. ".repeat(2),
      "Hidden cookie policy details that exceed two hundred characters on their own while remaining well under half of the main article body text. ".repeat(2),
      "Aria hidden screen overlay message exceeding two hundred characters while remaining well below half of the visible article body content. ".repeat(2),
    );
    let normal_out = transform_html(TransformHtmlOptions {
      html: normal_hidden_html,
      url: "https://example.com/tuning".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("transform_html with normal hidden chrome should succeed");
    assert!(normal_out.contains("Connection pooling avoids process creation spikes"));
    assert!(!normal_out.contains("Hidden menu announcement"));
    assert!(!normal_out.contains("Hidden cookie policy details"));
    assert!(!normal_out.contains("Aria hidden screen overlay"));

    let big_chrome = "Hidden boilerplate notice exceeding two hundred characters and fifty percent of the body text to prove chrome is never rescued by body share. ".repeat(3);
    for chrome_snippet in [
      format!(r#"<div id="onetrust-consent-sdk" hidden><p>{big_chrome}</p></div>"#),
      format!(
        r#"<div id="onetrust-consent-sdk"><div style="display: none"><p>{big_chrome}</p></div></div>"#
      ),
      format!(r#"<div role="dialog" style="display: none"><p>{big_chrome}</p></div>"#),
      format!(r#"<footer style="display: none"><p>{big_chrome}</p></footer>"#),
      format!(r#"<nav style="display: none"><p>{big_chrome}</p></nav>"#),
      format!(r#"<div class="cookie" style="display: none"><p>{big_chrome}</p></div>"#),
      format!(r#"<div aria-label="Cookie consent" hidden><p>{big_chrome}</p></div>"#),
      format!(r#"<div class="modal" style="display: none"><p>{big_chrome}</p></div>"#),
      format!(r#"<div class="modal-container" hidden><p>{big_chrome}</p></div>"#),
      format!(r#"<div class="popup" aria-hidden="true"><p>{big_chrome}</p></div>"#),
      format!(r#"<div id="modal" style="display: none"><p>{big_chrome}</p></div>"#),
      format!(r#"<div class="overlay" aria-hidden="true"><p>{big_chrome}</p></div>"#),
    ] {
      let short_with_big_chrome = format!(
        r#"<html><body><main><p>Short visible status line.</p></main>{chrome_snippet}</body></html>"#
      );
      let chrome_stripped = transform_html(TransformHtmlOptions {
        html: short_with_big_chrome,
        url: "https://example.com/status".to_string(),
        include_tags: Vec::new(),
        exclude_tags: Vec::new(),
        only_main_content: true,
        preserve_section_headers: false,
        strip_permalinks_and_boilerplate: false,
        use_gbdt_main_content: true,
      })
      .expect("transform_html with large hidden chrome should succeed");
      assert!(chrome_stripped.contains("Short visible status line."));
      assert!(
        !chrome_stripped.contains("Hidden boilerplate notice"),
        "chrome leaked for snippet {chrome_snippet}: {chrome_stripped}"
      );
    }

    let inflated_siblings_html = format!(
      r#"<html><body>
        <div id="onetrust-consent-sdk" aria-hidden="true"><p>{}</p></div>
        <select><option>{}</option></select>
        <div data-original-tag="iframe" src="https://www.youtube.com/embed/demo"><p>{}</p></div>
        <div id="app" aria-hidden="true">
          <h1>Service Overview</h1>
          <p>{}</p>
        </div>
      </body></html>"#,
      "Cookie preference text that must not inflate the remaining body text denominator. ".repeat(12),
      "Select dropdown option text that must not inflate the remaining body text denominator. ".repeat(12),
      "Embedded player fallback instructions that must not inflate the remaining body text denominator. ".repeat(12),
      "Primary service documentation describing deployment topology, failover thresholds, and monitoring invariants. ".repeat(5),
    );
    let inflated_out = transform_html(TransformHtmlOptions {
      html: inflated_siblings_html,
      url: "https://example.com/service".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("transform_html with inflated hidden chrome siblings should succeed");
    assert!(inflated_out.contains("Primary service documentation"));
    assert!(!inflated_out.contains("Cookie preference text"));
    assert!(!inflated_out.contains("Select dropdown option text"));
    assert!(!inflated_out.contains("Embedded player fallback instructions"));

    let visible_nav_heavy_html = format!(
      r#"<html><body>
        <header><nav><p>{}</p></nav></header>
        <div id="app" aria-hidden="true">
          <h1>Cluster Operations</h1>
          <p>{}</p>
        </div>
        <footer><p>{}</p></footer>
      </body></html>"#,
      "Site navigation menu section listing every product area and documentation category across the portal. ".repeat(12),
      "Cluster operators drain shards sequentially before upgrading storage nodes so replication quorums stay healthy. ".repeat(4),
      "Footer legal terms, regional offices, compliance notices, and support contacts for every territory. ".repeat(10),
    );
    let visible_nav_out = transform_html(TransformHtmlOptions {
      html: visible_nav_heavy_html,
      url: "https://example.com/ops".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("transform_html with large visible nav and aria-hidden app should succeed");
    assert!(
      visible_nav_out.contains("Cluster operators drain shards sequentially"),
      "got: {visible_nav_out}"
    );
  }

  #[test]
  fn gbdt_empty_output_fallback_recovers_substantive_page_and_keeps_chrome_stripped() {
    let collapse_html = r#"<html>
      <head>
        <base href="https://cdn.example.com/catalog/">
        <script>window.__LEAK__ = "secret";</script>
        <style>.card { display: block; }</style>
      </head>
      <body>
        <header><nav><a href="/home">Site Nav</a></nav></header>
        <div id="onetrust-consent-sdk"><p>Cookie Banner</p></div>
        <noscript>Enable JavaScript</noscript>
        <div class="drop-me"><p>Caller excluded banner</p></div>
        <div class="related-posts">
          <div class="card"><span>SKU-101</span> <a href="item-101.html">Widget Alpha</a></div>
          <img data-src="img/widget.png" alt="Widget">
        </div>
        <div data-original-tag="iframe" src="https://www.youtube.com/embed/demo">
          <p>Your browser does not support embedded interactive charts. Please upgrade your browser to view the full interactive catalog dashboard and comparison matrices.</p>
          <p>Embedded frame fallback documentation explaining chart controls, keyboard shortcuts, and export workflows across desktop and mobile browsers.</p>
        </div>
        <footer><p>Site Footer 2026</p></footer>
      </body>
    </html>"#;

    let opts = TransformHtmlOptions {
      html: collapse_html.to_string(),
      url: "https://example.com/shop".to_string(),
      include_tags: Vec::new(),
      exclude_tags: vec![".drop-me".to_string()],
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    };

    let recovered =
      transform_html(opts.clone()).expect("transform_html empty-output fallback should succeed");
    assert!(recovered.contains("SKU-101"), "got: {recovered}");
    assert!(recovered.contains(r#"href="https://cdn.example.com/catalog/item-101.html""#));
    assert!(recovered.contains(r#"src="https://cdn.example.com/catalog/img/widget.png""#));
    assert!(!recovered.contains("__LEAK__"));
    assert!(!recovered.contains(".card { display: block; }"));
    assert!(!recovered.contains("Enable JavaScript"));
    assert!(!recovered.contains("Caller excluded banner"));
    assert!(!recovered.contains("Site Nav"));
    assert!(!recovered.contains("Cookie Banner"));
    assert!(!recovered.contains("Site Footer 2026"));
    assert!(!recovered.contains("Your browser does not support embedded interactive charts"));

    let doc_opts = TransformHtmlOptions {
      html: String::new(),
      ..opts
    };
    let recovered_doc =
      transform_document(parse_html().one(collapse_html).document_node, &doc_opts)
        .expect("transform_document empty-output fallback should succeed")
        .to_string();
    assert!(recovered_doc.contains("SKU-101"), "got: {recovered_doc}");
    assert!(recovered_doc.contains(r#"href="https://cdn.example.com/catalog/item-101.html""#));
    assert!(!recovered_doc.contains("__LEAK__"));
    assert!(!recovered_doc.contains("Caller excluded banner"));

    let no_exclude_rel_base = collapse_html
      .replace(
        r#"<base href="https://cdn.example.com/catalog/">"#,
        r#"<base href="docs/">"#,
      )
      .replace(
        r#"<div class="drop-me"><p>Caller excluded banner</p></div>"#,
        "",
      );
    let recovered_no_exclude = transform_html(TransformHtmlOptions {
      html: no_exclude_rel_base,
      url: "https://example.com/site/page.html".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("transform_html empty-output fallback without exclude_tags should succeed");
    assert!(recovered_no_exclude.contains("SKU-101"));
    assert!(recovered_no_exclude.contains(r#"href="https://example.com/site/docs/item-101.html""#));
    assert!(!recovered_no_exclude.contains("/docs/docs/"));
    assert!(!recovered_no_exclude.contains("__LEAK__"));

    let mut nav_links = String::new();
    for idx in 1..=50 {
      nav_links.push_str(&format!(
        "<li><a href=\"/cat/{idx}\">Category {idx}</a></li>"
      ));
    }
    let short_with_nav = format!(
      r#"<html><body>
        <header><nav><ul>{nav_links}</ul></nav></header>
        <main><p>Short verified statement totaling fifty seven characters.</p></main>
        <footer><p>Copyright 2026 Example Inc.</p></footer>
      </body></html>"#
    );
    let short_out = transform_html(TransformHtmlOptions {
      html: short_with_nav,
      url: "https://example.com/short".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("short page with large nav should succeed");
    assert!(short_out.contains("Short verified statement"));
    assert!(!short_out.contains("Category 1"));
    assert!(!short_out.contains("Copyright 2026"));

    let chrome_only = r#"<html><body>
      <header><nav><a href="/">Home</a><a href="/pricing">Pricing</a></nav></header>
      <div data-original-tag="iframe" src="https://www.youtube.com/embed/demo">
        <p>Embedded player fallback instructions explaining video controls, playback shortcuts, and caption toggles for desktop browsers.</p>
      </div>
      <footer><p>Copyright 2026 Example Inc.</p></footer>
    </body></html>"#;
    let chrome_out = transform_html(TransformHtmlOptions {
      html: chrome_only.to_string(),
      url: "https://example.com/chrome".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("chrome-only page should succeed");
    assert!(!chrome_out.contains("Copyright 2026"));

    let hidden_only = r#"<html><body>
      <div style="display: none"><p>Small hidden dialog text</p></div>
    </body></html>"#;
    let hidden_out = transform_html(TransformHtmlOptions {
      html: hidden_only.to_string(),
      url: "https://example.com/hidden".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("hidden-only page should succeed");
    assert!(!hidden_out.contains("Small hidden dialog text"));

    let link_only_collapse = r#"<html><body>
      <header><nav><a href="/home">Nav Home</a></nav></header>
      <div class="related-posts"><ul><li><a href="guide.html">Architecture Guide</a></li></ul></div>
      <div data-original-tag="iframe" src="https://www.youtube.com/embed/demo">
        <p>Embedded player fallback instructions explaining video controls, playback shortcuts, and caption toggles for desktop browsers.</p>
      </div>
      <footer><p>Footer Note</p></footer>
    </body></html>"#;
    let link_out = transform_html(TransformHtmlOptions {
      html: link_only_collapse.to_string(),
      url: "https://example.com/docs/".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("link-only collapsed page should recover");
    assert!(link_out.contains("Architecture Guide"), "got: {link_out}");
    assert!(link_out.contains(r#"href="https://example.com/docs/guide.html""#));
    assert!(!link_out.contains("Nav Home"));
    assert!(!link_out.contains("Footer Note"));

    let img_only_collapse = r#"<html><body>
      <header><nav><a href="/home">Nav Home</a></nav></header>
      <div class="related-posts"><figure><img data-src="img/chart.png" alt="Chart"></figure></div>
      <div data-original-tag="iframe" src="https://www.youtube.com/embed/demo">
        <p>Embedded player fallback instructions explaining video controls, playback shortcuts, and caption toggles for desktop browsers.</p>
      </div>
      <footer><p>Footer Note</p></footer>
    </body></html>"#;
    let img_out = transform_html(TransformHtmlOptions {
      html: img_only_collapse.to_string(),
      url: "https://example.com/gallery/".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("image-only collapsed page should recover");
    assert!(
      img_out.contains(r#"src="https://example.com/gallery/img/chart.png""#),
      "got: {img_out}"
    );
    assert!(!img_out.contains("Nav Home"));
    assert!(!img_out.contains("Footer Note"));

    let hidden_app_collapse = format!(
      r#"<html>
        <head><script>window.__LEAK__ = 1;</script></head>
        <body>
          <header><nav><a href="/home">Nav Home</a></nav></header>
          <div id="app" aria-hidden="true">
            <div class="related-posts">
              <p>{}</p>
              <a href="spec.html">Read specification</a>
            </div>
          </div>
          <div data-original-tag="iframe" src="https://www.youtube.com/embed/demo">
            <p>Embedded player fallback instructions explaining video controls, playback shortcuts, and caption toggles across browsers. {}</p>
          </div>
          <footer><p>Site Footer 2026</p></footer>
        </body>
      </html>"#,
      "Distributed ledger verification checks merkle proofs for every committed block before serving snapshots to clients. ".repeat(3),
      "Additional embedded frame description text to ensure the related-posts wrapper stays below the recirculation share ceiling. ".repeat(5),
    );
    let hidden_app_out = transform_html(TransformHtmlOptions {
      html: hidden_app_collapse,
      url: "https://example.com/ledger/".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content: true,
      preserve_section_headers: false,
      strip_permalinks_and_boilerplate: false,
      use_gbdt_main_content: true,
    })
    .expect("collapsed aria-hidden app wrapper should recover via fallback");
    assert!(
      hidden_app_out.contains("Distributed ledger verification checks merkle proofs"),
      "got: {hidden_app_out}"
    );
    assert!(hidden_app_out.contains(r#"href="https://example.com/ledger/spec.html""#));
    assert!(!hidden_app_out.contains("__LEAK__"));
    assert!(!hidden_app_out.contains("Nav Home"));
    assert!(!hidden_app_out.contains("Site Footer 2026"));
    assert!(!hidden_app_out.contains("Embedded player fallback instructions"));
  }
}
