#![allow(clippy::arithmetic_side_effects, clippy::indexing_slicing)]

use aho_corasick::{AhoCorasick, AhoCorasickBuilder, AhoCorasickKind, MatchKind};
use memchr::{memchr, memmem};
use rustc_hash::{FxHashMap, FxHashSet};
use std::sync::OnceLock;

pub const NO_NODE: u32 = u32::MAX;
const MAX_NODES: usize = 200_000;
const MAX_DEPTH: usize = 128;
const MAX_TEXT_BYTES: usize = 8 * 1024 * 1024;

pub const FLAG_HIDDEN_ATTR: u64 = 1 << 1;
pub const FLAG_ARIA_HIDDEN: u64 = 1 << 2;
pub const FLAG_STYLE_HIDDEN: u64 = 1 << 3;
pub const FLAG_STYLE_FIXED: u64 = 1 << 4;
pub const FLAG_DATA_NOSNIPPET: u64 = 1 << 5;
pub const FLAG_ARIA_MAIN: u64 = 1 << 6;
pub const FLAG_ARIA_ARTICLE: u64 = 1 << 7;
pub const FLAG_ARIA_NAV: u64 = 1 << 8;
pub const FLAG_ARIA_BANNER: u64 = 1 << 9;
pub const FLAG_ARIA_CONTENTINFO: u64 = 1 << 10;
pub const FLAG_ARIA_COMPLEMENTARY: u64 = 1 << 11;
pub const FLAG_ARIA_DIALOG: u64 = 1 << 12;
pub const FLAG_ARIA_MODAL: u64 = 1 << 13;
pub const FLAG_ARIA_SEARCH_STATUS: u64 = 1 << 14;
pub const FLAG_CLOSED_DIALOG: u64 = 1 << 15;
pub const FLAG_HAS_HREF: u64 = 1 << 16;
pub const FLAG_REL_BOOKMARK: u64 = 1 << 17;
pub const FLAG_REL_NOFOLLOW: u64 = 1 << 18;
pub const FLAG_ITEMPROP_BODY: u64 = 1 << 19;
pub const FLAG_ROLE_PRESENTATION: u64 = 1 << 20;
pub const FLAG_HAS_CHECKBOX: u64 = 1 << 21;
pub const FLAG_HAS_FORM_INPUT: u64 = 1 << 22;
pub const FLAG_CSS_CLASS_HIDDEN: u64 = 1 << 23;
pub const FLAG_PRESERVE_WS: u64 = 1 << 24;
pub const FLAG_KATEX_VISUAL: u64 = 1 << 25;
pub const FLAG_ARIA_POPUP_EXP: u64 = 1 << 26;
pub const FLAG_HAS_TIME: u64 = 1 << 27;
pub const FLAG_STYLE_OPACITY_ZERO: u64 = 1 << 28;
pub const FLAG_ARIA_TABLIST: u64 = 1 << 29;
pub const FLAG_COLLAPSED_TAB: u64 = 1 << 30;
pub const FLAG_HAS_LINKED_HEADING: u64 = 1 << 31;
pub const FLAG_ATTR_SIDEBAR_LAYOUT_MOD: u64 = 1 << 32;
pub const FLAG_ATTR_MODAL_COOKIE: u64 = 1 << 33;
pub const FLAG_ATTR_CAROUSEL_RECIRC: u64 = 1 << 34;
pub const FLAG_ATTR_FOOTER_HARD: u64 = 1 << 35;
pub const FLAG_ATTR_SIDEBAR_RELATED: u64 = 1 << 36;
pub const FLAG_ATTR_READ_POS: u64 = 1 << 37;
pub const FLAG_ATTR_READ_NEG: u64 = 1 << 38;
pub const FLAG_FRAGMENT_HREF: u64 = 1 << 40;
pub const FLAG_TW_STICKY_FIXED: u64 = 1 << 41;
pub const FLAG_IS_BUTTON_ACCORDION_BADGE: u64 = 1 << 42;
pub const FLAG_SUB_FRAG_LINK: u64 = 1 << 43;
pub const FLAG_SUB_NON_FRAG_LINK: u64 = 1 << 44;
pub const FLAG_HAS_BADGE_CLASS: u64 = 1 << 45;

struct AttrMatcher {
  ac: AhoCorasick,
  pattern_flags: Vec<u64>,
}

static ATTR_MATCHER: OnceLock<Option<AttrMatcher>> = OnceLock::new();

fn attr_matcher() -> Option<&'static AttrMatcher> {
  ATTR_MATCHER
    .get_or_init(|| {
      let groups: &[(u64, &[&str])] = &[
        (
          FLAG_ATTR_SIDEBAR_LAYOUT_MOD,
          &[
            "with-sidebar",
            "has-sidebar",
            "no-sidebar",
            "sidebar-layout",
            "layout--sidebar",
            "sidebarorientation",
            "sidebar-open",
            "sidebar-closed",
            "sidebar_level",
          ],
        ),
        (
          FLAG_ATTR_MODAL_COOKIE | FLAG_ATTR_SIDEBAR_RELATED,
          &[
            "onetrust",
            "cookiebot",
            "didomi",
            "cybot",
            "cookie-banner",
            "cookie_banner",
            "cookie-notice",
            "cookie_notice",
            "cookie-consent",
            "cookie_consent",
            "cookie-bar",
            "cookie-modal",
            "cookie-popup",
            "cookie-overlay",
            "cookiebanner",
            "cookieconsent",
            "gdpr-banner",
            "gdpr-modal",
            "gdpr-consent",
            "consent-banner",
            "consent-modal",
            "consent_banner",
            "widget-cookie",
            "privacy-banner",
            "cc-window",
            "cc-banner",
            "cookielawinfo",
            "cookie-law-info",
            "cli-modal",
            "wt-cli-",
            "cky-consent",
            "cky-modal",
            "cky-notice",
          ],
        ),
        (
          FLAG_ATTR_SIDEBAR_RELATED,
          &[
            "cookie",
            "gdpr",
            "trending",
            "subheader-top-stories",
            "breadcrumb",
            "toc-picker",
            "rustdoc-toc",
            "table-of-contents",
            "tableofcontents",
            "newsletter",
            "subscribe-box",
            "signup-box",
            "site-header",
            "shared-header",
            "headermenu",
            "header-menu",
            "mainmenu",
            "topmenu",
            "navmenu",
            "sub-menu",
            "submenu",
            "menu-level",
            "dropdown-menu",
            "mega-menu",
            "navbar",
            "nav-bar",
            "site-nav",
            "main-nav",
            "top-nav",
            "local-nav",
            "burger-menu",
            "mobile-menu",
            "mobilemenu",
            "network-wrapper",
            "skip-link",
            "pagination",
            "pager",
            "prev-next",
            "post-nav",
            "page-nav",
            "clone-panel",
            "midcta",
            "sidebarcta",
            "closing-cta",
            "cta-banner",
            "cta-section",
            "article-cta",
            "mw-indicators",
            "vector-menu",
            "vector-header",
            "vector-toc",
            "vector-pinnable",
            "noprint",
            "mw-portlet",
            "comment_container",
            "comment-container",
            "comments-area",
            "tagcloud",
            "post-tags",
            "entry-tags",
            "navlinks",
            "postprofile",
            "forum-nav",
          ],
        ),
        (
          FLAG_ATTR_CAROUSEL_RECIRC | FLAG_ATTR_SIDEBAR_RELATED,
          &[
            "related-posts",
            "related_posts",
            "related-articles",
            "related_articles",
            "related-stories",
            "related-news",
            "related-content",
            "related-links",
            "adjacent-related",
            "box_related",
            "list_related",
            "recommend",
            "recirc",
            "more-stories",
            "read-next",
            "up-next",
            "most-popular",
            "most-read",
            "mostread",
            "mostpopular",
            "morestories",
            "relatedarticles",
            "relatedposts",
            "readnext",
            "trendingnews",
            "outbrain",
            "taboola",
            "carousel",
            "splide",
            "loop-entry",
            "another_category",
            "post_widget",
            "post-widget",
            "widget_recent",
          ],
        ),
        (
          FLAG_ATTR_FOOTER_HARD | FLAG_ATTR_SIDEBAR_RELATED,
          &[
            "site-footer",
            "page-footer",
            "prefooter",
            "footerlinks",
            "footer-links",
            "footer-nav",
            "footernav",
            "footer_text",
            "footer-text",
            "footer_wrap",
            "footer-wrap",
            "footer-bottom",
            "footer-legal",
            "footer-copyright",
            "copyright",
            "legal-notice",
            "gensmall",
            "smallfont",
            "toplang",
            "bottomlang",
            "lang-switch",
            "language-switch",
            "mw-editsection",
            "mw-jump-link",
            "catlinks",
            "printfooter",
            "interlanguage",
            "skiplinks",
            "comment-respond",
            "comment-form",
            "commentform",
          ],
        ),
        (
          FLAG_ATTR_SIDEBAR_RELATED | FLAG_ATTR_READ_NEG,
          &[
            "sidebar",
            "side-bar",
            "related",
            "social-share",
            "share-buttons",
            "share-bar",
            "sharing-links",
          ],
        ),
        (
          FLAG_ATTR_READ_POS,
          &[
            "article",
            "body",
            "content",
            "entry",
            "hentry",
            "h-entry",
            "main",
            "page",
            "post",
            "text",
            "blog",
            "story",
            "prose",
            "markdown",
            "readme",
            "wiki-content",
            "documentation",
            "pricing",
            "timeline",
          ],
        ),
        (
          FLAG_ATTR_READ_NEG,
          &[
            "combx",
            "comment",
            "community",
            "disqus",
            "extra",
            "foot",
            "header",
            "menu",
            "remark",
            "rss",
            "shoutbox",
            "sponsor",
            "ad-break",
            "agegate",
            "popup",
            "modal",
            "overlay",
            "drawer",
            "banner",
            "promo",
            "advert",
            "widget",
            "footnote",
            "share",
            "social",
            "author-bio",
            "tags",
          ],
        ),
      ];
      let mut pats = Vec::new();
      let mut pattern_flags = Vec::new();
      for &(flags, list) in groups {
        for &p in list {
          pats.push(p);
          pattern_flags.push(flags);
        }
      }
      AhoCorasickBuilder::new()
        .ascii_case_insensitive(true)
        .kind(Some(AhoCorasickKind::DFA))
        .match_kind(MatchKind::LeftmostLongest)
        .build(&pats)
        .ok()
        .map(|ac| AttrMatcher { ac, pattern_flags })
    })
    .as_ref()
}

#[inline]
fn scan_attr_flags(val: &str) -> u64 {
  if val.len() < 3 {
    return 0;
  }
  let Some(m) = attr_matcher() else {
    return 0;
  };
  let mut flags = 0u64;
  for mat in m.ac.find_iter(val.as_bytes()) {
    flags |= m.pattern_flags[mat.pattern().as_usize()];
  }
  flags
}

#[inline]
fn scan_attr_flags_cached<'a>(val: &'a str, cache: &mut [(&'a str, u64); 128]) -> u64 {
  let bytes = val.as_bytes();
  let len = bytes.len();
  if len < 3 {
    return 0;
  }
  let h = len.wrapping_mul(0x9e37_79b9)
    ^ (usize::from(bytes[0]) << 1)
    ^ (usize::from(bytes[len >> 1]) << 7)
    ^ (usize::from(bytes[len - 1]) << 13);
  let slot = (h ^ (h >> 7)) & 127;
  if cache[slot].0 == val {
    return cache[slot].1;
  }
  let flags = scan_attr_flags(val);
  cache[slot] = (val, flags);
  flags
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum TagId {
  Root = 0,
  Text,
  Html,
  Body,
  Main,
  Article,
  Section,
  Aside,
  Nav,
  Header,
  Footer,
  Dialog,
  Div,
  P,
  H1,
  H2,
  H3,
  H4,
  H5,
  H6,
  Ul,
  Ol,
  Li,
  Dl,
  Dt,
  Dd,
  Table,
  Thead,
  Tbody,
  Tfoot,
  Tr,
  Th,
  Td,
  Caption,
  Pre,
  Code,
  Blockquote,
  Figure,
  Figcaption,
  Form,
  Fieldset,
  Label,
  Button,
  A,
  Address,
  Details,
  Summary,
  Math,
  Span,
  Time,
  Other,
}

impl TagId {
  #[inline]
  fn from_lower_bytes(lower: &[u8]) -> Self {
    match lower {
      b"html" => TagId::Html,
      b"body" => TagId::Body,
      b"main" => TagId::Main,
      b"article" => TagId::Article,
      b"section" => TagId::Section,
      b"aside" => TagId::Aside,
      b"nav" => TagId::Nav,
      b"header" => TagId::Header,
      b"footer" => TagId::Footer,
      b"dialog" => TagId::Dialog,
      b"div" => TagId::Div,
      b"p" => TagId::P,
      b"h1" => TagId::H1,
      b"h2" => TagId::H2,
      b"h3" => TagId::H3,
      b"h4" => TagId::H4,
      b"h5" => TagId::H5,
      b"h6" => TagId::H6,
      b"ul" => TagId::Ul,
      b"ol" => TagId::Ol,
      b"li" => TagId::Li,
      b"dl" => TagId::Dl,
      b"dt" => TagId::Dt,
      b"dd" => TagId::Dd,
      b"table" => TagId::Table,
      b"thead" => TagId::Thead,
      b"tbody" => TagId::Tbody,
      b"tfoot" => TagId::Tfoot,
      b"tr" => TagId::Tr,
      b"th" => TagId::Th,
      b"td" => TagId::Td,
      b"caption" => TagId::Caption,
      b"pre" => TagId::Pre,
      b"code" => TagId::Code,
      b"blockquote" => TagId::Blockquote,
      b"figure" => TagId::Figure,
      b"figcaption" => TagId::Figcaption,
      b"form" => TagId::Form,
      b"fieldset" => TagId::Fieldset,
      b"label" => TagId::Label,
      b"button" => TagId::Button,
      b"a" => TagId::A,
      b"address" => TagId::Address,
      b"details" => TagId::Details,
      b"summary" => TagId::Summary,
      b"math" => TagId::Math,
      b"span" => TagId::Span,
      b"time" => TagId::Time,
      _ => TagId::Other,
    }
  }

  #[inline]
  pub fn is_heading(self) -> bool {
    matches!(
      self,
      TagId::H1 | TagId::H2 | TagId::H3 | TagId::H4 | TagId::H5 | TagId::H6
    )
  }

  #[inline]
  pub fn heading_level(self) -> u8 {
    match self {
      TagId::H1 => 1,
      TagId::H2 => 2,
      TagId::H3 => 3,
      TagId::H4 => 4,
      TagId::H5 => 5,
      TagId::H6 => 6,
      _ => 0,
    }
  }

  #[inline]
  pub fn is_block(self) -> bool {
    matches!(
      self,
      TagId::Main
        | TagId::Article
        | TagId::Section
        | TagId::Aside
        | TagId::Nav
        | TagId::Header
        | TagId::Footer
        | TagId::Dialog
        | TagId::Div
        | TagId::P
        | TagId::H1
        | TagId::H2
        | TagId::H3
        | TagId::H4
        | TagId::H5
        | TagId::H6
        | TagId::Ul
        | TagId::Ol
        | TagId::Li
        | TagId::Dl
        | TagId::Dt
        | TagId::Dd
        | TagId::Table
        | TagId::Thead
        | TagId::Tbody
        | TagId::Tfoot
        | TagId::Tr
        | TagId::Th
        | TagId::Td
        | TagId::Caption
        | TagId::Pre
        | TagId::Blockquote
        | TagId::Figure
        | TagId::Figcaption
        | TagId::Form
        | TagId::Fieldset
        | TagId::Address
        | TagId::Details
        | TagId::Summary
    )
  }
}

#[derive(Debug, Clone)]
pub struct Node {
  pub tag: TagId,
  pub tag_hash: u32,
  pub parent: u32,
  pub first_child: u32,
  pub last_child: u32,
  pub next_sibling: u32,
  pub depth: u16,
  pub flags: u64,
  pub class_hash: u64,
  pub struct_sig: u64,
  pub text_start: u32,
  pub text_len: u32,
  pub span_start: u32,
  pub span_end: u32,
  pub sub_nodes: u32,
  pub sub_chars: u32,
  pub sub_words: u32,
  pub sub_link_chars: u32,
  pub sub_p_chars: u32,
  pub sub_link_count: u16,
  pub sub_img_count: u16,
  pub sub_p_count: u16,
  pub sub_h1_count: u16,
  pub sub_heading_count: u16,
  pub sub_table_count: u16,
  pub sub_code_count: u16,
  pub sub_li_count: u16,
  pub sub_form_ctrl_count: u16,
  pub sub_digits: u32,
  pub sub_punct: u32,
  pub sub_sent_punct: u16,
  pub sub_upper: u32,
  pub sub_non_ascii: u32,
  pub sub_sep_chars: u16,
  pub sub_copy_sym: u8,
  pub has_block_child: bool,
}

impl Node {
  #[inline]
  #[allow(clippy::too_many_arguments)]
  fn new(
    tag: TagId,
    tag_hash: u32,
    parent: u32,
    depth: u16,
    flags: u64,
    class_hash: u64,
    span_start: u32,
    span_end: u32,
  ) -> Self {
    Self {
      tag,
      tag_hash,
      parent,
      first_child: NO_NODE,
      last_child: NO_NODE,
      next_sibling: NO_NODE,
      depth,
      flags,
      class_hash,
      struct_sig: 0,
      text_start: 0,
      text_len: 0,
      span_start,
      span_end,
      sub_nodes: 1,
      sub_chars: 0,
      sub_words: 0,
      sub_link_chars: 0,
      sub_p_chars: 0,
      sub_link_count: 0,
      sub_img_count: 0,
      sub_p_count: 0,
      sub_h1_count: 0,
      sub_heading_count: 0,
      sub_table_count: 0,
      sub_code_count: 0,
      sub_li_count: 0,
      sub_form_ctrl_count: 0,
      sub_digits: 0,
      sub_punct: 0,
      sub_sent_punct: 0,
      sub_upper: 0,
      sub_non_ascii: 0,
      sub_sep_chars: 0,
      sub_copy_sym: 0,
      has_block_child: false,
    }
  }
}

#[derive(Debug)]
pub struct ArenaDom {
  pub nodes: Vec<Node>,
  pub text_buf: String,
  pub raw_strip_spans: Vec<(u32, u32)>,
}

impl ArenaDom {
  #[inline]
  pub fn node_text(&self, id: u32) -> &str {
    let n = &self.nodes[id as usize];
    let s = n.text_start as usize;
    let e = s + n.text_len as usize;
    &self.text_buf[s..e]
  }

  pub fn collect_text_with_stack(
    &self,
    root: u32,
    preserve_ws: bool,
    stack: &mut Vec<u32>,
    out: &mut String,
  ) {
    stack.clear();
    stack.push(root);
    while let Some(id) = stack.pop() {
      let n = &self.nodes[id as usize];
      if n.tag == TagId::Text {
        let txt = self.node_text(id);
        if !out.is_empty() && !str_ends_with_ws(out) && !str_starts_with_ws(txt) {
          out.push(' ');
        }
        if preserve_ws || (n.flags & FLAG_PRESERVE_WS) != 0 {
          out.push_str(txt);
        } else {
          append_collapsed_ws(txt, out);
        }
        continue;
      }
      if (n.flags & FLAG_KATEX_VISUAL) != 0 {
        continue;
      }
      if !preserve_ws && n.tag.is_block() && !out.is_empty() && !str_ends_with_ws(out) {
        out.push(' ');
      }
      let mut ch = n.first_child;
      let start = stack.len();
      while ch != NO_NODE {
        stack.push(ch);
        ch = self.nodes[ch as usize].next_sibling;
      }
      stack[start..].reverse();
    }
  }
}

#[inline(always)]
pub(super) fn is_ascii_ws(b: u8) -> bool {
  b == b' ' || (0x09..=0x0D).contains(&b)
}

#[inline(always)]
pub(super) fn str_ends_with_ws(s: &str) -> bool {
  match s.as_bytes().last() {
    None => false,
    Some(&b) if b < 0x80 => is_ascii_ws(b),
    Some(_) => s.ends_with(char::is_whitespace),
  }
}

#[inline(always)]
pub(super) fn str_starts_with_ws(s: &str) -> bool {
  match s.as_bytes().first() {
    None => false,
    Some(&b) if b < 0x80 => is_ascii_ws(b),
    Some(_) => s.starts_with(char::is_whitespace),
  }
}

#[inline]
pub fn append_collapsed_ws(src: &str, out: &mut String) {
  append_collapsed_ws_inner(src, out.is_empty() || str_ends_with_ws(out), out);
}

fn append_collapsed_ws_inner(src: &str, mut prev_ws: bool, out: &mut String) {
  let bytes = src.as_bytes();
  let n = bytes.len();
  let mut i = 0usize;
  while i < n {
    let b = bytes[i];
    if b < 0x80 {
      if is_ascii_ws(b) {
        if !prev_ws {
          out.push(' ');
          prev_ws = true;
        }
        i += 1;
        while i < n && is_ascii_ws(bytes[i]) {
          i += 1;
        }
      } else {
        let start = i;
        i += 1;
        while i < n && bytes[i] < 0x80 && !is_ascii_ws(bytes[i]) {
          i += 1;
        }
        out.push_str(&src[start..i]);
        prev_ws = false;
      }
    } else {
      let Some(ch) = src[i..].chars().next() else {
        break;
      };
      let clen = ch.len_utf8();
      if ch.is_whitespace() {
        if !prev_ws {
          out.push(' ');
          prev_ws = true;
        }
        i += clen;
      } else {
        let start = i;
        i += clen;
        while i < n {
          let nb = bytes[i];
          if nb < 0x80 {
            if is_ascii_ws(nb) {
              break;
            }
            i += 1;
          } else {
            let Some(nch) = src[i..].chars().next() else {
              break;
            };
            if nch.is_whitespace() {
              break;
            }
            i += nch.len_utf8();
          }
        }
        out.push_str(&src[start..i]);
        prev_ws = false;
      }
    }
  }
}

#[inline]
fn fnv1a_bytes(bytes: &[u8]) -> u64 {
  let mut h: u64 = 0xcbf29ce484222325;
  for &b in bytes {
    h ^= b as u64;
    h = h.wrapping_mul(0x100000001b3);
  }
  h
}

#[inline]
fn is_void_tag_lower(lower: &[u8]) -> bool {
  matches!(
    lower,
    b"area"
      | b"base"
      | b"basefont"
      | b"bgsound"
      | b"br"
      | b"col"
      | b"embed"
      | b"frame"
      | b"hr"
      | b"img"
      | b"input"
      | b"keygen"
      | b"link"
      | b"meta"
      | b"param"
      | b"source"
      | b"track"
      | b"wbr"
  )
}

const TAG_NAME_LUT: [bool; 256] = {
  let mut t = [false; 256];
  let mut i = 0usize;
  while i < 256 {
    let b = i as u8;
    t[i] = b.is_ascii_alphanumeric() || b == b'-' || b == b':';
    i += 1;
  }
  t
};

#[inline(always)]
fn eq_ci(bytes: &[u8], lower_pat: &[u8]) -> bool {
  bytes == lower_pat || bytes.eq_ignore_ascii_case(lower_pat)
}

#[inline(always)]
fn lower_tag_14<'a>(name: &'a [u8], buf: &'a mut [u8; 16]) -> &'a [u8] {
  let len = name.len();
  if len > 14 {
    return b"";
  }
  if !name.iter().any(u8::is_ascii_uppercase) {
    return name;
  }
  for (d, &s) in buf[..len].iter_mut().zip(name.iter()) {
    *d = s.to_ascii_lowercase();
  }
  &buf[..len]
}

#[inline]
fn is_nested_skip_tag_lower(lower: &[u8]) -> bool {
  matches!(
    lower,
    b"svg"
      | b"canvas"
      | b"object"
      | b"embed"
      | b"audio"
      | b"video"
      | b"annotation"
      | b"annotation-xml"
      | b"select"
      | b"optgroup"
      | b"option"
      | b"datalist"
      | b"template"
      | b"noscript"
      | b"iframe"
      | b"marquee"
  )
}

#[inline]
fn raw_close_pattern_lower(lower: &[u8]) -> Option<(&'static [u8], u16)> {
  match lower {
    b"script" => Some((b"</script", 1 << 0)),
    b"style" => Some((b"</style", 1 << 1)),
    b"noscript" => Some((b"</noscript", 1 << 3)),
    b"iframe" => Some((b"</iframe", 1 << 5)),
    b"textarea" => Some((b"</textarea", 1 << 6)),
    b"xmp" => Some((b"</xmp", 1 << 7)),
    b"noembed" => Some((b"</noembed", 1 << 8)),
    b"noframes" => Some((b"</noframes", 1 << 9)),
    b"select" => Some((b"</select", 1 << 10)),
    _ => None,
  }
}

#[inline]
fn is_head_metadata_tag_lower(lower: &[u8]) -> bool {
  matches!(
    lower,
    b"title" | b"base" | b"link" | b"meta" | b"style" | b"script" | b"noscript" | b"template"
  )
}

#[inline]
fn fnv1a_lower_u32(bytes: &[u8]) -> u32 {
  let mut h: u32 = 0x811c_9dc5;
  for &b in bytes {
    h ^= u32::from(b.to_ascii_lowercase());
    h = h.wrapping_mul(0x0100_0193);
  }
  h
}

#[inline]
fn find_tag_open_ci(haystack: &[u8], tag_lower: &[u8]) -> Option<usize> {
  let mut i = 0;
  while let Some(rel) = memchr(b'<', &haystack[i..]) {
    let idx = i + rel;
    let start = idx + 1;
    let end = start + tag_lower.len();
    if end <= haystack.len() && haystack[start..end].eq_ignore_ascii_case(tag_lower) {
      return Some(idx);
    }
    i = start;
  }
  None
}

#[inline]
fn find_raw_close_tag(haystack: &[u8], needle_lower: &[u8]) -> Option<usize> {
  if needle_lower.len() < 2 || haystack.len() < needle_lower.len() {
    return None;
  }
  let prefix = &needle_lower[..2];
  let mut i = 0;
  while let Some(rel) = memmem::find(&haystack[i..], prefix) {
    let idx = i + rel;
    let end = idx + needle_lower.len();
    if end > haystack.len() {
      return None;
    }
    if haystack[idx + 2..end].eq_ignore_ascii_case(&needle_lower[2..]) {
      let boundary_ok = match haystack.get(end).copied() {
        None => true,
        Some(b'>' | b'/') => true,
        Some(b) => b.is_ascii_whitespace(),
      };
      if boundary_ok {
        return Some(idx);
      }
    }
    i = idx + 2;
  }
  None
}

fn decode_entities_into(src: &str, preserve_ws: bool, scratch: &mut String, out: &mut String) {
  let bytes = src.as_bytes();
  if memchr(b'&', bytes).is_none() {
    if preserve_ws {
      out.push_str(src);
    } else {
      append_collapsed_ws_keeping_lead(src, out);
    }
    return;
  }

  scratch.clear();
  let mut pos = 0usize;
  let n = bytes.len();
  while pos < n {
    let Some(rel_amp) = memchr(b'&', &bytes[pos..]) else {
      scratch.push_str(&src[pos..]);
      break;
    };
    let amp = pos + rel_amp;
    scratch.push_str(&src[pos..amp]);
    let after = amp + 1;
    let max_scan = (after + 32).min(n);
    if let Some(rel_semi) = memchr(b';', &bytes[after..max_scan]) {
      let ent = &src[after..after + rel_semi];
      if let Some(decoded) = fast_entity(ent) {
        scratch.push_str(decoded);
        pos = after + rel_semi + 1;
        continue;
      }
      if let Some(num) = ent.strip_prefix('#') {
        let cp = if let Some(hex) = num.strip_prefix('x').or_else(|| num.strip_prefix('X')) {
          u32::from_str_radix(hex, 16).ok()
        } else {
          num.parse::<u32>().ok()
        };
        if let Some(ch) = cp.and_then(|c| if c == 0 { None } else { char::from_u32(c) }) {
          scratch.push(ch);
          pos = after + rel_semi + 1;
          continue;
        }
      } else if !ent.is_empty() && ent.bytes().all(|b| b.is_ascii_alphanumeric()) {
        scratch.push_str(&src[amp..=after + rel_semi]);
        pos = after + rel_semi + 1;
        continue;
      }
    }
    scratch.push('&');
    pos = amp + 1;
  }
  if preserve_ws {
    out.push_str(scratch);
  } else {
    append_collapsed_ws_keeping_lead(scratch, out);
  }
}

#[inline]
fn fast_entity(ent: &str) -> Option<&'static str> {
  Some(match ent {
    "amp" | "AMP" => "&",
    "lt" | "LT" => "<",
    "gt" | "GT" => ">",
    "quot" | "QUOT" => "\"",
    "apos" => "'",
    "nbsp" => " ",
    "ndash" => "\u{2013}",
    "mdash" => "\u{2014}",
    "lsquo" => "\u{2018}",
    "rsquo" => "\u{2019}",
    "ldquo" => "\u{201C}",
    "rdquo" => "\u{201D}",
    "hellip" => "\u{2026}",
    "copy" | "COPY" => "\u{00A9}",
    "reg" | "REG" => "\u{00AE}",
    "trade" => "\u{2122}",
    "middot" => "\u{00B7}",
    "bull" => "\u{2022}",
    "laquo" => "\u{00AB}",
    "raquo" => "\u{00BB}",
    "times" => "\u{00D7}",
    "minus" => "\u{2212}",
    "plusmn" => "\u{00B1}",
    "deg" => "\u{00B0}",
    "euro" => "\u{20AC}",
    "pound" => "\u{00A3}",
    "yen" => "\u{00A5}",
    "sect" => "\u{00A7}",
    "para" => "\u{00B6}",
    "rarr" => "\u{2192}",
    "larr" => "\u{2190}",
    "ensp" | "emsp" | "thinsp" => " ",
    "shy" => "",
    "zwnj" => "\u{200C}",
    "zwj" => "\u{200D}",
    _ => return None,
  })
}

#[inline]
fn append_collapsed_ws_keeping_lead(src: &str, out: &mut String) {
  append_collapsed_ws_inner(src, str_ends_with_ws(out), out);
}

fn css_decl_visibility(style: &str) -> (bool, bool, bool) {
  let mut hidden = false;
  let mut vis_hidden = false;
  let mut has_transition = false;
  let mut opacity_zero = false;
  let mut fixed = false;
  let mut zero_dim = false;
  let mut overflow_hidden = false;

  for decl in style.split(';') {
    let Some((k, v)) = decl.split_once(':') else {
      continue;
    };
    let key = k.trim();
    let kb = key.as_bytes();
    if kb.is_empty() {
      continue;
    }
    let val = v.split('!').next().unwrap_or(v).trim();
    let vb = val.as_bytes();
    match (kb[0] | 0x20, kb.len()) {
      (b'd', 7) if eq_ci(kb, b"display") && eq_ci(vb, b"none") => {
        hidden = true;
      }
      (b'v', 10)
        if eq_ci(kb, b"visibility") && (eq_ci(vb, b"hidden") || eq_ci(vb, b"collapse")) =>
      {
        vis_hidden = true;
      }
      (b't', 10) if eq_ci(kb, b"transition") => {
        has_transition = true;
      }
      (b'a', 9) if eq_ci(kb, b"animation") => {
        has_transition = true;
      }
      (b'o', 7) if eq_ci(kb, b"opacity") && (val == "0" || val == "0.0" || val == "0%") => {
        opacity_zero = true;
      }
      (b'o', 8) if eq_ci(kb, b"overflow") && eq_ci(vb, b"hidden") => {
        overflow_hidden = true;
      }
      (b'f', 9)
        if eq_ci(kb, b"font-size")
          && (val == "0" || val == "0px" || val == "0em" || val == "0rem" || val == "0pt") =>
      {
        hidden = true;
      }
      (b'c', 4) if eq_ci(kb, b"clip") => {
        let compact: String = val.chars().filter(|c| !c.is_whitespace()).collect();
        if compact.eq_ignore_ascii_case("rect(0,0,0,0)")
          || compact.eq_ignore_ascii_case("rect(0px,0px,0px,0px)")
          || compact.eq_ignore_ascii_case("rect(1px,1px,1px,1px)")
        {
          hidden = true;
        }
      }
      (b'c', 9) if eq_ci(kb, b"clip-path") => {
        let low = val.to_ascii_lowercase();
        if low.starts_with("inset(50%") || low.starts_with("inset(100%") {
          hidden = true;
        }
      }
      (b'p', 8) if eq_ci(kb, b"position") && (eq_ci(vb, b"fixed") || eq_ci(vb, b"sticky")) => {
        fixed = true;
      }
      (b'h', 6) if eq_ci(kb, b"height") && (val == "0" || eq_ci(vb, b"0px")) => {
        zero_dim = true;
      }
      (b'm', 10) if eq_ci(kb, b"max-height") && (val == "0" || eq_ci(vb, b"0px")) => {
        zero_dim = true;
      }
      (b'w', 5) if eq_ci(kb, b"width") && (val == "0" || eq_ci(vb, b"0px")) => {
        zero_dim = true;
      }
      _ => {}
    }
  }
  if vis_hidden && !has_transition {
    hidden = true;
  }
  if zero_dim && overflow_hidden {
    hidden = true;
  }
  (hidden, opacity_zero && !hidden, fixed)
}

fn extract_css_hidden_rules(
  style_buf: &str,
  css_hidden_classes: &mut FxHashSet<u64>,
  css_hidden_ids: &mut FxHashSet<u64>,
) {
  let bytes = style_buf.as_bytes();
  let n = bytes.len();
  let mut i = 0;
  let mut brace_depth = 0i32;
  let mut in_at_rule_block = false;
  let mut at_depth = 0i32;
  let mut sel_start = 0usize;
  let mut responsive_shown_classes: FxHashSet<u64> = FxHashSet::default();
  let mut responsive_shown_ids: FxHashSet<u64> = FxHashSet::default();

  while i < n {
    if i + 1 < n && bytes[i] == b'/' && bytes[i + 1] == b'*' {
      i += 2;
      while i + 1 < n && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
        i += 1;
      }
      i = (i + 2).min(n);
      if brace_depth == 0 {
        sel_start = i;
      }
      continue;
    }
    let b = bytes[i];
    if b == b'@' && brace_depth == 0 {
      let mut j = i + 1;
      while j < n && bytes[j] != b'{' && bytes[j] != b';' {
        j += 1;
      }
      if j < n && bytes[j] == b'{' {
        in_at_rule_block = true;
        brace_depth += 1;
        at_depth = brace_depth;
        i = j + 1;
        sel_start = i;
      } else {
        i = (j + 1).min(n);
        sel_start = i;
      }
      continue;
    }
    if b == b'{' {
      let is_top = !in_at_rule_block && brace_depth == 0;
      let is_at = in_at_rule_block && brace_depth == at_depth;
      if is_top || is_at {
        let sel = style_buf[sel_start..i].trim();
        let body_start = i + 1;
        let mut j = body_start;
        let mut d = 1;
        while j < n && d > 0 {
          if bytes[j] == b'{' {
            d += 1;
          } else if bytes[j] == b'}' {
            d -= 1;
          }
          j += 1;
        }
        let body_end = if d == 0 { j.saturating_sub(1) } else { j };
        let body = &style_buf[body_start..body_end.max(body_start)];
        let (hide_rule, show_rule) = if is_top {
          let hides = css_decl_visibility(body).0;
          (hides, !hides && css_decl_has_shown(body))
        } else {
          (false, css_decl_has_shown(body))
        };
        if hide_rule || show_rule {
          for part in sel.split(',') {
            let p = part.trim();
            let (is_class, tok) = if let Some(cls) = p.strip_prefix('.') {
              (true, cls)
            } else if let Some(id_s) = p.strip_prefix('#') {
              (false, id_s)
            } else {
              continue;
            };
            if !tok.is_empty()
              && tok
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
            {
              let h = fnv1a_bytes(tok.as_bytes());
              if hide_rule {
                if is_class {
                  css_hidden_classes.insert(h);
                } else {
                  css_hidden_ids.insert(h);
                }
              } else if is_top {
                if is_class {
                  css_hidden_classes.remove(&h);
                } else {
                  css_hidden_ids.remove(&h);
                }
              } else if is_class {
                responsive_shown_classes.insert(h);
              } else {
                responsive_shown_ids.insert(h);
              }
            }
          }
        }
        i = j;
        sel_start = i;
        continue;
      } else {
        brace_depth += 1;
      }
    } else if b == b'}' {
      brace_depth = (brace_depth - 1).max(0);
      if in_at_rule_block && brace_depth < at_depth {
        in_at_rule_block = false;
      }
      if brace_depth == 0 {
        sel_start = i + 1;
      }
    }
    i += 1;
  }
  for h in responsive_shown_classes {
    css_hidden_classes.remove(&h);
  }
  for h in responsive_shown_ids {
    css_hidden_ids.remove(&h);
  }
}

fn css_decl_has_shown(style: &str) -> bool {
  for decl in style.split(';') {
    let Some((k, v)) = decl.split_once(':') else {
      continue;
    };
    if k.trim().eq_ignore_ascii_case("display") {
      let val = v.split('!').next().unwrap_or(v).trim();
      if !val.eq_ignore_ascii_case("none") && !val.is_empty() {
        return true;
      }
    }
  }
  false
}

#[inline]
fn prev_non_ws_is_eq(bytes: &[u8], start: usize, quote_pos: usize) -> bool {
  let mut k = quote_pos;
  while k > start {
    k -= 1;
    let b = bytes[k];
    if !matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0x0c) {
      return b == b'=';
    }
  }
  false
}

#[inline]
fn find_tag_end(bytes: &[u8], start: usize) -> Option<usize> {
  let n = bytes.len();
  let mut i = start;
  if i < n && bytes[i] == b'>' {
    return Some(i);
  }
  while i < n {
    let b = bytes[i];
    if b == b'>' {
      return Some(i);
    }
    if (b == b'"' || b == b'\'') && prev_non_ws_is_eq(bytes, start, i) {
      if let Some(q_end) = memchr(b, &bytes[i + 1..]) {
        i = i + 1 + q_end + 1;
      } else {
        return memchr(b'>', &bytes[i + 1..]).map(|r| i + 1 + r);
      }
    } else {
      i += 1;
    }
  }
  None
}

#[derive(Default)]
struct ParsedAttrs<'a> {
  flags: u64,
  class_hash: u64,
  dialog_has_open: bool,
  input_is_hidden: bool,
  input_is_checkbox: bool,
  has_class: bool,
  has_style: bool,
  has_hidden_attr: bool,
  hidden_until_found: bool,
  id_val: &'a str,
}

struct CssCollector<'a> {
  node_id: u32,
  class_tokens: &'a mut Vec<(u32, u64)>,
  id_tokens: &'a mut Vec<(u32, u64)>,
}

#[inline]
fn is_accordion_or_badge_token(b: &[u8]) -> bool {
  if b.len() < 3 || b.len() > 48 {
    return false;
  }
  let mut buf = [0u8; 48];
  for (dst, &src) in buf.iter_mut().zip(b.iter()) {
    *dst = src.to_ascii_lowercase();
  }
  let s = std::str::from_utf8(&buf[..b.len()]).unwrap_or("");
  s.contains("accordion")
    || s.contains("faq")
    || s.contains("disclosure")
    || s.contains("badge")
    || s.contains("pill")
    || s.contains("chip")
    || s.contains("license")
    || s.contains("topic")
}

#[inline]
fn classify_layout_and_badge_classes(val_str: &str) -> u64 {
  let mut flags = 0u64;
  let mut has_edge_pin = false;
  let mut has_high_z = false;
  for tok in val_str.split_ascii_whitespace() {
    let bare = tok.rsplit_once(':').map_or(tok, |(_, r)| r);
    let lb = bare.as_bytes();
    if lb.len() < 3 {
      continue;
    }
    match bare {
      "sticky" | "fixed" | "sticky-top" | "fixed-top" | "fixed-bottom" | "position-sticky"
      | "position-fixed" | "is-sticky" | "is-fixed" => {
        flags |= FLAG_TW_STICKY_FIXED;
      }
      "top-0" | "bottom-0" | "inset-x-0" | "inset-0" => {
        has_edge_pin = true;
      }
      "z-30" | "z-40" | "z-50" => {
        has_high_z = true;
      }
      _ => {
        if bare
          .strip_prefix("z-[")
          .and_then(|s| s.strip_suffix(']'))
          .and_then(|inner| inner.parse::<i32>().ok())
          .is_some_and(|z| z >= 30)
        {
          has_high_z = true;
        }
      }
    }
    if is_accordion_or_badge_token(lb) {
      flags |= FLAG_HAS_BADGE_CLASS;
    }
  }
  if has_edge_pin && has_high_z {
    flags |= FLAG_TW_STICKY_FIXED;
  }
  flags
}

#[inline]
fn is_responsive_show_token(tok: &str) -> bool {
  let bytes = tok.as_bytes();
  if bytes.len() < 6 {
    return false;
  }
  if bytes[0] == b'd' && bytes[1] == b'-' {
    return (tok.starts_with("d-sm-")
      || tok.starts_with("d-md-")
      || tok.starts_with("d-lg-")
      || tok.starts_with("d-xl-")
      || tok.starts_with("d-xxl-"))
      && !tok.ends_with("-none");
  }
  if memchr(b':', bytes).is_none() {
    return false;
  }
  tok.ends_with(":block")
    || tok.ends_with(":flex")
    || tok.ends_with(":grid")
    || tok.ends_with(":inline")
    || tok.ends_with(":inline-block")
    || tok.ends_with(":inline-flex")
    || tok.ends_with(":table")
    || tok.ends_with(":table-cell")
    || tok.ends_with(":table-row")
    || tok.ends_with(":contents")
    || tok.ends_with(":visible")
}

#[derive(Clone, Copy)]
struct ClassCacheEntry<'a> {
  val: &'a str,
  class_hash: u64,
  tw_flags: u64,
  struct_flags: u64,
  has_struct: bool,
}

impl<'a> ClassCacheEntry<'a> {
  const EMPTY: Self = Self {
    val: "",
    class_hash: 0,
    tw_flags: 0,
    struct_flags: 0,
    has_struct: false,
  };
}

fn parse_attrs_zero_alloc<'a>(
  attr_slice: &'a str,
  is_input: bool,
  scan_structural_attrs: bool,
  mut css: Option<CssCollector<'_>>,
  attr_cache: &mut [(&'a str, u64); 128],
  class_cache: &mut [ClassCacheEntry<'a>; 128],
) -> ParsedAttrs<'a> {
  let mut res = ParsedAttrs::default();
  let mut is_tabpanel = false;
  let mut aria_selected_false = false;
  let bytes = attr_slice.as_bytes();
  let n = bytes.len();
  let mut i = 0;

  while i < n {
    while i < n && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
      i += 1;
    }
    if i >= n {
      break;
    }
    let k_start = i;
    while i < n
      && !bytes[i].is_ascii_whitespace()
      && bytes[i] != b'='
      && bytes[i] != b'/'
      && bytes[i] != b'>'
    {
      i += 1;
    }
    if i == k_start {
      i += 1;
      continue;
    }
    let key_bytes = &bytes[k_start..i];
    while i < n && bytes[i].is_ascii_whitespace() {
      i += 1;
    }
    let val_str: &'a str = if i < n && bytes[i] == b'=' {
      i += 1;
      while i < n && bytes[i].is_ascii_whitespace() {
        i += 1;
      }
      if i >= n {
        ""
      } else if bytes[i] == b'"' || bytes[i] == b'\'' {
        let q = bytes[i];
        i += 1;
        let v_start = i;
        if let Some(rel_end) = memchr(q, &bytes[i..]) {
          let v_end = i + rel_end;
          i = v_end + 1;
          &attr_slice[v_start..v_end]
        } else {
          let v = &attr_slice[v_start..n];
          i = n;
          v
        }
      } else {
        let v_start = i;
        while i < n && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
          i += 1;
        }
        &attr_slice[v_start..i]
      }
    } else {
      ""
    };
    let klen = key_bytes.len();
    let k0 = key_bytes[0] | 0x20;
    match (k0, klen) {
      (b'c', 5) if eq_ci(key_bytes, b"class") => {
        let vbytes = val_str.as_bytes();
        let vlen = vbytes.len();
        if css.is_none() && vlen > 0 {
          let h = vlen.wrapping_mul(0x9e37_79b9)
            ^ (usize::from(vbytes[0]) << 1)
            ^ (usize::from(vbytes[vlen >> 1]) << 7)
            ^ (usize::from(vbytes[vlen - 1]) << 13);
          let slot = (h ^ (h >> 7)) & 127;
          let ent = &mut class_cache[slot];
          if ent.val == val_str {
            if ent.class_hash != 0 || !val_str.trim().is_empty() {
              res.has_class = true;
            }
            res.flags |= ent.tw_flags;
            if scan_structural_attrs {
              if !ent.has_struct {
                ent.struct_flags = scan_attr_flags_cached(val_str, attr_cache);
                ent.has_struct = true;
              }
              res.flags |= ent.struct_flags;
            }
            res.class_hash = ent.class_hash;
            continue;
          }
          if !val_str.trim().is_empty() {
            res.has_class = true;
          }
          let mut ch_acc = 0u64;
          let mut tw_flags = 0u64;
          let mut has_tw_hidden = false;
          let mut has_tw_resp_show = false;
          for tok in val_str.split_ascii_whitespace() {
            let th = fnv1a_bytes(tok.as_bytes());
            ch_acc = ch_acc.wrapping_add(th.rotate_left(7));
            match tok {
              "katex-html" | "mjx-assistive-mml" | "MJX_Assistive_MathML" => {
                tw_flags |= FLAG_KATEX_VISUAL;
              }
              "sr-only" | "visually-hidden" | "screen-reader-text" | "a11y-hidden" | "u-hidden"
              | "is-hidden" => {
                tw_flags |= FLAG_CSS_CLASS_HIDDEN;
              }
              "hidden" | "d-none" => {
                has_tw_hidden = true;
              }
              _ => {
                if is_responsive_show_token(tok) {
                  has_tw_resp_show = true;
                }
              }
            }
          }
          tw_flags |= classify_layout_and_badge_classes(val_str);
          if has_tw_hidden && !has_tw_resp_show {
            tw_flags |= FLAG_CSS_CLASS_HIDDEN;
          }
          let struct_flags = if scan_structural_attrs {
            scan_attr_flags_cached(val_str, attr_cache)
          } else {
            0
          };
          *ent = ClassCacheEntry {
            val: val_str,
            class_hash: ch_acc,
            tw_flags,
            struct_flags,
            has_struct: scan_structural_attrs,
          };
          res.flags |= tw_flags | struct_flags;
          res.class_hash = ch_acc;
        } else {
          if !val_str.trim().is_empty() {
            res.has_class = true;
          }
          let mut ch_acc = 0u64;
          let mut has_tw_hidden = false;
          let mut has_tw_resp_show = false;
          let tok_start = css.as_ref().map_or(0, |c| c.class_tokens.len());
          for tok in val_str.split_ascii_whitespace() {
            let h = fnv1a_bytes(tok.as_bytes());
            ch_acc = ch_acc.wrapping_add(h.rotate_left(7));
            if let Some(c) = css.as_mut() {
              c.class_tokens.push((c.node_id, h));
            }
            match tok {
              "katex-html" | "mjx-assistive-mml" | "MJX_Assistive_MathML" => {
                res.flags |= FLAG_KATEX_VISUAL;
              }
              "sr-only" | "visually-hidden" | "screen-reader-text" | "a11y-hidden" | "u-hidden"
              | "is-hidden" => {
                res.flags |= FLAG_CSS_CLASS_HIDDEN;
              }
              "hidden" | "d-none" => {
                has_tw_hidden = true;
              }
              _ => {
                if is_responsive_show_token(tok) {
                  has_tw_resp_show = true;
                }
              }
            }
          }
          res.flags |= classify_layout_and_badge_classes(val_str);
          if has_tw_hidden {
            if !has_tw_resp_show {
              res.flags |= FLAG_CSS_CLASS_HIDDEN;
            } else if let Some(c) = css.as_mut() {
              let h_hidden = fnv1a_bytes(b"hidden");
              let h_dnone = fnv1a_bytes(b"d-none");
              let mut k = tok_start;
              while k < c.class_tokens.len() {
                if c.class_tokens[k].1 == h_hidden || c.class_tokens[k].1 == h_dnone {
                  c.class_tokens.swap_remove(k);
                } else {
                  k += 1;
                }
              }
            }
          }
          if scan_structural_attrs {
            res.flags |= scan_attr_flags_cached(val_str, attr_cache);
          }
          res.class_hash = ch_acc;
        }
      }
      (b'i', 2) if eq_ci(key_bytes, b"id") => {
        let tr = val_str.trim();
        if !tr.is_empty() {
          res.id_val = tr;
          if scan_structural_attrs {
            res.flags |= scan_attr_flags_cached(tr, attr_cache);
          }
          if let Some(c) = css.as_mut() {
            c.id_tokens.push((c.node_id, fnv1a_bytes(tr.as_bytes())));
          }
        }
      }
      (b'h', 4) if eq_ci(key_bytes, b"href") => {
        let href = val_str.trim();
        if !href.is_empty() {
          res.flags |= FLAG_HAS_HREF;
          if is_fragment_href(href) {
            res.flags |= FLAG_FRAGMENT_HREF;
          }
        }
      }
      (b'h', 6) if eq_ci(key_bytes, b"hidden") => {
        res.has_hidden_attr = true;
        if eq_ci(val_str.trim().as_bytes(), b"until-found") {
          res.hidden_until_found = true;
        }
      }
      (b'i', 5) if eq_ci(key_bytes, b"inert") => {
        res.flags |= FLAG_HIDDEN_ATTR;
      }
      (b'o', 4) if eq_ci(key_bytes, b"open") => {
        res.dialog_has_open = true;
      }
      (b's', 5) if eq_ci(key_bytes, b"style") => {
        if !val_str.trim().is_empty() {
          res.has_style = true;
        }
        let (is_hid, is_op0, is_fix) = css_decl_visibility(val_str);
        if is_hid {
          res.flags |= FLAG_STYLE_HIDDEN;
        }
        if is_op0 {
          res.flags |= FLAG_STYLE_OPACITY_ZERO;
        }
        if is_fix {
          res.flags |= FLAG_STYLE_FIXED;
        }
      }
      (b'r', 4) if eq_ci(key_bytes, b"role") => {
        let r = val_str.trim();
        let rb = r.as_bytes();
        if !rb.is_empty() {
          match (rb[0] | 0x20, rb.len()) {
            (b'm', 4) if eq_ci(rb, b"main") => res.flags |= FLAG_ARIA_MAIN,
            (b'm', 4) if eq_ci(rb, b"menu") => res.flags |= FLAG_ARIA_NAV,
            (b'm', 7) if eq_ci(rb, b"menubar") => res.flags |= FLAG_ARIA_NAV,
            (b'a', 7) if eq_ci(rb, b"article") => res.flags |= FLAG_ARIA_ARTICLE,
            (b'a', 11) if eq_ci(rb, b"alertdialog") => res.flags |= FLAG_ARIA_DIALOG,
            (b'n', 10) if eq_ci(rb, b"navigation") => res.flags |= FLAG_ARIA_NAV,
            (b'n', 4) if eq_ci(rb, b"none") => res.flags |= FLAG_ROLE_PRESENTATION,
            (b'b', 6) if eq_ci(rb, b"banner") => res.flags |= FLAG_ARIA_BANNER,
            (b'c', 11) if eq_ci(rb, b"contentinfo") => {
              res.flags |= FLAG_ARIA_CONTENTINFO;
            }
            (b'c', 13) if eq_ci(rb, b"complementary") => {
              res.flags |= FLAG_ARIA_COMPLEMENTARY;
            }
            (b'd', 6) if eq_ci(rb, b"dialog") => res.flags |= FLAG_ARIA_DIALOG,
            (b's', 6) if eq_ci(rb, b"search") || eq_ci(rb, b"status") => {
              res.flags |= FLAG_ARIA_SEARCH_STATUS;
            }
            (b't', 7) if eq_ci(rb, b"toolbar") => {
              res.flags |= FLAG_ARIA_SEARCH_STATUS;
            }
            (b't', 7) if eq_ci(rb, b"tablist") => res.flags |= FLAG_ARIA_TABLIST,
            (b't', 8) if eq_ci(rb, b"tabpanel") => is_tabpanel = true,
            (b'p', 12) if eq_ci(rb, b"presentation") => {
              res.flags |= FLAG_ROLE_PRESENTATION;
            }
            _ => {}
          }
        }
      }
      (b'r', 3) if eq_ci(key_bytes, b"rel") => {
        for tok in val_str.split_ascii_whitespace() {
          let tb = tok.as_bytes();
          if eq_ci(tb, b"bookmark") {
            res.flags |= FLAG_REL_BOOKMARK;
          } else if eq_ci(tb, b"nofollow") {
            res.flags |= FLAG_REL_NOFOLLOW;
          }
        }
      }
      (b'a', 11) if eq_ci(key_bytes, b"aria-hidden") => {
        if eq_ci(val_str.trim().as_bytes(), b"true") {
          res.flags |= FLAG_ARIA_HIDDEN;
        }
      }
      (b'a', 10) if eq_ci(key_bytes, b"aria-modal") => {
        if eq_ci(val_str.trim().as_bytes(), b"true") {
          res.flags |= FLAG_ARIA_MODAL;
        }
      }
      (b'a', 13) if eq_ci(key_bytes, b"aria-haspopup") => {
        if !eq_ci(val_str.trim().as_bytes(), b"false") {
          res.flags |= FLAG_ARIA_POPUP_EXP;
        }
      }
      (b'a', 13) if eq_ci(key_bytes, b"aria-expanded") => {
        res.flags |= FLAG_ARIA_POPUP_EXP | FLAG_IS_BUTTON_ACCORDION_BADGE;
      }
      (b'a', 13) if eq_ci(key_bytes, b"aria-controls") => {
        res.flags |= FLAG_IS_BUTTON_ACCORDION_BADGE;
      }
      (b'd', _)
        if key_bytes.len() >= 8
          && (eq_ci(key_bytes, b"data-license")
            || eq_ci(key_bytes, b"data-meta")
            || eq_ci(key_bytes, b"data-tag")
            || eq_ci(key_bytes, b"data-value")
            || eq_ci(key_bytes, b"data-badge")) =>
      {
        res.flags |= FLAG_IS_BUTTON_ACCORDION_BADGE;
      }
      (b'a', 13) if eq_ci(key_bytes, b"aria-selected") => {
        if eq_ci(val_str.trim().as_bytes(), b"false") {
          aria_selected_false = true;
        }
      }
      (b'd', 14) if eq_ci(key_bytes, b"data-nosnippet") => {
        res.flags |= FLAG_DATA_NOSNIPPET;
      }
      (b'i', 8) if eq_ci(key_bytes, b"itemprop") => {
        if val_str.eq_ignore_ascii_case("articleBody")
          || val_str.eq_ignore_ascii_case("mainEntityOfPage")
        {
          res.flags |= FLAG_ITEMPROP_BODY;
        }
      }
      (b't', 4) if is_input && eq_ci(key_bytes, b"type") => {
        let vb = val_str.as_bytes();
        if eq_ci(vb, b"hidden") {
          res.input_is_hidden = true;
        } else if eq_ci(vb, b"checkbox") || eq_ci(vb, b"radio") {
          res.input_is_checkbox = true;
        }
      }

      _ => {}
    }
  }
  if is_tabpanel {
    res.flags &= !FLAG_ARIA_HIDDEN;
    if aria_selected_false {
      res.flags |= FLAG_COLLAPSED_TAB;
    }
  }
  if (res.flags & FLAG_ATTR_SIDEBAR_LAYOUT_MOD) != 0
    && (res.flags & (FLAG_ATTR_MODAL_COOKIE | FLAG_ATTR_CAROUSEL_RECIRC | FLAG_ATTR_FOOTER_HARD))
      == 0
  {
    res.flags &= !FLAG_ATTR_SIDEBAR_RELATED;
  }
  res
}

struct ArenaBuilder {
  nodes: Vec<Node>,
  text_buf: String,
  entity_scratch: String,
  open_stack: Vec<u32>,
  pre_depth: u32,
}

impl ArenaBuilder {
  fn new(html_len: usize) -> Self {
    let cap_nodes = (html_len / 96).clamp(64, 65_536);
    let cap_text = (html_len / 8).clamp(1024, 512 * 1024);
    let mut nodes = Vec::with_capacity(cap_nodes);
    nodes.push(Node::new(
      TagId::Root,
      0,
      NO_NODE,
      0,
      0,
      0,
      0,
      html_len as u32,
    ));
    Self {
      nodes,
      text_buf: String::with_capacity(cap_text),
      entity_scratch: String::with_capacity(256),
      open_stack: vec![0],
      pre_depth: 0,
    }
  }

  #[inline]
  fn current_parent(&self) -> u32 {
    *self.open_stack.last().unwrap_or(&0)
  }

  #[inline]
  fn append_child(&mut self, parent: u32, child: u32) {
    let last = self.nodes[parent as usize].last_child;
    if last == NO_NODE {
      self.nodes[parent as usize].first_child = child;
      self.nodes[parent as usize].last_child = child;
    } else {
      self.nodes[last as usize].next_sibling = child;
      self.nodes[parent as usize].last_child = child;
    }
  }

  fn close_stack_implicit(&mut self, new_len: usize, end_pos: usize) {
    let mut pre_dec = 0u32;
    let end_u32 = end_pos as u32;
    for &p in &self.open_stack[new_len..] {
      let node = &mut self.nodes[p as usize];
      node.span_end = end_u32;
      if node.tag == TagId::Pre {
        pre_dec += 1;
      }
    }
    self.pre_depth = self.pre_depth.saturating_sub(pre_dec);
    self.open_stack.truncate(new_len);
  }

  fn close_stack_explicit(&mut self, idx: usize, lt: usize, after_gt: usize) {
    let mut pre_dec = 0u32;
    let matched = self.open_stack[idx];
    let mnode = &mut self.nodes[matched as usize];
    mnode.span_end = after_gt as u32;
    if mnode.tag == TagId::Pre {
      pre_dec += 1;
    }
    let lt_u32 = lt as u32;
    for &p in &self.open_stack[idx + 1..] {
      let node = &mut self.nodes[p as usize];
      node.span_end = lt_u32;
      if node.tag == TagId::Pre {
        pre_dec += 1;
      }
    }
    self.pre_depth = self.pre_depth.saturating_sub(pre_dec);
    self.open_stack.truncate(idx);
  }

  fn close_until(
    &mut self,
    should_close: impl Fn(TagId) -> bool,
    stop: impl Fn(TagId) -> bool,
    lt: usize,
  ) {
    for i in (1..self.open_stack.len()).rev() {
      let t = self.nodes[self.open_stack[i] as usize].tag;
      if should_close(t) {
        self.close_stack_implicit(i, lt);
        break;
      }
      if stop(t) {
        break;
      }
    }
  }

  fn auto_close_before(&mut self, tag: TagId, lt: usize) {
    match tag {
      TagId::P
      | TagId::Div
      | TagId::H1
      | TagId::H2
      | TagId::H3
      | TagId::H4
      | TagId::H5
      | TagId::H6
      | TagId::Ul
      | TagId::Ol
      | TagId::Dl
      | TagId::Table
      | TagId::Pre
      | TagId::Blockquote
      | TagId::Form
      | TagId::Fieldset
      | TagId::Section
      | TagId::Article
      | TagId::Aside
      | TagId::Nav
      | TagId::Header
      | TagId::Footer
      | TagId::Main
      | TagId::Figure
      | TagId::Address
      | TagId::Details => self.close_until(
        |t| t == TagId::P,
        |t| {
          matches!(
            t,
            TagId::Div
              | TagId::Td
              | TagId::Th
              | TagId::Li
              | TagId::Section
              | TagId::Article
              | TagId::Body
              | TagId::Main
              | TagId::Table
          )
        },
        lt,
      ),
      TagId::Li => self.close_until(
        |t| t == TagId::Li,
        |t| matches!(t, TagId::Ul | TagId::Ol | TagId::Table | TagId::Body),
        lt,
      ),
      TagId::Dt | TagId::Dd => self.close_until(
        |t| matches!(t, TagId::Dt | TagId::Dd),
        |t| matches!(t, TagId::Dl | TagId::Body),
        lt,
      ),
      TagId::Td | TagId::Th => self.close_until(
        |t| matches!(t, TagId::Td | TagId::Th),
        |t| matches!(t, TagId::Tr | TagId::Table | TagId::Body),
        lt,
      ),
      TagId::Tr => self.close_until(
        |t| t == TagId::Tr,
        |t| {
          matches!(
            t,
            TagId::Table | TagId::Thead | TagId::Tbody | TagId::Tfoot | TagId::Body
          )
        },
        lt,
      ),
      TagId::Thead | TagId::Tbody | TagId::Tfoot => self.close_until(
        |t| matches!(t, TagId::Thead | TagId::Tbody | TagId::Tfoot),
        |t| matches!(t, TagId::Table | TagId::Body),
        lt,
      ),
      _ => {}
    }
  }

  fn push_text(&mut self, s: &str, raw_start: usize, raw_end: usize) {
    if self.text_buf.len() >= MAX_TEXT_BYTES || self.nodes.len() >= MAX_NODES {
      return;
    }
    let remaining = MAX_TEXT_BYTES - self.text_buf.len();
    let s = if s.len() > remaining {
      &s[..s.floor_char_boundary(remaining)]
    } else {
      s
    };
    let preserve = self.pre_depth > 0;
    if !preserve && s.bytes().all(|b| b.is_ascii_whitespace()) {
      let parent = self.current_parent();
      let last = self.nodes[parent as usize].last_child;
      if last != NO_NODE
        && self.nodes[last as usize].tag == TagId::Text
        && self.nodes[last as usize].span_end == raw_start as u32
      {
        let start = self.nodes[last as usize].text_start as usize;
        let len = self.nodes[last as usize].text_len as usize;
        if len > 0
          && !self.text_buf[start..start + len].ends_with(' ')
          && start + len == self.text_buf.len()
        {
          self.text_buf.push(' ');
          self.nodes[last as usize].text_len += 1;
          self.nodes[last as usize].span_end = raw_end as u32;
        }
      }
      return;
    }

    let parent = self.current_parent();
    let last = self.nodes[parent as usize].last_child;
    if last != NO_NODE
      && self.nodes[last as usize].tag == TagId::Text
      && self.nodes[last as usize].span_end == raw_start as u32
    {
      let start = self.nodes[last as usize].text_start as usize;
      let len = self.nodes[last as usize].text_len as usize;
      if start + len == self.text_buf.len() {
        let before = self.text_buf.len();
        decode_entities_into(s, preserve, &mut self.entity_scratch, &mut self.text_buf);
        let added = self.text_buf.len() - before;
        self.nodes[last as usize].text_len += added as u32;
        self.nodes[last as usize].span_end = raw_end as u32;
        return;
      }
    }

    let start = self.text_buf.len() as u32;
    decode_entities_into(s, preserve, &mut self.entity_scratch, &mut self.text_buf);
    let len = (self.text_buf.len() as u32) - start;
    if len == 0 {
      return;
    }
    let depth = (self.open_stack.len()).min(u16::MAX as usize) as u16;
    let flags = if preserve { FLAG_PRESERVE_WS } else { 0 };
    let id = self.nodes.len() as u32;
    let mut node = Node::new(
      TagId::Text,
      0,
      parent,
      depth,
      flags,
      0,
      raw_start as u32,
      raw_end as u32,
    );
    node.text_start = start;
    node.text_len = len;
    self.nodes.push(node);
    self.append_child(parent, id);
  }
}

pub fn parse_html(html: &str) -> ArenaDom {
  let bytes = html.as_bytes();
  let n = bytes.len();
  if n > u32::MAX as usize {
    return ArenaDom {
      nodes: Vec::new(),
      text_buf: String::new(),
      raw_strip_spans: Vec::new(),
    };
  }
  let mut b = ArenaBuilder::new(n);
  let mut raw_strip_spans: Vec<(u32, u32)> = Vec::new();
  let mut css_hidden_classes: FxHashSet<u64> = FxHashSet::default();
  let mut css_hidden_ids: FxHashSet<u64> = FxHashSet::default();
  let mut node_class_tokens: Vec<(u32, u64)> = Vec::new();
  let mut node_id_tokens: Vec<(u32, u64)> = Vec::new();
  let mut attr_cache: [(&str, u64); 128] = [("", 0); 128];
  let mut class_cache: [ClassCacheEntry<'_>; 128] = [ClassCacheEntry::EMPTY; 128];

  let has_body_style = find_tag_open_ci(bytes, b"body")
    .is_some_and(|bi| find_tag_open_ci(&bytes[bi..], b"style").is_some());
  let mut pos = 0usize;
  let mut in_head = false;
  let mut skip_depth = 0u32;
  let mut missing_close_mask: u16 = 0;

  while pos < n {
    let Some(rel_lt) = memchr(b'<', &bytes[pos..]) else {
      if skip_depth == 0 && !in_head {
        b.push_text(&html[pos..], pos, n);
      }
      break;
    };
    let lt = pos + rel_lt;
    if lt > pos && skip_depth == 0 && !in_head {
      b.push_text(&html[pos..lt], pos, lt);
    }

    if lt + 1 >= n {
      break;
    }
    let next_b = bytes[lt + 1];

    if next_b == b'!' {
      if lt + 4 <= n && &bytes[lt..lt + 4] == b"<!--" {
        if bytes.get(lt + 4) == Some(&b'>') {
          pos = lt + 5;
          continue;
        }
        if bytes.get(lt + 4..lt + 6) == Some(b"->") {
          pos = lt + 6;
          continue;
        }
        if let Some(end_c) = memmem::find(&bytes[lt + 4..], b"-->") {
          pos = lt + 4 + end_c + 3;
          continue;
        } else {
          break;
        }
      }
      if let Some(rel_gt) = memchr(b'>', &bytes[lt + 2..]) {
        pos = lt + 2 + rel_gt + 1;
        continue;
      } else {
        break;
      }
    }
    if next_b == b'?' {
      if let Some(rel_gt) = memchr(b'>', &bytes[lt + 2..]) {
        pos = lt + 2 + rel_gt + 1;
        continue;
      } else {
        break;
      }
    }
    if next_b == b'/' {
      let t_start = lt + 2;
      let mut t_end = t_start;
      while t_end < n && TAG_NAME_LUT[bytes[t_end] as usize] {
        t_end += 1;
      }
      let gt = match memchr(b'>', &bytes[t_end..]) {
        Some(r) => t_end + r,
        None => break,
      };
      pos = gt + 1;
      let mut lbuf = [0u8; 16];
      let tlow = lower_tag_14(&bytes[t_start..t_end], &mut lbuf);

      if skip_depth > 0 {
        if is_nested_skip_tag_lower(tlow) {
          skip_depth -= 1;
        }
        continue;
      }
      if tlow == b"head" {
        in_head = false;
        continue;
      }
      if in_head || is_void_tag_lower(tlow) {
        continue;
      }
      let tag_id = TagId::from_lower_bytes(tlow);
      let close_hash = if tag_id == TagId::Other {
        fnv1a_lower_u32(&bytes[t_start..t_end])
      } else {
        0
      };
      let limit = b.open_stack.len().saturating_sub(24).max(1);
      for i in (limit..b.open_stack.len()).rev() {
        let candidate = &b.nodes[b.open_stack[i] as usize];
        if candidate.tag == tag_id && (tag_id != TagId::Other || candidate.tag_hash == close_hash) {
          b.close_stack_explicit(i, lt, gt + 1);
          break;
        }
      }
      continue;
    }
    if !next_b.is_ascii_alphabetic() {
      if skip_depth == 0 && !in_head {
        b.push_text("<", lt, lt + 1);
      }
      pos = lt + 1;
      continue;
    }

    let t_start = lt + 1;
    let mut t_end = t_start + 1;
    while t_end < n && TAG_NAME_LUT[bytes[t_end] as usize] {
      t_end += 1;
    }
    let Some(gt) = find_tag_end(bytes, t_end) else {
      break;
    };
    let is_self_closing = gt > t_end
      && bytes[gt - 1] == b'/'
      && (gt - 1 == t_end
        || bytes[gt - 2].is_ascii_whitespace()
        || bytes[gt - 2] == b'"'
        || bytes[gt - 2] == b'\'');
    let attr_end = if is_self_closing { gt - 1 } else { gt };
    let mut lbuf = [0u8; 16];
    let tlow = lower_tag_14(&bytes[t_start..t_end], &mut lbuf);
    pos = gt + 1;

    if let Some((cpat, bit)) = (skip_depth == 0)
      .then(|| raw_close_pattern_lower(tlow))
      .flatten()
    {
      let is_script_or_style = cpat == b"</script" || cpat == b"</style";
      if !is_script_or_style && is_self_closing {
        continue;
      }
      if (missing_close_mask & bit) == 0 {
        let body_start = pos;
        if let Some(rel_end) = find_raw_close_tag(&bytes[body_start..], cpat) {
          let body_end = body_start + rel_end;
          if cpat == b"</style" && body_end - body_start <= 512 * 1024 {
            let sbytes = &bytes[body_start..body_end];
            if memmem::find(sbytes, b"none").is_some()
              || memmem::find(sbytes, b"hidden").is_some()
              || memmem::find(sbytes, b"NONE").is_some()
            {
              extract_css_hidden_rules(
                &html[body_start..body_end],
                &mut css_hidden_classes,
                &mut css_hidden_ids,
              );
            }
          }
          let after_c = body_end + cpat.len();
          pos = match memchr(b'>', &bytes[after_c..]) {
            Some(r) => after_c + r + 1,
            None => n,
          };
          if is_script_or_style {
            raw_strip_spans.push((lt as u32, pos as u32));
          }
        } else {
          missing_close_mask |= bit;
          if is_script_or_style {
            raw_strip_spans.push((lt as u32, n as u32));
            break;
          }
        }
      }
      continue;
    }

    if skip_depth > 0 {
      if !is_self_closing && !is_void_tag_lower(tlow) && is_nested_skip_tag_lower(tlow) {
        skip_depth += 1;
      }
      continue;
    }

    if is_nested_skip_tag_lower(tlow) {
      if !is_self_closing && !is_void_tag_lower(tlow) {
        skip_depth += 1;
      }
      continue;
    }

    if tlow == b"head" {
      if !is_self_closing {
        in_head = true;
      }
      continue;
    }
    if tlow == b"body" {
      in_head = false;
    }
    if tlow == b"title" {
      const TITLE_BIT: u16 = 1 << 11;
      if !is_self_closing && (missing_close_mask & TITLE_BIT) == 0 {
        if let Some(rel_end) = find_raw_close_tag(&bytes[pos..], b"</title") {
          let after_c = pos + rel_end + 7;
          pos = match memchr(b'>', &bytes[after_c..]) {
            Some(r) => after_c + r + 1,
            None => n,
          };
        } else {
          missing_close_mask |= TITLE_BIT;
        }
      }
      continue;
    }
    if in_head {
      if is_head_metadata_tag_lower(tlow) {
        continue;
      }
      in_head = false;
    }
    if is_void_tag_lower(tlow) {
      let parent = b.current_parent();
      if tlow == b"br" {
        if b.pre_depth > 0 {
          b.push_text("\n", lt, gt + 1);
        } else {
          b.push_text(" ", lt, gt + 1);
        }
      } else if tlow == b"img" {
        b.nodes[parent as usize].sub_img_count =
          b.nodes[parent as usize].sub_img_count.saturating_add(1);
      } else if tlow == b"input" {
        let pa = parse_attrs_zero_alloc(
          &html[t_end..attr_end],
          true,
          false,
          None,
          &mut attr_cache,
          &mut class_cache,
        );
        if !pa.input_is_hidden {
          b.nodes[parent as usize].sub_form_ctrl_count = b.nodes[parent as usize]
            .sub_form_ctrl_count
            .saturating_add(1);
          b.nodes[parent as usize].flags |= FLAG_HAS_FORM_INPUT;
          if pa.input_is_checkbox {
            b.nodes[parent as usize].flags |= FLAG_HAS_CHECKBOX;
          }
        }
      }
      continue;
    }

    if b.nodes.len() >= MAX_NODES {
      continue;
    }

    let tag_id = TagId::from_lower_bytes(tlow);
    b.auto_close_before(tag_id, lt);

    let id = b.nodes.len() as u32;
    let collect_css =
      has_body_style || !css_hidden_classes.is_empty() || !css_hidden_ids.is_empty();
    let scan_struct = !matches!(
      tag_id,
      TagId::Html | TagId::Body | TagId::Pre | TagId::Code | TagId::Time | TagId::Math
    );
    let pa = if attr_end > t_end {
      let css = collect_css.then_some(CssCollector {
        node_id: id,
        class_tokens: &mut node_class_tokens,
        id_tokens: &mut node_id_tokens,
      });
      parse_attrs_zero_alloc(
        &html[t_end..attr_end],
        false,
        scan_struct,
        css,
        &mut attr_cache,
        &mut class_cache,
      )
    } else {
      ParsedAttrs::default()
    };

    let mut flags = pa.flags;
    if pa.has_hidden_attr && !pa.hidden_until_found {
      let is_react_ssr = tag_id == TagId::Div
        && (pa.id_val.starts_with("S:")
          || pa.id_val.starts_with("B:")
          || pa.id_val.starts_with("P:"));
      if !is_react_ssr {
        flags |= FLAG_HIDDEN_ATTR;
      }
    }
    if matches!(tag_id, TagId::Html | TagId::Body) {
      flags &= !(FLAG_CSS_CLASS_HIDDEN
        | FLAG_ATTR_SIDEBAR_RELATED
        | FLAG_ATTR_FOOTER_HARD
        | FLAG_ATTR_MODAL_COOKIE
        | FLAG_ATTR_CAROUSEL_RECIRC);
    }
    if tag_id == TagId::Dialog && !pa.dialog_has_open {
      flags |= FLAG_CLOSED_DIALOG;
    }

    let parent = b.current_parent();
    let depth = (b.open_stack.len()).min(u16::MAX as usize) as u16;
    let tag_hash = if tag_id == TagId::Other {
      fnv1a_lower_u32(&bytes[t_start..t_end])
    } else {
      0
    };
    b.nodes.push(Node::new(
      tag_id,
      tag_hash,
      parent,
      depth,
      flags,
      pa.class_hash,
      lt as u32,
      (gt + 1) as u32,
    ));
    b.append_child(parent, id);

    if !is_self_closing && b.open_stack.len() < MAX_DEPTH {
      b.open_stack.push(id);
      if tag_id == TagId::Pre {
        b.pre_depth += 1;
      }
    }
  }

  b.close_stack_implicit(1, n);

  for (hidden_set, tokens) in [
    (&css_hidden_classes, &node_class_tokens),
    (&css_hidden_ids, &node_id_tokens),
  ] {
    if !hidden_set.is_empty() {
      for &(nid, h) in tokens {
        if hidden_set.contains(&h)
          && !matches!(b.nodes[nid as usize].tag, TagId::Html | TagId::Body)
        {
          b.nodes[nid as usize].flags |= FLAG_CSS_CLASS_HIDDEN;
        }
      }
    }
  }

  let mut dom = ArenaDom {
    nodes: b.nodes,
    text_buf: b.text_buf,
    raw_strip_spans,
  };
  compute_subtree_stats(&mut dom);
  dom
}

#[derive(Default, Clone, Copy)]
pub(super) struct TextStats {
  pub chars: u32,
  pub words: u32,
  pub digits: u32,
  pub punct: u32,
  pub sent_punct: u16,
  pub upper: u32,
  pub non_ascii: u32,
  pub sep_chars: u16,
  pub copy_sym: u8,
}

const ASCII_STAT_WS: u8 = 0;
const ASCII_STAT_OTHER: u8 = 1;
const ASCII_STAT_DIGIT: u8 = 2;
const ASCII_STAT_UPPER: u8 = 3;
const ASCII_STAT_SENT: u8 = 4;
const ASCII_STAT_PIPE: u8 = 5;
const ASCII_STAT_PUNCT: u8 = 6;

const ASCII_STAT_LUT: [u8; 128] = {
  let mut t = [ASCII_STAT_OTHER; 128];
  let mut i = 0usize;
  while i < 128 {
    let b = i as u8;
    t[i] = if b.is_ascii_whitespace() {
      ASCII_STAT_WS
    } else if b.is_ascii_digit() {
      ASCII_STAT_DIGIT
    } else if b.is_ascii_uppercase() {
      ASCII_STAT_UPPER
    } else if b == b'.' || b == b'!' || b == b'?' {
      ASCII_STAT_SENT
    } else if b == b'|' {
      ASCII_STAT_PIPE
    } else if b.is_ascii_punctuation() {
      ASCII_STAT_PUNCT
    } else {
      ASCII_STAT_OTHER
    };
    i += 1;
  }
  t
};

pub(super) fn count_text_stats(txt: &str) -> TextStats {
  let mut st = TextStats::default();
  let mut in_word = false;
  let bytes = txt.as_bytes();
  let n = bytes.len();
  let mut i = 0usize;
  while i < n {
    let b = bytes[i];
    if b < 0x80 {
      let cls = ASCII_STAT_LUT[usize::from(b)];
      i += 1;
      if cls == ASCII_STAT_WS {
        in_word = false;
        continue;
      }
      st.chars += 1;
      st.words += u32::from(!in_word);
      in_word = true;
      match cls {
        ASCII_STAT_DIGIT => st.digits += 1,
        ASCII_STAT_UPPER => st.upper += 1,
        ASCII_STAT_SENT => {
          st.sent_punct = st.sent_punct.saturating_add(1);
          st.punct += 1;
        }
        ASCII_STAT_PIPE => {
          st.sep_chars = st.sep_chars.saturating_add(1);
          st.punct += 1;
        }
        ASCII_STAT_PUNCT => st.punct += 1,
        _ => {}
      }
    } else {
      let Some(ch) = txt[i..].chars().next() else {
        break;
      };
      i += ch.len_utf8();
      if ch.is_whitespace() {
        in_word = false;
        continue;
      }
      st.chars += 1;
      st.non_ascii += 1;
      if matches!(ch as u32, 0x3040..=0x9FFF | 0xAC00..=0xD7AF | 0xF900..=0xFAFF) {
        st.words += 1;
        in_word = false;
      } else if !in_word {
        st.words += 1;
        in_word = true;
      }
      if matches!(ch, '。' | '！' | '？' | '؛' | '।') {
        st.sent_punct = st.sent_punct.saturating_add(1);
        st.punct += 1;
      } else if matches!(ch, '•' | '·' | '»' | '›' | '«' | '‹' | '▸' | '►') {
        st.sep_chars = st.sep_chars.saturating_add(1);
        st.punct += 1;
      } else if matches!(ch, '©' | '®' | '™') {
        st.copy_sym = 1;
        st.punct += 1;
      }
    }
  }
  st
}

fn is_fragment_href(href: &str) -> bool {
  let b = href.as_bytes();
  b.first() == Some(&b'#')
    || (b.len() >= 5 && b[..5] == *b"&#35;")
    || (b.len() >= 6 && b[..2] == *b"&#" && b[2].eq_ignore_ascii_case(&b'x') && b[3..6] == *b"23;")
    || (b.len() >= 5 && eq_ci(&b[..5], b"&num;"))
}

pub(crate) fn has_heading_ancestor(dom: &ArenaDom, id: u32) -> bool {
  let mut cur = dom.nodes[id as usize].parent;
  while cur != NO_NODE {
    let p = &dom.nodes[cur as usize];
    if p.tag.is_heading() {
      return true;
    }
    if p.tag.is_block() {
      return false;
    }
    cur = p.parent;
  }
  false
}

fn compute_subtree_stats(dom: &mut ArenaDom) {
  let n = dom.nodes.len();
  for id in (0..n).rev() {
    let tag = dom.nodes[id].tag;
    if tag == TagId::Text {
      let start = dom.nodes[id].text_start as usize;
      let len = dom.nodes[id].text_len as usize;
      let st = count_text_stats(&dom.text_buf[start..start + len]);
      let node = &mut dom.nodes[id];
      node.sub_chars = st.chars;
      node.sub_words = st.words;
      node.sub_digits = st.digits;
      node.sub_punct = st.punct;
      node.sub_sent_punct = st.sent_punct;
      node.sub_upper = st.upper;
      node.sub_non_ascii = st.non_ascii;
      node.sub_sep_chars = st.sep_chars;
      node.sub_copy_sym = st.copy_sym;
      node.struct_sig = tag as u64;
    } else if dom.nodes[id].first_child == NO_NODE {
      let is_heading_fragment = tag == TagId::A
        && (dom.nodes[id].flags & FLAG_FRAGMENT_HREF) != 0
        && has_heading_ancestor(dom, id as u32);
      let node = &mut dom.nodes[id];
      node.sub_p_count = u16::from(tag == TagId::P);
      node.sub_h1_count = u16::from(tag == TagId::H1);
      node.sub_heading_count = u16::from(tag.is_heading());
      node.sub_table_count = u16::from(tag == TagId::Table);
      node.sub_code_count = u16::from(matches!(tag, TagId::Pre | TagId::Code));
      node.sub_li_count = u16::from(tag == TagId::Li);
      node.sub_form_ctrl_count = node
        .sub_form_ctrl_count
        .saturating_add(u16::from(matches!(tag, TagId::Button | TagId::Label)));
      if tag == TagId::A && (node.flags & FLAG_HAS_HREF) != 0 && !is_heading_fragment {
        node.sub_link_count = 1;
      }
      if tag == TagId::Time {
        node.flags |= FLAG_HAS_TIME;
      }
      if tag == TagId::A && (node.flags & FLAG_HAS_HREF) != 0 {
        if (node.flags & FLAG_FRAGMENT_HREF) != 0 {
          node.flags |= FLAG_SUB_FRAG_LINK;
        } else {
          node.flags |= FLAG_SUB_NON_FRAG_LINK;
        }
      }
      node.struct_sig = (tag as u64).wrapping_mul(0x9e3779b97f4a7c15) ^ node.class_hash;
    } else {
      let mut sub_nodes = 1u32;
      let mut sub_chars = 0u32;
      let mut sub_words = 0u32;
      let mut sub_link_chars = 0u32;
      let mut sub_p_chars = 0u32;
      let mut sub_link_count = 0u16;
      let mut sub_img_count = dom.nodes[id].sub_img_count;
      let mut sub_p_count = u16::from(tag == TagId::P);
      let mut sub_h1_count = u16::from(tag == TagId::H1);
      let mut sub_heading_count = u16::from(tag.is_heading());
      let mut has_linked_heading = false;
      let mut sub_table_count = u16::from(tag == TagId::Table);
      let mut sub_code_count = u16::from(matches!(tag, TagId::Pre | TagId::Code));
      let mut sub_li_count = u16::from(tag == TagId::Li);
      let mut sub_form_ctrl_count = dom.nodes[id]
        .sub_form_ctrl_count
        .saturating_add(u16::from(matches!(tag, TagId::Button | TagId::Label)));
      let mut sub_digits = 0u32;
      let mut sub_punct = 0u32;
      let mut sub_sent_punct = 0u16;
      let mut sub_upper = 0u32;
      let mut sub_non_ascii = 0u32;
      let mut sub_sep_chars = 0u16;
      let mut sub_copy_sym = 0u8;
      let mut has_block_child = false;
      let mut has_time = tag == TagId::Time;
      let mut sub_frag_link = tag == TagId::A
        && (dom.nodes[id].flags & FLAG_HAS_HREF) != 0
        && (dom.nodes[id].flags & FLAG_FRAGMENT_HREF) != 0;
      let mut sub_non_frag_link = tag == TagId::A
        && (dom.nodes[id].flags & FLAG_HAS_HREF) != 0
        && (dom.nodes[id].flags & FLAG_FRAGMENT_HREF) == 0;

      let mut sig: u64 = (tag as u64).wrapping_mul(0x9e3779b97f4a7c15) ^ dom.nodes[id].class_hash;
      let mut child_tag_cnt = 0u32;

      let mut ch = dom.nodes[id].first_child;
      while ch != NO_NODE {
        let c = &dom.nodes[ch as usize];
        sub_nodes = sub_nodes.saturating_add(c.sub_nodes);
        sub_chars = sub_chars.saturating_add(c.sub_chars);
        sub_words = sub_words.saturating_add(c.sub_words);
        sub_link_chars = sub_link_chars.saturating_add(c.sub_link_chars);
        sub_p_chars = sub_p_chars.saturating_add(c.sub_p_chars);
        sub_link_count = sub_link_count.saturating_add(c.sub_link_count);
        sub_img_count = sub_img_count.saturating_add(c.sub_img_count);
        sub_p_count = sub_p_count.saturating_add(c.sub_p_count);
        sub_h1_count = sub_h1_count.saturating_add(c.sub_h1_count);
        sub_heading_count = sub_heading_count.saturating_add(c.sub_heading_count);
        if (c.flags & FLAG_HAS_LINKED_HEADING) != 0 {
          has_linked_heading = true;
        }
        sub_table_count = sub_table_count.saturating_add(c.sub_table_count);
        sub_code_count = sub_code_count.saturating_add(c.sub_code_count);
        sub_li_count = sub_li_count.saturating_add(c.sub_li_count);
        sub_form_ctrl_count = sub_form_ctrl_count.saturating_add(c.sub_form_ctrl_count);
        sub_digits = sub_digits.saturating_add(c.sub_digits);
        sub_punct = sub_punct.saturating_add(c.sub_punct);
        sub_sent_punct = sub_sent_punct.saturating_add(c.sub_sent_punct);
        sub_upper = sub_upper.saturating_add(c.sub_upper);
        sub_non_ascii = sub_non_ascii.saturating_add(c.sub_non_ascii);
        sub_sep_chars = sub_sep_chars.saturating_add(c.sub_sep_chars);
        sub_copy_sym |= c.sub_copy_sym;
        if (c.flags & FLAG_HAS_TIME) != 0 || c.tag == TagId::Time {
          has_time = true;
        }
        if (c.flags & FLAG_SUB_FRAG_LINK) != 0 {
          sub_frag_link = true;
        }
        if (c.flags & FLAG_SUB_NON_FRAG_LINK) != 0 {
          sub_non_frag_link = true;
        }

        if c.tag.is_block() || c.has_block_child {
          if c.sub_chars > 0 || c.sub_img_count > 0 {
            has_block_child = true;
          }
          if child_tag_cnt < 8 {
            sig = sig.rotate_left(5) ^ (c.tag as u64).wrapping_mul(0x517cc1b727220a95);
            child_tag_cnt += 1;
          }
        } else if c.tag != TagId::Text
          && child_tag_cnt < 8
          && matches!(c.tag, TagId::A | TagId::Code | TagId::Button | TagId::Label)
        {
          sig = sig.rotate_left(5) ^ (c.tag as u64).wrapping_mul(0x517cc1b727220a95);
          child_tag_cnt += 1;
        }
        ch = c.next_sibling;
      }

      if tag == TagId::P {
        sub_p_chars = sub_chars;
      }
      if tag == TagId::A && (dom.nodes[id].flags & FLAG_HAS_HREF) != 0 {
        let is_heading_fragment = (dom.nodes[id].flags & FLAG_FRAGMENT_HREF) != 0
          && (sub_heading_count > 0 || has_heading_ancestor(dom, id as u32));
        if !is_heading_fragment {
          sub_link_chars = sub_chars;
          sub_link_count = sub_link_count.max(1);
          if sub_heading_count > 0 {
            has_linked_heading = true;
          }
        }
      }
      if tag.is_heading() && sub_chars > 0 && sub_link_chars.saturating_mul(2) >= sub_chars {
        has_linked_heading = true;
      }

      let node = &mut dom.nodes[id];
      node.sub_nodes = sub_nodes;
      node.sub_chars = sub_chars;
      node.sub_words = sub_words;
      node.sub_link_chars = sub_link_chars;
      node.sub_p_chars = sub_p_chars;
      node.sub_link_count = sub_link_count;
      node.sub_img_count = sub_img_count;
      node.sub_p_count = sub_p_count;
      node.sub_h1_count = sub_h1_count;
      node.sub_heading_count = sub_heading_count;
      node.sub_table_count = sub_table_count;
      node.sub_code_count = sub_code_count;
      node.sub_li_count = sub_li_count;
      node.sub_form_ctrl_count = sub_form_ctrl_count;
      node.sub_digits = sub_digits;
      node.sub_punct = sub_punct;
      node.sub_sent_punct = sub_sent_punct;
      node.sub_upper = sub_upper;
      node.sub_non_ascii = sub_non_ascii;
      node.sub_sep_chars = sub_sep_chars;
      node.sub_copy_sym = sub_copy_sym;
      node.has_block_child = has_block_child;
      node.struct_sig = sig;
      if has_time {
        node.flags |= FLAG_HAS_TIME;
      }
      if has_linked_heading {
        node.flags |= FLAG_HAS_LINKED_HEADING;
      }
      if sub_frag_link {
        node.flags |= FLAG_SUB_FRAG_LINK;
      }
      if sub_non_frag_link {
        node.flags |= FLAG_SUB_NON_FRAG_LINK;
      }
    }
  }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct SiblingStats {
  pub sibling_count: u16,
  pub same_sig_count: u16,
  pub siblings_with_link: u16,
  pub siblings_with_img_link: u16,
}

pub fn build_parent_sibling_stats_filtered(
  dom: &ArenaDom,
  needed_parents: Option<&[u8]>,
) -> Vec<SiblingStats> {
  let n = dom.nodes.len();
  let mut stats = vec![SiblingStats::default(); n];
  let mut sig_counts: FxHashMap<u64, u16> = FxHashMap::default();
  let mut small_sigs: [(u64, u16); 16] = [(0, 0); 16];

  for pid in 0..n {
    if needed_parents.is_some_and(|mask| mask.get(pid).copied().unwrap_or(0) == 0) {
      continue;
    }
    let p = &dom.nodes[pid];
    if p.first_child == NO_NODE || p.tag == TagId::Text {
      continue;
    }
    if dom.nodes[p.first_child as usize].next_sibling == NO_NODE {
      continue;
    }
    let mut n_small = 0usize;
    let mut use_map = false;
    let mut total_el = 0u16;
    let mut with_link = 0u16;
    let mut with_img_link = 0u16;
    let mut ch = p.first_child;
    while ch != NO_NODE {
      let c = &dom.nodes[ch as usize];
      if c.tag != TagId::Text && (c.sub_chars > 0 || c.sub_img_count > 0) {
        total_el = total_el.saturating_add(1);
        let sig = c.struct_sig;
        if !use_map {
          let mut found = false;
          for slot in &mut small_sigs[..n_small] {
            if slot.0 == sig {
              slot.1 = slot.1.saturating_add(1);
              found = true;
              break;
            }
          }
          if !found {
            if n_small < 16 {
              small_sigs[n_small] = (sig, 1);
              n_small += 1;
            } else {
              use_map = true;
              sig_counts.clear();
              for &(s, cnt) in &small_sigs[..n_small] {
                sig_counts.insert(s, cnt);
              }
              let e = sig_counts.entry(sig).or_insert(0);
              *e = e.saturating_add(1);
            }
          }
        } else {
          let e = sig_counts.entry(sig).or_insert(0);
          *e = e.saturating_add(1);
        }
        if c.sub_link_count > 0 {
          with_link = with_link.saturating_add(1);
          if c.sub_img_count > 0 {
            with_img_link = with_img_link.saturating_add(1);
          }
        }
      }
      ch = c.next_sibling;
    }
    if total_el == 0 {
      continue;
    }
    let mut ch = p.first_child;
    while ch != NO_NODE {
      let c = &dom.nodes[ch as usize];
      if c.tag != TagId::Text {
        let rep = if !use_map {
          let mut r = 1u16;
          for &(s, cnt) in &small_sigs[..n_small] {
            if s == c.struct_sig {
              r = cnt;
              break;
            }
          }
          r
        } else {
          *sig_counts.get(&c.struct_sig).unwrap_or(&1)
        };
        stats[ch as usize] = SiblingStats {
          sibling_count: total_el,
          same_sig_count: rep,
          siblings_with_link: with_link,
          siblings_with_img_link: with_img_link,
        };
      }
      ch = c.next_sibling;
    }
  }
  stats
}
