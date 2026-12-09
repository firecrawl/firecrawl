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
  NodeRef, Selectors,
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

/// Transform and clean HTML content based on provided options.
pub fn transform_html(
  opts: TransformHtmlOptions,
) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
  let document = parse_html().one(opts.html.as_ref()).document_node;
  Ok(transform_document(document, &opts)?.to_string())
}

/// Long-page prose floor for judging whether the main-content rules misfired.
const MISFIRE_MIN_PROSE_CHARS: usize = 2_000;

/// The main-content rules misfired when they keep less than this share (in
/// percent) of a long page's paragraph text.
const MISFIRE_MAX_KEPT_PERCENT: usize = 35;

/// Landmark roles dropped on top of the tag and attribute rules when a
/// misfired page is redone without the class-based main-content rules.
const MISFIRE_FALLBACK_EXCLUDES: [&str; 3] =
  ["[role=navigation]", "[role=banner]", "[role=contentinfo]"];

#[derive(Debug)]
pub struct TransformHtmlChecked {
  pub html: String,
  pub main_content_misfired: bool,
}

fn paragraph_chars(document: &NodeRef) -> usize {
  match document.select("p") {
    Ok(ps) => ps.map(|p| p.text_contents().trim().chars().count()).sum(),
    Err(_) => 0,
  }
}

/// Paragraph text outside the caller's `exclude_tags`, without changing the document.
fn paragraph_chars_kept(document: &NodeRef, exclude_tags: &[String]) -> usize {
  let excluded = if exclude_tags.is_empty() {
    None
  } else {
    Selectors::compile(&exclude_tags.join(", ")).ok()
  };
  let Some(excluded) = excluded else {
    return paragraph_chars(document);
  };
  match document.select("p") {
    Ok(ps) => ps
      .filter(|p| {
        !p.as_node()
          .inclusive_ancestors()
          .elements()
          .any(|a| excluded.matches(&a))
      })
      .map(|p| p.text_contents().trim().chars().count())
      .sum(),
    Err(_) => 0,
  }
}

fn remove_excluded(document: &NodeRef, exclude_tags: &[String]) {
  for x in exclude_tags.iter() {
    while let Ok(x) = document.select_first(x) {
      x.as_node().detach();
    }
  }
}

/// Like `transform_html`, and also reports whether the main-content rules
/// stripped most of a long page's paragraphs (an article body inside a
/// `.widget`, say). With `fallback` set, such a page is redone with only the
/// tag and attribute main-content rules, dropping the class and id ones.
pub fn transform_html_checked(
  opts: TransformHtmlOptions,
  fallback: bool,
) -> Result<TransformHtmlChecked, Box<dyn std::error::Error + Send + Sync>> {
  let document = parse_html().one(opts.html.as_ref()).document_node;
  let check = opts.only_main_content && opts.include_tags.is_empty();
  let prose_before = if check {
    paragraph_chars_kept(&document, &opts.exclude_tags)
  } else {
    0
  };
  let cleaned = transform_document(document, &opts)?;
  let main_content_misfired = check
    && prose_before >= MISFIRE_MIN_PROSE_CHARS
    && paragraph_chars(&cleaned).saturating_mul(100)
      < prose_before.saturating_mul(MISFIRE_MAX_KEPT_PERCENT);

  if !(main_content_misfired && fallback) {
    return Ok(TransformHtmlChecked {
      html: cleaned.to_string(),
      main_content_misfired,
    });
  }

  let mut exclude_tags = opts.exclude_tags.clone();
  exclude_tags.extend(MISFIRE_FALLBACK_EXCLUDES.iter().map(|x| x.to_string()));
  let again = parse_html().one(opts.html.as_ref()).document_node;
  let redone = transform_document_with(
    again,
    &TransformHtmlOptions {
      html: String::new(),
      url: opts.url.clone(),
      include_tags: Vec::new(),
      exclude_tags,
      only_main_content: false,
      preserve_section_headers: opts.preserve_section_headers,
      only_main_content: true,
    },
    false,
  )?;
  Ok(TransformHtmlChecked {
    html: redone.to_string(),
    main_content_misfired,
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

/// `class_rules: false` skips the class and id main-content selectors and
/// keeps the tag and attribute ones.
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

  remove_excluded(&document, &opts.exclude_tags);

  if opts.only_main_content {
    for x in EXCLUDE_NON_MAIN_TAGS.iter() {
      let is_header_selector =
        opts.preserve_section_headers && HEADER_NON_MAIN_SELECTORS.contains(x);
      let matches: Vec<_> = document
      if !class_rules && (x.starts_with('.') || x.starts_with('#')) {
        continue;
      }
      let x: Vec<_> = document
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
    transform_html(TransformHtmlOptions {
      html: html.to_string(),
      url: "https://example.com".to_string(),
      include_tags: Vec::new(),
      exclude_tags: Vec::new(),
      only_main_content,
      preserve_section_headers,
    })
    .expect("transform_html should succeed")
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

  fn checked(html: &str, fallback: bool) -> TransformHtmlChecked {
    transform_html_checked(
      TransformHtmlOptions {
        html: html.to_string(),
        url: "https://example.com".to_string(),
        include_tags: Vec::new(),
        exclude_tags: Vec::new(),
        only_main_content: true,
        preserve_section_headers: false,
      },
      fallback,
    )
    .expect("transform_html_checked should succeed")
  }

  #[test]
  fn reports_and_redoes_a_misfired_main_content_pass() {
    let html = article_in_widget(40);

    let report = checked(&html, false);
    assert!(report.main_content_misfired);
    assert!(!report.html.contains("Article paragraph"));
    assert_eq!(report.html, transform(&html, true));

    let redone = checked(&html, true);
    assert!(redone.main_content_misfired);
    assert!(redone.html.contains("Article paragraph"));
    assert!(!redone.html.contains("Home"));
    assert!(!redone.html.contains("Footer text"));
    assert!(!redone.html.contains("Related"));
  }

  #[test]
  fn redone_page_keeps_tag_and_attribute_rules() {
    let html = article_in_widget(40).replace(
      "<footer>",
      r#"<div role="dialog" aria-hidden="true"><p>Hidden dialog</p></div><div role="navigation">Landmark nav</div><footer>"#,
    );
    let redone = checked(&html, true);
    assert!(redone.main_content_misfired);
    assert!(redone.html.contains("Article paragraph"));
    assert!(!redone.html.contains("Hidden dialog"));
    assert!(!redone.html.contains("Landmark nav"));
  }

  #[test]
  fn caller_excluded_prose_is_not_a_misfire() {
    let report = transform_html_checked(
      TransformHtmlOptions {
        html: article_in_widget(40).replace(r#"class="widget""#, r#"class="story""#),
        url: "https://example.com".to_string(),
        include_tags: Vec::new(),
        exclude_tags: vec![".story".to_string()],
        only_main_content: true,
      },
      true,
    )
    .expect("transform_html_checked should succeed");
    assert!(!report.main_content_misfired);
    assert!(!report.html.contains("Article paragraph"));
  }

  #[test]
  fn leaves_short_pages_and_kept_content_alone() {
    let short = article_in_widget(2);
    let report = checked(&short, true);
    assert!(!report.main_content_misfired);
    assert_eq!(report.html, transform(&short, true));

    let kept = article_in_widget(40).replace(r#"class="widget""#, "");
    let report = checked(&kept, true);
    assert!(!report.main_content_misfired);
    assert_eq!(report.html, transform(&kept, true));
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
}
