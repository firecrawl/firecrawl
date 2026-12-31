#![allow(clippy::arithmetic_side_effects, clippy::indexing_slicing)]

use super::dom::{
  ArenaDom, FLAG_ARIA_ARTICLE, FLAG_ARIA_BANNER, FLAG_ARIA_COMPLEMENTARY, FLAG_ARIA_CONTENTINFO,
  FLAG_ARIA_DIALOG, FLAG_ARIA_HIDDEN, FLAG_ARIA_MAIN, FLAG_ARIA_MODAL, FLAG_ARIA_NAV,
  FLAG_ARIA_POPUP_EXP, FLAG_ARIA_SEARCH_STATUS, FLAG_ARIA_TABLIST, FLAG_ATTR_CAROUSEL_RECIRC,
  FLAG_ATTR_FOOTER_HARD, FLAG_ATTR_MODAL_COOKIE, FLAG_ATTR_READ_NEG, FLAG_ATTR_READ_POS,
  FLAG_ATTR_SIDEBAR_RELATED, FLAG_CLOSED_DIALOG, FLAG_COLLAPSED_TAB, FLAG_CSS_CLASS_HIDDEN,
  FLAG_DATA_NOSNIPPET, FLAG_FRAGMENT_HREF, FLAG_HAS_BADGE_CLASS, FLAG_HAS_CHECKBOX,
  FLAG_HAS_FORM_INPUT, FLAG_HAS_HREF, FLAG_HAS_LINKED_HEADING, FLAG_HAS_TIME, FLAG_HIDDEN_ATTR,
  FLAG_IS_BUTTON_ACCORDION_BADGE, FLAG_ITEMPROP_BODY, FLAG_KATEX_VISUAL, FLAG_REL_BOOKMARK,
  FLAG_REL_NOFOLLOW, FLAG_ROLE_PRESENTATION, FLAG_STYLE_FIXED, FLAG_STYLE_HIDDEN,
  FLAG_STYLE_OPACITY_ZERO, FLAG_SUB_FRAG_LINK, FLAG_SUB_NON_FRAG_LINK, FLAG_TW_STICKY_FIXED,
  NO_NODE, SiblingStats, TagId, append_collapsed_ws, build_parent_sibling_stats_filtered,
  count_text_stats, has_heading_ancestor,
};
use std::sync::OnceLock;

use rustc_hash::FxHashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
enum Script {
  Latin = 0,
  Cyrillic = 1,
  Arabic = 2,
  Devanagari = 3,
  Mandarin = 4,
  Hiragana = 5,
  Katakana = 6,
  Hangul = 7,
  Greek = 8,
  Hebrew = 9,
  Thai = 10,
  Bengali = 11,
  Tamil = 12,
  Telugu = 13,
  Gujarati = 14,
  Gurmukhi = 15,
  Kannada = 16,
  Malayalam = 17,
  Oriya = 18,
  Sinhala = 19,
  Georgian = 20,
  Armenian = 21,
  Ethiopic = 22,
  Khmer = 23,
  Myanmar = 24,
}

const ALL_SCRIPTS: [Script; 25] = [
  Script::Latin,
  Script::Cyrillic,
  Script::Arabic,
  Script::Devanagari,
  Script::Mandarin,
  Script::Hiragana,
  Script::Katakana,
  Script::Hangul,
  Script::Greek,
  Script::Hebrew,
  Script::Thai,
  Script::Bengali,
  Script::Tamil,
  Script::Telugu,
  Script::Gujarati,
  Script::Gurmukhi,
  Script::Kannada,
  Script::Malayalam,
  Script::Oriya,
  Script::Sinhala,
  Script::Georgian,
  Script::Armenian,
  Script::Ethiopic,
  Script::Khmer,
  Script::Myanmar,
];

#[inline]
fn char_script(ch: char) -> Option<Script> {
  let cp = ch as u32;
  match cp {
    0x0041..=0x005A
    | 0x0061..=0x007A
    | 0x00C0..=0x00D6
    | 0x00D8..=0x00F6
    | 0x00F8..=0x024F
    | 0x1E00..=0x1EFF => Some(Script::Latin),
    0x0370..=0x03FF | 0x1F00..=0x1FFF => Some(Script::Greek),
    0x0400..=0x052F | 0x2DE0..=0x2DFF | 0xA640..=0xA69F => Some(Script::Cyrillic),
    0x0530..=0x058F | 0xFB13..=0xFB17 => Some(Script::Armenian),
    0x0590..=0x05FF | 0xFB1D..=0xFB4F => Some(Script::Hebrew),
    0x0600..=0x06FF | 0x0750..=0x077F | 0x08A0..=0x08FF | 0xFB50..=0xFDFF | 0xFE70..=0xFEFC => {
      Some(Script::Arabic)
    }
    0x0900..=0x097F | 0xA8E0..=0xA8FF => Some(Script::Devanagari),
    0x0980..=0x09FF => Some(Script::Bengali),
    0x0A00..=0x0A7F => Some(Script::Gurmukhi),
    0x0A80..=0x0AFF => Some(Script::Gujarati),
    0x0B00..=0x0B7F => Some(Script::Oriya),
    0x0B80..=0x0BFF => Some(Script::Tamil),
    0x0C00..=0x0C7F => Some(Script::Telugu),
    0x0C80..=0x0CFF => Some(Script::Kannada),
    0x0D00..=0x0D7F => Some(Script::Malayalam),
    0x0D80..=0x0DFF => Some(Script::Sinhala),
    0x0E00..=0x0E7F => Some(Script::Thai),
    0x1000..=0x109F => Some(Script::Myanmar),
    0x10A0..=0x10FF | 0x1C90..=0x1CBF => Some(Script::Georgian),
    0x1100..=0x11FF | 0x3130..=0x318F | 0xAC00..=0xD7AF => Some(Script::Hangul),
    0x1200..=0x139F => Some(Script::Ethiopic),
    0x1780..=0x17FF => Some(Script::Khmer),
    0x3040..=0x309F => Some(Script::Hiragana),
    0x30A0..=0x30FF | 0x31F0..=0x31FF | 0xFF66..=0xFF9D => Some(Script::Katakana),
    0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x20000..=0x2A6DF | 0x2A700..=0x2EBEF => {
      Some(Script::Mandarin)
    }
    _ => None,
  }
}

fn detect_script(text: &str) -> Option<Script> {
  let mut counts = [0u32; ALL_SCRIPTS.len()];
  for ch in text.chars() {
    if let Some(sc) = char_script(ch) {
      counts[sc as usize] += 1;
    }
  }
  let mut best_idx = 0usize;
  let mut best_cnt = 0u32;
  for (idx, &cnt) in counts.iter().enumerate() {
    if cnt > best_cnt {
      best_cnt = cnt;
      best_idx = idx;
    }
  }
  (best_cnt > 0).then_some(ALL_SCRIPTS[best_idx])
}

const LN1P_LUT_LEN: usize = 4096;
static LN1P_LUT: OnceLock<Box<[f32; LN1P_LUT_LEN]>> = OnceLock::new();

#[inline]
fn ln1p_lut() -> &'static [f32; LN1P_LUT_LEN] {
  LN1P_LUT.get_or_init(|| {
    let mut arr = Box::new([0.0f32; LN1P_LUT_LEN]);
    for (i, slot) in arr.iter_mut().enumerate() {
      *slot = (i as f32).ln_1p();
    }
    arr
  })
}

#[inline(always)]
fn ln1p_u32(lut: &[f32; LN1P_LUT_LEN], x: u32) -> f32 {
  let idx = x as usize;
  if idx < LN1P_LUT_LEN {
    lut[idx]
  } else {
    (x as f32).ln_1p()
  }
}

pub const NUM_FEATURES: usize = 128;
pub const FEATURE_STRIDE: usize = 128;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BlockKind {
  Heading(u8),
  Paragraph,
  ListItem,
  Table,
  Code,
  Quote,
  TextBlock,
  DirectInline,
}

const INLINE_TEXT_CAP: usize = 22;

#[derive(Debug, Clone)]
enum BlockText {
  Inline { len: u8, buf: [u8; INLINE_TEXT_CAP] },
  Heap(Box<str>),
}

const _: () = assert!(std::mem::size_of::<BlockText>() == 24);

impl BlockText {
  #[inline]
  fn from_str_slice(s: &str) -> Self {
    let bytes = s.as_bytes();
    if bytes.len() <= INLINE_TEXT_CAP {
      let mut buf = [0u8; INLINE_TEXT_CAP];
      buf[..bytes.len()].copy_from_slice(bytes);
      Self::Inline {
        len: bytes.len() as u8,
        buf,
      }
    } else {
      Self::Heap(s.into())
    }
  }

  #[inline]
  fn from_string(s: String) -> Self {
    if s.len() <= INLINE_TEXT_CAP {
      Self::from_str_slice(&s)
    } else {
      Self::Heap(s.into_boxed_str())
    }
  }

  #[inline]
  fn as_str(&self) -> &str {
    match self {
      Self::Inline { len, buf } => std::str::from_utf8(&buf[..usize::from(*len)]).unwrap_or(""),
      Self::Heap(b) => b,
    }
  }
}

impl std::ops::Deref for BlockText {
  type Target = str;

  #[inline]
  fn deref(&self) -> &str {
    self.as_str()
  }
}

#[derive(Debug, Clone, Copy)]
pub struct CandidateBlock {
  pub parent_id: u32,
  pub section_id: u32,
  pub kind: BlockKind,
  pub chars: u32,
  pub feat_idx: u32,
  pub hard_hidden: bool,
  pub nodes_start: u32,
  pub nodes_len: u32,
}

#[derive(Debug)]
pub struct ExtractedBlocks {
  pub blocks: Vec<CandidateBlock>,
  pub features: Vec<[f32; FEATURE_STRIDE]>,
  pub block_nodes: Vec<u32>,
  pub doc_prose_ratio: f32,
}

#[derive(Debug, Clone, Copy, Default)]
struct AncestorCtx {
  in_main: bool,
  in_article: bool,
  in_sectioning: bool,
  in_nav: bool,
  in_aside: bool,
  in_header: bool,
  in_header_of_article: bool,
  in_footer: bool,
  in_dialog: bool,
  in_form: bool,
  form_chars: u32,
  in_search_status: bool,
  in_fixed: bool,
  in_address: bool,
  in_style_hidden: bool,
  in_opacity_zero: bool,
  in_attr_hidden: bool,
  in_aria_hidden: bool,
  aria_hidden_chars: u32,
  in_css_hidden: bool,
  in_data_nosnippet: bool,
  in_closed_dialog: bool,
  in_tablist: bool,
  in_collapsed_tab: bool,
  hidden_anc_chars: u32,
  in_link: bool,
  in_rel_bookmark: bool,
  in_best_container: bool,
  has_checkbox_anc: bool,
  in_aria_popup: bool,
  in_label: bool,
  in_attr_cookie: bool,
  attr_cookie_chars: u32,
  in_attr_recirc: bool,
  attr_recirc_chars: u32,
  in_attr_footer_hard: bool,
  attr_footer_chars: u32,
  in_attr_sidebar: bool,
  attr_sidebar_chars: u32,
  in_attr_read_pos: bool,
  in_attr_read_neg: bool,
  in_dl: bool,
  in_button: bool,
  in_button_accordion_badge: bool,
  in_tw_sticky_fixed: bool,
  sticky_fixed_chars: u32,
  in_non_frag_link: bool,
}

const HIDDEN_SPLIT_MASK: u64 = FLAG_STYLE_HIDDEN
  | FLAG_HIDDEN_ATTR
  | FLAG_ARIA_HIDDEN
  | FLAG_CLOSED_DIALOG
  | FLAG_DATA_NOSNIPPET
  | FLAG_CSS_CLASS_HIDDEN
  | FLAG_COLLAPSED_TAB;

#[inline]
fn norm_text_hash(s: &str) -> u64 {
  let mut h: u64 = 0xcbf29ce484222325;
  let mut prev_ws = true;
  let bytes = s.as_bytes();
  let n = bytes.len();
  let mut i = 0usize;
  while i < n {
    let b = bytes[i];
    if b < 0x80 {
      if b == b' ' || (0x09..=0x0D).contains(&b) {
        if !prev_ws {
          h ^= b' ' as u64;
          h = h.wrapping_mul(0x100000001b3);
          prev_ws = true;
        }
      } else {
        h ^= b.to_ascii_lowercase() as u64;
        h = h.wrapping_mul(0x100000001b3);
        prev_ws = false;
      }
      i += 1;
    } else {
      let Some(ch) = s[i..].chars().next() else {
        break;
      };
      i += ch.len_utf8();
      if ch.is_whitespace() {
        if !prev_ws {
          h ^= b' ' as u64;
          h = h.wrapping_mul(0x100000001b3);
          prev_ws = true;
        }
      } else {
        for lc in ch.to_lowercase() {
          let mut buf = [0u8; 4];
          for &lb in lc.encode_utf8(&mut buf).as_bytes() {
            h ^= lb as u64;
            h = h.wrapping_mul(0x100000001b3);
          }
        }
        prev_ws = false;
      }
    }
  }
  h
}

pub fn extract_blocks(dom: &ArenaDom) -> ExtractedBlocks {
  let n_dom = dom.nodes.len();
  if n_dom <= 1 {
    return ExtractedBlocks {
      blocks: Vec::new(),
      features: Vec::new(),
      block_nodes: Vec::new(),
      doc_prose_ratio: 0.0,
    };
  }
  let root_chars = dom.nodes[0].sub_chars.max(1);

  let mut doc_has_main_or_article = false;
  for n in &dom.nodes {
    let is_ma = matches!(n.tag, TagId::Main | TagId::Article)
      || (n.flags & (FLAG_ARIA_MAIN | FLAG_ARIA_ARTICLE | FLAG_ITEMPROP_BODY)) != 0;
    if is_ma && n.sub_chars >= 150 && (n.sub_chars as f32) / (root_chars as f32) >= 0.12 {
      doc_has_main_or_article = true;
      break;
    }
  }

  let best_container = find_best_container(dom, root_chars);
  let (linked_card_grid, linked_card_ratio) = compute_linked_card_grids(dom, root_chars);
  let iso_sidebar = compute_isomorphic_sidebars(dom, root_chars);

  let mut raw_blocks: Vec<RawBlock> = Vec::with_capacity(128);
  let mut scratch = CollectScratch {
    stack: Vec::with_capacity(64),
    text: String::with_capacity(512),
    inline_runs: Vec::with_capacity(64),
    hidden_desc: Vec::with_capacity(16),
    block_nodes: Vec::with_capacity(256),
  };
  let ctx0 = AncestorCtx::default();
  collect_raw_blocks(
    dom,
    0,
    ctx0,
    root_chars,
    best_container,
    &mut scratch,
    &mut raw_blocks,
  );

  if raw_blocks.is_empty() {
    return ExtractedBlocks {
      blocks: Vec::new(),
      features: Vec::new(),
      block_nodes: Vec::new(),
      doc_prose_ratio: 0.0,
    };
  }

  let n_blocks = raw_blocks.len();
  let total_block_chars: u32 = raw_blocks.iter().map(|b| b.chars).sum::<u32>().max(1);

  let mut depths: Vec<u16> = raw_blocks.iter().map(|b| b.depth).collect();
  let mid_d = depths.len() / 2;
  let (_, med_d, _) = depths.select_nth_unstable(mid_d);
  let median_depth = *med_d as f32;

  let mut block_char_lens: Vec<u32> = raw_blocks.iter().map(|b| b.chars).collect();
  let p75_idx = (block_char_lens.len() * 3) / 4;
  let (_, p75_c, _) = block_char_lens.select_nth_unstable(p75_idx);
  let doc_p75_chars = (*p75_c as f32).max(20.0);

  let mut cum_chars = 0u32;
  let mut block_rel_text_pos = vec![0.0f32; n_blocks];
  let mut first_h1_pos: Option<f32> = None;
  let mut doc_h1_count = 0u32;
  let mut first_h1_idx: Option<usize> = None;
  let mut prose_weight_sum = 0.0f64;
  let mut prose_pos_weighted = 0.0f64;
  let mut dup_counts: FxHashMap<u64, u32> = FxHashMap::default();
  let mut parent_scripts = vec![0u32; n_dom];

  let mut block_is_prose = vec![false; n_blocks];
  let mut block_prose_chars = vec![0u32; n_blocks];
  let mut first_prose_idx: Option<usize> = None;
  let mut last_prose_idx: Option<usize> = None;
  let mut doc_long_p_count = 0u32;

  let mut script_sample = String::with_capacity(2048);
  let mut prose_indices: Vec<usize> = (0..n_blocks).collect();
  prose_indices.sort_unstable_by(|&a, &b| {
    raw_blocks[b]
      .nonlink_chars()
      .cmp(&raw_blocks[a].nonlink_chars())
  });
  for &idx in prose_indices.iter().take(12) {
    let rb = &raw_blocks[idx];
    if parent_is_hidden(rb.ctx) || rb.ctx.in_nav || rb.ctx.in_footer {
      continue;
    }
    if script_sample.len() >= 1800 {
      break;
    }
    let take = rb.text.len().min(300);
    let end = rb.text.floor_char_boundary(take);
    script_sample.push_str(&rb.text[..end]);
    script_sample.push(' ');
  }
  let doc_script: Option<Script> = if script_sample.len() >= 20 {
    detect_script(&script_sample)
  } else {
    None
  };

  let mut block_scripts: Vec<Option<Script>> = Vec::with_capacity(n_blocks);
  for (i, rb) in raw_blocks.iter().enumerate() {
    let pos = (cum_chars as f32) / (total_block_chars as f32);
    block_rel_text_pos[i] = pos;
    cum_chars = cum_chars.saturating_add(rb.chars);

    if matches!(rb.kind, BlockKind::Heading(1))
      && !rb.ctx.in_nav
      && !rb.ctx.in_footer
      && !parent_is_hidden(rb.ctx)
    {
      doc_h1_count += 1;
      if first_h1_pos.is_none() && pos < 0.70 {
        first_h1_pos = Some(pos);
        first_h1_idx = Some(i);
      }
    }

    let lr = rb.link_ratio();
    let nl = rb.nonlink_chars();
    let clean_prose = !rb.ctx.in_nav
      && !rb.ctx.in_footer
      && !rb.ctx.in_aside
      && !rb.ctx.in_dialog
      && !parent_is_hidden(rb.ctx)
      && ((rb.chars >= 70 && lr < 0.38)
        || matches!(rb.kind, BlockKind::Table | BlockKind::Code) && rb.chars >= 40 && lr < 0.5);
    if clean_prose {
      block_is_prose[i] = true;
      block_prose_chars[i] = nl.max(1);
      if rb.chars >= 140 && lr < 0.30 {
        doc_long_p_count += 1;
      }
      if first_prose_idx.is_none() {
        first_prose_idx = Some(i);
      }
      last_prose_idx = Some(i);
      let w = (nl as f64) * ((1.0 - lr as f64).powi(2));
      prose_weight_sum += w;
      prose_pos_weighted += w * (pos as f64);
    }

    if rb.chars >= 12 {
      *dup_counts.entry(rb.norm_hash).or_insert(0) += 1;
    }

    let sc = if rb.chars < 6 {
      None
    } else if rb.non_ascii == 0 {
      if rb.chars > rb.digits + rb.punct {
        Some(Script::Latin)
      } else {
        None
      }
    } else {
      let sample_end = rb.text.floor_char_boundary(rb.text.len().min(200));
      detect_script(&rb.text[..sample_end])
    };
    block_scripts.push(sc);
    if let Some(s) = sc {
      let pid = rb.parent_id as usize;
      if pid < n_dom {
        parent_scripts[pid] |= 1u32 << ((s as u32) & 31);
      }
    }
  }

  let mut dist_nearest_prose = vec![n_blocks as f32; n_blocks];
  let mut last_p: Option<usize> = None;
  for i in 0..n_blocks {
    if block_is_prose[i] {
      last_p = Some(i);
      dist_nearest_prose[i] = 0.0;
    } else if let Some(lp) = last_p {
      dist_nearest_prose[i] = (i - lp) as f32;
    }
  }
  let mut next_p: Option<usize> = None;
  for i in (0..n_blocks).rev() {
    if block_is_prose[i] {
      next_p = Some(i);
    } else if let Some(np) = next_p {
      let d = (np - i) as f32;
      if d < dist_nearest_prose[i] {
        dist_nearest_prose[i] = d;
      }
    }
  }

  let total_prose_chars: u32 = block_prose_chars.iter().sum::<u32>();
  let doc_prose_ratio = (total_prose_chars as f32) / (total_block_chars as f32);
  let doc_long_p_count_log = (doc_long_p_count as f32).ln_1p();

  let mut cum_prose_before = vec![0.0f32; n_blocks];
  let mut cum_prose_after = vec![0.0f32; n_blocks];
  if total_prose_chars > 0 {
    let tot_f = total_prose_chars as f32;
    let mut run = 0u32;
    for i in 0..n_blocks {
      cum_prose_before[i] = (run as f32) / tot_f;
      run = run.saturating_add(block_prose_chars[i]);
      cum_prose_after[i] = ((total_prose_chars.saturating_sub(run)) as f32) / tot_f;
    }
  }

  let prose_peak_pos = if prose_weight_sum > 0.0 {
    (prose_pos_weighted / prose_weight_sum) as f32
  } else {
    0.35
  };

  let block_is_heading: Vec<bool> = raw_blocks
    .iter()
    .map(|b| matches!(b.kind, BlockKind::Heading(_)))
    .collect();
  let block_link_ratios: Vec<f32> = raw_blocks.iter().map(|b| b.link_ratio()).collect();
  let block_nl_chars: Vec<f32> = raw_blocks
    .iter()
    .map(|b| b.nonlink_chars() as f32)
    .collect();
  let mut needed_parents = vec![0u8; n_dom];
  for rb in &raw_blocks {
    let mut cur = dom.nodes[rb.node_id as usize].parent;
    while cur != NO_NODE {
      let slot = &mut needed_parents[cur as usize];
      if *slot != 0 {
        break;
      }
      *slot = 1;
      cur = dom.nodes[cur as usize].parent;
    }
  }
  let sib_stats = build_parent_sibling_stats_filtered(dom, Some(&needed_parents));
  let block_card_scores: Vec<f32> = raw_blocks
    .iter()
    .map(|rb| compute_card_grid_score(dom, &sib_stats, rb.node_id))
    .collect();

  let mut pref_lr = vec![0.0f32; n_blocks + 1];
  let mut pref_nl = vec![0.0f32; n_blocks + 1];
  for i in 0..n_blocks {
    pref_lr[i + 1] = pref_lr[i] + block_link_ratios[i];
    pref_nl[i + 1] = pref_nl[i] + block_nl_chars[i];
  }

  let mut anc_agg: Vec<(u32, f32, f32)> = vec![(0, 0.0, 0.0); n_dom];
  for (i, rb) in raw_blocks.iter().enumerate() {
    let nl = block_nl_chars[i];
    let lr = block_link_ratios[i];
    let mut cur = rb.parent_id;
    for _ in 0..5 {
      if cur == NO_NODE || cur == 0 {
        break;
      }
      let e = &mut anc_agg[cur as usize];
      e.0 += 1;
      e.1 += nl;
      e.2 += lr;
      cur = dom.nodes[cur as usize].parent;
    }
  }

  let lut = ln1p_lut();
  let doc_total_chars_log = ln1p_u32(lut, root_chars);
  let doc_h1_count_log = ln1p_u32(lut, doc_h1_count);
  let nf_blocks = n_blocks.max(1) as f32;
  let root_f = root_chars as f32;
  let best_valid = best_container != 0 && dom.nodes[best_container as usize].sub_chars >= 260;

  let mut out = Vec::with_capacity(n_blocks);
  let mut feat_out: Vec<[f32; FEATURE_STRIDE]> = Vec::with_capacity(n_blocks);
  for (i, rb) in raw_blocks.into_iter().enumerate() {
    let node = &dom.nodes[rb.node_id as usize];
    let parent = if rb.parent_id != NO_NODE {
      &dom.nodes[rb.parent_id as usize]
    } else {
      node
    };
    let lr = block_link_ratios[i];
    let parent_lr = (parent.sub_link_chars as f32) / (parent.sub_chars.max(1) as f32);
    let rel_text_pos = block_rel_text_pos[i];
    let (dist_from_h1, before_h1) = match first_h1_pos {
      Some(h1p) => (rel_text_pos - h1p, f32::from(rel_text_pos < h1p)),
      None => (0.0, 0.0),
    };
    let form_share = if rb.ctx.in_form {
      (rb.ctx.form_chars as f32) / root_f
    } else {
      0.0
    };
    let hidden_anc_share = if rb.ctx.hidden_anc_chars > 0 {
      (rb.ctx.hidden_anc_chars as f32) / root_f
    } else {
      0.0
    };
    let has_checkbox_or_input = rb.ctx.has_checkbox_anc
      || (node.flags & (FLAG_HAS_CHECKBOX | FLAG_HAS_FORM_INPUT)) != 0
      || (parent.flags & (FLAG_HAS_CHECKBOX | FLAG_HAS_FORM_INPUT)) != 0;
    let cookie_share = if rb.ctx.in_attr_cookie {
      rb.ctx.attr_cookie_chars as f32 / root_f
    } else {
      0.0
    };
    let recirc_share = if rb.ctx.in_attr_recirc {
      rb.ctx.attr_recirc_chars as f32 / root_f
    } else {
      0.0
    };
    let footer_share = if rb.ctx.in_attr_footer_hard {
      rb.ctx.attr_footer_chars as f32 / root_f
    } else {
      0.0
    };
    let sidebar_share = if rb.ctx.in_attr_sidebar {
      rb.ctx.attr_sidebar_chars as f32 / root_f
    } else {
      0.0
    };
    let nid_u = rb.node_id as usize;
    let in_lcg = f32::from(nid_u < linked_card_grid.len() && linked_card_grid[nid_u] != 0);
    let is_lh =
      f32::from(matches!(rb.kind, BlockKind::Heading(_)) && (rb.ctx.in_link || lr >= 0.50));
    let iso_sc = if nid_u < iso_sidebar.len() {
      iso_sidebar[nid_u]
    } else {
      0.0
    };
    let outside_main = doc_has_main_or_article && !rb.ctx.in_main && !rb.ctx.in_article;
    let is_tbl = matches!(rb.kind, BlockKind::Table);
    let is_h1 = matches!(rb.kind, BlockKind::Heading(1));
    let is_code = matches!(rb.kind, BlockKind::Code);
    let linked_list_table = is_tbl && rb.table_cols <= 2 && lr >= 0.45;
    let is_small_ctrl_form = rb.ctx.in_form
      && form_share < 0.12
      && (has_checkbox_or_input || rb.form_ctrl_count > 0)
      && rb.words < 20
      && !is_tbl
      && !is_code;

    let (kv_price_score, has_kv_colon) =
      compute_structured_kv_or_price(rb.text.as_str(), rb.chars, node.sub_code_count, is_code);
    let in_dl_or_spec = if rb.ctx.in_dl
      || matches!(node.tag, TagId::Dt | TagId::Dd)
      || (is_tbl && rb.table_cols == 2 && rb.table_rows >= 2 && lr < 0.55)
    {
      1.0f32
    } else if matches!(rb.kind, BlockKind::ListItem)
      && lr < 0.50
      && (has_kv_colon || node.sub_code_count > 0 || kv_price_score >= 0.35)
    {
      0.5f32
    } else {
      0.0f32
    };
    let mut run_flags = node.flags;
    let b_start = rb.nodes_start as usize;
    let b_end = b_start
      .saturating_add(rb.nodes_len as usize)
      .min(scratch.block_nodes.len());
    for &bnid in &scratch.block_nodes[b_start..b_end] {
      run_flags |= dom.nodes[bnid as usize].flags;
    }
    let has_frag =
      (run_flags & FLAG_SUB_FRAG_LINK) != 0 || (rb.ctx.in_link && !rb.ctx.in_non_frag_link);
    let has_non_frag = (run_flags & FLAG_SUB_NON_FRAG_LINK) != 0 || rb.ctx.in_non_frag_link;
    let is_frag_only = has_frag && !has_non_frag;
    let is_btn = rb.ctx.in_button || node.tag == TagId::Button;
    let is_acc_or_badge = rb.ctx.in_button_accordion_badge
      || matches!(node.tag, TagId::Summary | TagId::Details)
      || (node.flags & FLAG_IS_BUTTON_ACCORDION_BADGE) != 0
      || (is_btn
        && ((node.flags & FLAG_HAS_BADGE_CLASS) != 0 || kv_price_score >= 0.35 || rb.chars >= 40));
    let is_structured_entity =
      (kv_price_score >= 0.35 && lr < 0.75) || in_dl_or_spec >= 0.5 || is_acc_or_badge;
    let outside_core =
      outside_main || (!doc_has_main_or_article && best_valid && !rb.ctx.in_best_container);

    let hard_hidden =
      ((rb.ctx.in_style_hidden || rb.ctx.in_data_nosnippet || rb.ctx.in_closed_dialog)
        && hidden_anc_share < 0.15)
        || (rb.ctx.in_attr_cookie && cookie_share < 0.55)
        || (rb.ctx.in_attr_recirc
          && recirc_share < 0.45
          && doc_prose_ratio >= 0.22
          && (!is_tbl || linked_list_table))
        || (rb.ctx.in_attr_footer_hard && footer_share < 0.38 && !is_tbl && !is_code)
        || (rb.ctx.in_footer && !is_tbl && !is_code)
        || (rb.ctx.in_nav && !rb.ctx.in_main && !rb.ctx.in_article && !is_tbl && !is_frag_only)
        || (rb.ctx.in_tablist && !rb.ctx.in_main && !rb.ctx.in_article && !is_tbl && !is_code)
        || is_small_ctrl_form
        || (!is_structured_entity
          && !is_frag_only
          && ((in_lcg > 0.5 && outside_core && doc_prose_ratio >= 0.22 && !is_tbl && !is_code)
            || (iso_sc >= 0.85
              && outside_main
              && doc_prose_ratio >= 0.22
              && !is_h1
              && !is_tbl
              && !is_code)
            || (rb.ctx.in_attr_sidebar
              && sidebar_share < 0.30
              && outside_main
              && doc_prose_ratio >= 0.22
              && !is_h1
              && !is_tbl
              && !is_code)
            || (rb.ctx.in_aside
              && parent_lr >= 0.30
              && doc_prose_ratio >= 0.22
              && !is_h1
              && !is_tbl
              && !is_code)));

    let block_chars = if rb.text.is_ascii() {
      rb.text.len()
    } else {
      rb.text.chars().count()
    }
    .min(u32::MAX as usize) as u32;

    if hard_hidden {
      out.push(CandidateBlock {
        parent_id: rb.parent_id,
        section_id: rb.parent_id,
        kind: rb.kind,
        chars: block_chars,
        feat_idx: u32::MAX,
        hard_hidden: true,
        nodes_start: rb.nodes_start,
        nodes_len: rb.nodes_len,
      });
      continue;
    }

    let gp_id = parent.parent;
    let gp = if gp_id != NO_NODE {
      &dom.nodes[gp_id as usize]
    } else {
      parent
    };

    let chars_f = (rb.chars as f32).max(1.0);
    let words_f = (rb.words as f32).max(1.0);
    let nl_chars = rb.nonlink_chars();

    let ss = sib_stats[rb.node_id as usize];
    let pss = if rb.parent_id != NO_NODE {
      sib_stats[rb.parent_id as usize]
    } else {
      SiblingStats::default()
    };

    let sib_cnt = ss.sibling_count.max(pss.sibling_count);
    let sib_rep_ratio = (ss.same_sig_count as f32 / ss.sibling_count.max(1) as f32)
      .max(pss.same_sig_count as f32 / pss.sibling_count.max(1) as f32);
    let sib_link_ratio = (ss.siblings_with_link as f32 / ss.sibling_count.max(1) as f32)
      .max(pss.siblings_with_link as f32 / pss.sibling_count.max(1) as f32);
    let sib_img_link_ratio = (ss.siblings_with_img_link as f32 / ss.sibling_count.max(1) as f32)
      .max(pss.siblings_with_img_link as f32 / pss.sibling_count.max(1) as f32);

    let parent_nl_log = ln1p_u32(lut, parent.sub_chars.saturating_sub(parent.sub_link_chars));
    let gp_lr = (gp.sub_link_chars as f32) / (gp.sub_chars.max(1) as f32);

    let lo2 = i.saturating_sub(2);
    let hi2 = (i + 2).min(n_blocks - 1);
    let cnt2 = (hi2 - lo2 + 1) as f32;
    let local_win_lr = (pref_lr[hi2 + 1] - pref_lr[lo2]) / cnt2;
    let local_win_prose_log = (pref_nl[hi2 + 1] - pref_nl[lo2]).ln_1p();

    let lo5 = i.saturating_sub(5);
    let hi5 = (i + 5).min(n_blocks - 1);
    let cnt5 = (hi5 - lo5 + 1) as f32;
    let wide_win_lr = (pref_lr[hi5 + 1] - pref_lr[lo5]) / cnt5;
    let wide_win_prose_log = (pref_nl[hi5 + 1] - pref_nl[lo5]).ln_1p();

    let prev_lr = if i > 0 { block_link_ratios[i - 1] } else { lr };
    let next_lr = if i + 1 < n_blocks {
      block_link_ratios[i + 1]
    } else {
      lr
    };
    let next_card = if i + 1 < n_blocks {
      block_card_scores[i + 1]
    } else {
      0.0
    };
    let mut next3_card = 0.0f32;
    for &score in block_card_scores.iter().skip(i + 1).take(3) {
      if score > next3_card {
        next3_card = score;
      }
    }

    let mut section_id = rb.parent_id;
    let mut sec_lr = parent_lr;
    let mut sec_avg_nl = nl_chars as f32;
    let mut sec_doc_share = (parent.sub_chars as f32) / root_f;
    let mut cur = rb.parent_id;
    for _ in 0..5 {
      if cur == NO_NODE || cur == 0 {
        break;
      }
      let (cnt, nl_s, lr_s) = anc_agg[cur as usize];
      if (3..=60).contains(&cnt) {
        section_id = cur;
        sec_lr = lr_s / (cnt as f32);
        sec_avg_nl = nl_s / (cnt as f32);
        sec_doc_share = (dom.nodes[cur as usize].sub_chars as f32) / root_f;
        break;
      }
      cur = dom.nodes[cur as usize].parent;
    }

    let rel_dom_pos = (i as f32) / nf_blocks;
    let dist_prose = rel_text_pos - prose_peak_pos;

    let before_first_prose = match first_prose_idx {
      Some(fp) if i < fp => 1.0,
      _ => 0.0,
    };
    let after_last_prose = match last_prose_idx {
      Some(lp) if i > lp => 1.0,
      _ => 0.0,
    };
    let is_primary_h1 = f32::from(first_h1_idx == Some(i) && block_card_scores[i] < 0.25);

    let dup_cnt = *dup_counts.get(&rb.norm_hash).unwrap_or(&1);

    let script_matches = match (doc_script, block_scripts[i]) {
      (Some(ds), Some(bs)) => f32::from(ds == bs),
      _ => 1.0,
    };
    let p_script_div = if (rb.parent_id as usize) < n_dom {
      parent_scripts[rb.parent_id as usize].count_ones().max(1) as f32
    } else {
      1.0
    };

    let tag_kind_f = match rb.kind {
      BlockKind::Paragraph => 0.0,
      BlockKind::Heading(1) => 1.0,
      BlockKind::Heading(2) => 2.0,
      BlockKind::Heading(_) => 3.0,
      BlockKind::ListItem => 4.0,
      BlockKind::Table => 5.0,
      BlockKind::Code => 6.0,
      BlockKind::Quote => 7.0,
      BlockKind::TextBlock => 8.0,
      BlockKind::DirectInline => 9.0,
    };

    let lcg_ratio = if nid_u < linked_card_ratio.len() {
      linked_card_ratio[nid_u]
    } else {
      0.0
    };
    let is_trailing_copy = if rel_dom_pos >= 0.80
      && rb.copy_sym != 0
      && rb.chars <= 280
      && !matches!(
        rb.kind,
        BlockKind::Heading(_) | BlockKind::Table | BlockKind::Code
      ) {
      1.0
    } else {
      0.0
    };
    let is_trailing_pager = if rel_dom_pos >= 0.85
      && doc_prose_ratio >= 0.25
      && rb.link_count >= 1
      && rb.link_count <= 3
      && lr >= 0.85
      && rb.chars <= 160
      && !matches!(
        rb.kind,
        BlockKind::Heading(1) | BlockKind::Table | BlockKind::Code
      ) {
      1.0
    } else {
      0.0
    };

    let mut anc_max_lr = parent_lr;
    let mut acur = rb.parent_id;
    for _ in 0..4 {
      if acur == NO_NODE || acur == 0 {
        break;
      }
      let an = &dom.nodes[acur as usize];
      if (an.sub_chars as f32) <= root_f * 0.45 && an.sub_chars >= 20 {
        let alr = (an.sub_link_chars as f32) / (an.sub_chars.max(1) as f32);
        if alr > anc_max_lr {
          anc_max_lr = alr;
        }
      }
      acur = an.parent;
    }

    let dist_np = dist_nearest_prose[i];
    let dist_np_log = if dist_np < (LN1P_LUT_LEN as f32) {
      lut[dist_np as usize]
    } else {
      dist_np.ln_1p()
    };

    let mut f = [0.0f32; FEATURE_STRIDE];
    f[0] = ln1p_u32(lut, rb.chars);
    f[1] = ln1p_u32(lut, rb.words);
    f[2] = chars_f / words_f;
    f[3] = lr;
    f[4] = ln1p_u32(lut, u32::from(rb.link_count));
    f[5] = ln1p_u32(lut, nl_chars);
    f[6] = chars_f / (rb.sub_nodes.max(1) as f32);
    f[7] = (rb.digits as f32) / chars_f;
    f[8] = (rb.punct as f32) / chars_f;
    f[9] = ln1p_u32(lut, u32::from(rb.sent_punct));
    f[10] = (rb.sent_punct as f32) * 100.0 / chars_f;
    f[11] = (rb.upper as f32) / chars_f;
    f[12] = (rb.non_ascii as f32) / chars_f;
    f[13] = (rb.sep_chars as f32) / chars_f;
    f[14] = f32::from(rb.copy_sym != 0);
    f[15] = tag_kind_f;
    f[16] = f32::from(matches!(rb.kind, BlockKind::Heading(_)));
    f[17] = f32::from(is_h1);
    f[18] = f32::from(is_tbl);
    f[19] = f32::from(is_code);
    f[20] = f32::from(matches!(rb.kind, BlockKind::Quote));
    f[21] = f32::from(matches!(rb.kind, BlockKind::ListItem));
    f[22] = f32::from(rb.ctx.in_link);
    f[23] = f32::from(rb.img_count > 0);
    f[24] = f32::from(rb.form_ctrl_count > 0);
    f[25] = f32::from(has_checkbox_or_input);
    f[26] = f32::from(rb.ctx.in_main);
    f[27] = f32::from(rb.ctx.in_article);
    f[28] = f32::from(rb.ctx.in_nav);
    f[29] = f32::from(rb.ctx.in_aside);
    f[30] = f32::from(rb.ctx.in_header);
    f[31] = f32::from(rb.ctx.in_footer);
    f[32] = f32::from(rb.ctx.in_dialog);
    f[33] = f32::from(rb.ctx.in_form);
    f[34] = form_share;
    f[35] = f32::from(rb.ctx.in_search_status);
    f[36] = f32::from(rb.ctx.in_fixed);
    f[37] = f32::from(rb.ctx.in_address);
    let aria_hidden_share = if rb.ctx.in_aria_hidden {
      (rb.ctx.aria_hidden_chars as f32) / root_f
    } else {
      0.0
    };
    let non_aria_hidden_active = rb.ctx.hidden_anc_chars > 0 && hidden_anc_share < 0.35;
    let aria_hidden_active = rb.ctx.in_aria_hidden && aria_hidden_share < 0.35;
    f[38] = f32::from(rb.ctx.in_style_hidden && non_aria_hidden_active);
    f[39] = f32::from(rb.ctx.in_attr_hidden && non_aria_hidden_active);
    f[40] = f32::from(aria_hidden_active);
    f[41] = f32::from(rb.ctx.in_css_hidden && non_aria_hidden_active);
    f[42] = f32::from(rb.ctx.in_data_nosnippet);
    f[43] = f32::from(rb.ctx.in_closed_dialog);
    f[44] = f32::from(doc_has_main_or_article);
    f[45] = f32::from(outside_main);
    f[46] = rb.depth as f32;
    f[47] = (rb.depth as f32) - median_depth;
    f[48] = rel_dom_pos;
    f[49] = rel_text_pos;
    f[50] = dist_from_h1;
    f[51] = before_h1;
    f[52] = dist_prose;
    f[53] = dist_prose.abs();
    f[54] = f32::from(rb.ctx.in_best_container);
    f[55] = parent_lr;
    f[56] = parent_nl_log;
    f[57] = gp_lr;
    f[58] = ln1p_u32(lut, u32::from(sib_cnt));
    f[59] = sib_rep_ratio;
    f[60] = sib_link_ratio;
    f[61] = sib_img_link_ratio;
    f[62] = block_card_scores[i];
    f[63] = ln1p_u32(lut, dup_cnt);
    f[64] = local_win_lr;
    f[65] = local_win_prose_log;
    f[66] = prev_lr;
    f[67] = next_lr;
    f[68] = next_card;
    f[69] = f32::from(rb.ctx.in_rel_bookmark);
    f[70] = script_matches;
    f[71] = p_script_div;
    f[72] = f32::from(rb.ctx.in_header_of_article);
    f[73] = doc_total_chars_log;
    f[74] = cum_prose_before[i];
    f[75] = cum_prose_after[i];
    f[76] = before_first_prose;
    f[77] = after_last_prose;
    f[78] = doc_h1_count_log;
    f[79] = is_primary_h1;
    f[80] = f32::from(rb.ctx.in_aria_popup || (node.flags & FLAG_ARIA_POPUP_EXP) != 0);
    f[81] = f32::from(rb.ctx.in_label || node.tag == TagId::Label);
    f[82] = f32::from(rb.ctx.in_form && form_share < 0.20);
    f[83] = wide_win_lr;
    f[84] = wide_win_prose_log;
    f[85] = sec_lr;
    f[86] = sec_avg_nl.ln_1p();
    f[87] = next3_card;
    f[88] = match (non_aria_hidden_active, aria_hidden_active) {
      (true, true) => hidden_anc_share.min(aria_hidden_share),
      (true, false) => hidden_anc_share,
      (false, true) => aria_hidden_share,
      (false, false) => 0.0,
    };
    f[89] = doc_prose_ratio;
    f[90] = doc_long_p_count_log;
    f[91] = sec_doc_share;
    f[92] = (chars_f / doc_p75_chars).min(10.0);
    f[93] = dist_np_log;
    f[94] = ln1p_u32(lut, u32::from(rb.table_rows));
    f[95] = ln1p_u32(lut, u32::from(rb.table_cols));
    f[96] = anc_max_lr;
    f[97] = ((parent.sub_chars as f32) / (sib_cnt.max(1) as f32)).ln_1p();
    f[98] = chars_f / (parent.sub_chars.max(1) as f32);
    f[99] = f32::from(i > 0 && block_is_heading[i - 1]);
    f[100] = f32::from(rb.has_time || (parent.flags & FLAG_HAS_TIME) != 0);
    f[101] = f32::from(rb.ctx.in_attr_cookie && cookie_share < 0.45);
    f[102] = cookie_share;
    f[103] = f32::from(rb.ctx.in_attr_recirc && recirc_share < 0.50);
    f[104] = recirc_share;
    f[105] = f32::from(rb.ctx.in_attr_footer_hard && footer_share < 0.40);
    f[106] = footer_share;
    f[107] = f32::from(rb.ctx.in_attr_sidebar && sidebar_share < 0.45);
    f[108] = sidebar_share;
    f[109] = f32::from(rb.ctx.in_attr_read_pos);
    f[110] = f32::from(rb.ctx.in_attr_read_neg);
    f[111] = in_lcg;
    f[112] = lcg_ratio;
    f[113] = is_lh;
    f[114] = f32::from(iso_sc >= 0.5);
    f[115] = iso_sc;
    f[116] = f32::from(rb.ctx.in_tablist);
    f[117] = f32::from(rb.ctx.in_collapsed_tab);
    f[118] = f32::from(rb.ctx.in_opacity_zero);
    f[119] = is_trailing_copy;
    f[120] = is_trailing_pager;
    f[121] = f32::from(outside_core);
    f[122] = kv_price_score;
    f[123] = in_dl_or_spec;
    f[124] = f32::from(is_frag_only);
    f[125] = if is_acc_or_badge {
      1.0f32
    } else if is_btn {
      -1.0f32
    } else {
      0.0f32
    };
    let sticky_fixed_share = if rb.ctx.in_tw_sticky_fixed {
      (rb.ctx.sticky_fixed_chars as f32) / root_f
    } else {
      0.0
    };
    f[126] = f32::from(rb.ctx.in_tw_sticky_fixed && sticky_fixed_share < 0.35);
    f[127] = f32::from(is_code || is_tbl);

    let feat_idx = feat_out.len() as u32;
    feat_out.push(f);
    out.push(CandidateBlock {
      parent_id: rb.parent_id,
      section_id,
      kind: rb.kind,
      chars: block_chars,
      feat_idx,
      hard_hidden: false,
      nodes_start: rb.nodes_start,
      nodes_len: rb.nodes_len,
    });
  }

  ExtractedBlocks {
    blocks: out,
    features: feat_out,
    block_nodes: scratch.block_nodes,
    doc_prose_ratio,
  }
}

fn compute_card_grid_score(dom: &ArenaDom, sib_stats: &[SiblingStats], node_id: u32) -> f32 {
  let mut best = 0.0f32;
  let mut cur = node_id;
  for _ in 0..4 {
    if cur == NO_NODE || cur == 0 {
      break;
    }
    let ss = sib_stats[cur as usize];
    if ss.sibling_count >= 2 {
      let rep = (ss.same_sig_count as f32) / (ss.sibling_count as f32);
      let lnk = (ss.siblings_with_link as f32) / (ss.sibling_count as f32);
      let img_lnk = (ss.siblings_with_img_link as f32) / (ss.sibling_count as f32);
      let cnt_factor = ((ss.same_sig_count.saturating_sub(1)) as f32 / 3.0).min(1.0);
      let score = rep * cnt_factor * (0.55 * lnk + 0.45 * img_lnk);
      if score > best {
        best = score;
      }
    }
    cur = dom.nodes[cur as usize].parent;
  }
  best
}

fn find_best_container(dom: &ArenaDom, root_chars: u32) -> u32 {
  let mut best_id = 0u32;
  let mut best_score = 0.0f64;

  let n = dom.nodes.len();
  let mut penalized = vec![false; n];
  let inv_root = 1.0 / (root_chars as f64);
  for id in 0..n {
    let node = &dom.nodes[id];
    if node.tag == TagId::Text {
      continue;
    }
    let p_pen = if node.parent != NO_NODE {
      penalized[node.parent as usize]
    } else {
      false
    };
    if p_pen {
      penalized[id] = true;
      continue;
    }
    let mut self_pen = matches!(
      node.tag,
      TagId::Nav | TagId::Footer | TagId::Aside | TagId::Header | TagId::Dialog
    ) || (node.flags
      & (FLAG_ARIA_NAV
        | FLAG_ARIA_CONTENTINFO
        | FLAG_ARIA_COMPLEMENTARY
        | FLAG_ARIA_BANNER
        | FLAG_ARIA_DIALOG
        | FLAG_ARIA_MODAL))
      != 0;
    if !self_pen
      && (node.flags & HIDDEN_SPLIT_MASK) != 0
      && (node.sub_chars as f64) * inv_root < 0.35
    {
      self_pen = true;
    }
    if !self_pen
      && (node.flags & (FLAG_ATTR_MODAL_COOKIE | FLAG_ATTR_CAROUSEL_RECIRC | FLAG_ATTR_FOOTER_HARD))
        != 0
      && (node.sub_chars as f64) * inv_root < 0.45
    {
      self_pen = true;
    }
    if self_pen {
      penalized[id] = true;
      continue;
    }
    if node.sub_chars < 100
      || !matches!(
        node.tag,
        TagId::Main | TagId::Article | TagId::Section | TagId::Div | TagId::Td
      )
    {
      continue;
    }
    let share = (node.sub_chars as f64) * inv_root;
    if share > 0.92 {
      continue;
    }
    let lr = (node.sub_link_chars as f64) / (node.sub_chars.max(1) as f64);
    let nl = node.sub_chars.saturating_sub(node.sub_link_chars) as f64;
    let mut semantic_boost = if matches!(node.tag, TagId::Main | TagId::Article)
      || (node.flags & (FLAG_ARIA_MAIN | FLAG_ARIA_ARTICLE | FLAG_ITEMPROP_BODY)) != 0
    {
      1.6
    } else {
      1.0
    };
    if (node.flags & FLAG_ATTR_READ_POS) != 0 {
      semantic_boost *= 1.2;
    }
    if (node.flags & (FLAG_ATTR_READ_NEG | FLAG_ATTR_SIDEBAR_RELATED)) != 0 && share < 0.50 {
      semantic_boost *= 0.6;
    }
    let score = nl
      * (1.0 - lr).powi(2)
      * (1.0
        + 0.15 * (node.sub_p_count.min(20) as f64)
        + 0.08 * (node.sub_sent_punct.min(40) as f64))
      * semantic_boost;
    if score > best_score {
      best_score = score;
      best_id = id as u32;
    }
  }
  best_id
}

fn compute_linked_card_grids(dom: &ArenaDom, root_chars: u32) -> (Vec<u8>, Vec<f32>) {
  let n = dom.nodes.len();
  let mut in_grid = vec![0u8; n];
  let mut grid_lh_ratio = vec![0.0f32; n];
  let mut groups: Vec<(u64, u32, u32, u32, u32)> = Vec::with_capacity(16);

  for id in 0..n {
    let node = &dom.nodes[id];
    if !matches!(
      node.tag,
      TagId::Div | TagId::Section | TagId::Ul | TagId::Ol
    ) {
      continue;
    }
    if node.sub_table_count > 0 || node.sub_chars < 40 {
      continue;
    }
    if (node.sub_chars as u64) * 100 >= (root_chars as u64) * 45 {
      continue;
    }
    if node.sub_h1_count > 0 {
      continue;
    }

    groups.clear();
    let mut total_child_chars = 0u32;
    let mut ch = node.first_child;
    while ch != NO_NODE {
      let cn = &dom.nodes[ch as usize];
      if cn.tag != TagId::Text
        && cn.tag != TagId::Table
        && cn.sub_table_count == 0
        && cn.sub_chars >= 8
      {
        total_child_chars = total_child_chars.saturating_add(cn.sub_chars);
        let key = match cn.tag {
          TagId::Li => 0xCAFE_BABE_0000_0001u64,
          TagId::Article => 0xDEAD_BEEF_0000_0002u64 ^ cn.class_hash,
          TagId::A => 0xFACE_FEED_0000_0003u64 ^ cn.class_hash,
          _ => ((cn.tag as u64) << 48) ^ cn.class_hash,
        };
        let lh = if (cn.flags & FLAG_HAS_LINKED_HEADING) != 0 {
          1u32
        } else {
          0u32
        };
        if let Some(g) = groups.iter_mut().find(|g| g.0 == key) {
          g.1 += 1;
          g.2 = g.2.saturating_add(cn.sub_chars);
          g.3 = g.3.saturating_add(cn.sub_link_chars);
          g.4 += lh;
        } else if groups.len() < 16 {
          groups.push((key, 1, cn.sub_chars, cn.sub_link_chars, lh));
        }
      }
      ch = cn.next_sibling;
    }
    if total_child_chars == 0 {
      continue;
    }
    let mut matched_chars = 0u32;
    let mut best_lh_ratio = 0.0f32;
    for &(_, cnt, schars, slnk, lh_cnt) in &groups {
      if cnt >= 3 {
        let avg_c = schars / cnt;
        let avg_ld = slnk as f32 / schars.max(1) as f32;
        let link_cards = avg_ld >= 0.48 && avg_c <= 300;
        let lh_cards = lh_cnt * 4 >= cnt * 3 && avg_c <= 420 && avg_ld >= 0.22;
        if link_cards || lh_cards {
          matched_chars = matched_chars.saturating_add(schars);
          let r = lh_cnt as f32 / cnt as f32;
          if r > best_lh_ratio {
            best_lh_ratio = r;
          }
        }
      }
    }
    if (matched_chars as u64) * 100 >= (total_child_chars as u64) * 65 {
      in_grid[id] = 1;
      if best_lh_ratio > grid_lh_ratio[id] {
        grid_lh_ratio[id] = best_lh_ratio;
      }
    }
  }

  for id in 1..n {
    let p = dom.nodes[id].parent;
    if p != NO_NODE {
      if in_grid[p as usize] != 0 {
        in_grid[id] = 1;
      }
      if grid_lh_ratio[p as usize] > grid_lh_ratio[id] {
        grid_lh_ratio[id] = grid_lh_ratio[p as usize];
      }
    }
  }
  (in_grid, grid_lh_ratio)
}

fn compute_isomorphic_sidebars(dom: &ArenaDom, root_chars: u32) -> Vec<f32> {
  let n = dom.nodes.len();
  let mut scores = vec![0.0f32; n];
  if n <= 1 || root_chars < 400 {
    return scores;
  }

  let prose_score = |id: u32| -> f32 {
    let nd = &dom.nodes[id as usize];
    if nd.sub_chars == 0 {
      return 0.0;
    }
    let nl = nd.sub_chars.saturating_sub(nd.sub_link_chars) as f32;
    let ld = nd.sub_link_chars as f32 / nd.sub_chars.max(1) as f32;
    let p_bonus = (nd.sub_p_chars as f32) * 0.5;
    let sent_bonus = (nd.sub_sent_punct as f32) * 18.0;
    let h1_bonus = if nd.sub_h1_count > 0 { 120.0 } else { 0.0 };
    (nl + p_bonus + sent_bonus + h1_bonus) * (1.0 - ld).powi(2)
  };

  let start = dom
    .nodes
    .iter()
    .enumerate()
    .skip(1)
    .find_map(|(id, nd)| (nd.tag == TagId::Body).then_some(id as u32))
    .unwrap_or(0);

  let mut cur = start;
  for _ in 0..8 {
    let mut best_child = NO_NODE;
    let mut best_sc = 0.0f32;
    let mut total_sc = 0.0f32;
    let mut block_sibs = 0u32;

    let mut c = dom.nodes[cur as usize].first_child;
    while c != NO_NODE {
      let cn = &dom.nodes[c as usize];
      if cn.sub_chars > 0 && (cn.flags & HIDDEN_SPLIT_MASK) == 0 {
        let sc = prose_score(c);
        total_sc += sc;
        if cn.tag.is_block() {
          block_sibs += 1;
        }
        if sc > best_sc {
          best_sc = sc;
          best_child = c;
        }
      }
      c = cn.next_sibling;
    }

    if best_child == NO_NODE || total_sc <= 0.0 {
      break;
    }
    let bn = &dom.nodes[best_child as usize];
    let b_ld = bn.sub_link_chars as f32 / bn.sub_chars.max(1) as f32;
    let b_nl = bn.sub_chars.saturating_sub(bn.sub_link_chars);
    let cur_total = dom.nodes[cur as usize].sub_chars.max(1) as f32;

    let dominant_main = (bn.sub_p_chars >= 240 && b_ld < 0.30 && best_sc / total_sc >= 0.52)
      || (b_nl >= 420 && b_ld < 0.32 && best_sc / total_sc >= 0.56);

    if (2..=6).contains(&block_sibs) && dominant_main {
      let mut sib = dom.nodes[cur as usize].first_child;
      while sib != NO_NODE {
        if sib != best_child {
          let sn = &dom.nodes[sib as usize];
          if sn.tag.is_block()
            && sn.sub_chars >= 30
            && sn.sub_h1_count == 0
            && sn.sub_table_count == 0
            && (sn.flags & HIDDEN_SPLIT_MASK) == 0
          {
            let s_sc = prose_score(sib);
            let s_ld = sn.sub_link_chars as f32 / sn.sub_chars.max(1) as f32;
            let s_frac = sn.sub_chars as f32 / cur_total;
            let s_nl = sn.sub_chars.saturating_sub(sn.sub_link_chars);

            let mut rail_sc = 0.0f32;

            if s_frac < 0.55 && best_sc >= s_sc * 1.8 && (bn.sub_p_chars >= 180 || b_nl >= 250) {
              let mut child_sigs: [(u8, u64); 32] = [(0, 0); 32];
              let mut n_sig = 0usize;
              let mut ch = sn.first_child;
              for _ in 0..2 {
                if ch != NO_NODE
                  && dom.nodes[ch as usize].next_sibling == NO_NODE
                  && dom.nodes[ch as usize].tag.is_block()
                {
                  ch = dom.nodes[ch as usize].first_child;
                } else {
                  break;
                }
              }
              while ch != NO_NODE && n_sig < 32 {
                let cn = &dom.nodes[ch as usize];
                if cn.tag.is_block() && cn.sub_chars >= 15 && cn.class_hash != 0 {
                  child_sigs[n_sig] = (cn.tag as u8, cn.class_hash);
                  n_sig += 1;
                }
                ch = cn.next_sibling;
              }
              if n_sig >= 2 {
                let mut max_same = 0usize;
                for a in 0..n_sig {
                  let mut cnt = 1usize;
                  for b in (a + 1)..n_sig {
                    if child_sigs[a] == child_sigs[b] {
                      cnt += 1;
                    }
                  }
                  if cnt > max_same {
                    max_same = cnt;
                  }
                }
                let avg_widget_nl = s_nl / (n_sig as u32).max(1);
                if max_same >= 2
                  && avg_widget_nl < 220
                  && (sn.sub_p_chars <= bn.sub_p_chars / 2
                    || (bn.sub_p_chars == 0 && sn.sub_p_chars < 180))
                  && (s_ld >= 0.25
                    || sn.sub_form_ctrl_count >= 1
                    || sn.sub_li_count >= 4
                    || sn.sub_heading_count >= 2)
                {
                  rail_sc = 1.0;
                }
              }
            }

            if rail_sc < 0.85
              && b_ld < 0.26
              && s_frac < 0.56
              && best_sc >= s_sc * 2.2
              && s_ld >= 0.50
              && s_ld >= b_ld + 0.28
              && sn.sub_link_count >= 4
              && (sn.sub_p_chars < bn.sub_p_chars.max(250) / 2 || sn.sub_p_count <= 1)
            {
              rail_sc = 0.85;
            }

            if rail_sc < 0.75
              && bn.sub_h1_count > 0
              && s_ld >= 0.72
              && s_ld >= b_ld + 0.22
              && sn.sub_p_chars < 60
              && s_frac < 0.38
              && best_sc >= s_sc * 1.8
            {
              rail_sc = 0.75;
            }

            if rail_sc > scores[sib as usize] {
              scores[sib as usize] = rail_sc;
            }
          }
        }
        sib = dom.nodes[sib as usize].next_sibling;
      }
    }

    if matches!(
      bn.tag,
      TagId::Div
        | TagId::Section
        | TagId::Main
        | TagId::Article
        | TagId::Body
        | TagId::Td
        | TagId::Tr
        | TagId::Tbody
        | TagId::Table
    ) {
      cur = best_child;
    } else {
      break;
    }
  }

  for id in 1..n {
    let p = dom.nodes[id].parent;
    if p != NO_NODE && scores[p as usize] > scores[id] {
      scores[id] = scores[p as usize];
    }
  }
  scores
}

struct CollectScratch {
  stack: Vec<u32>,
  text: String,
  inline_runs: Vec<u32>,
  hidden_desc: Vec<u32>,
  block_nodes: Vec<u32>,
}

#[derive(Debug)]
struct RawBlock {
  node_id: u32,
  nodes_start: u32,
  nodes_len: u32,
  parent_id: u32,
  kind: BlockKind,
  text: BlockText,
  norm_hash: u64,
  depth: u16,
  ctx: AncestorCtx,
  chars: u32,
  words: u32,
  link_chars: u32,
  link_count: u16,
  sub_nodes: u32,
  digits: u32,
  punct: u32,
  sent_punct: u16,
  upper: u32,
  non_ascii: u32,
  sep_chars: u16,
  copy_sym: u8,
  img_count: u16,
  form_ctrl_count: u16,
  table_rows: u16,
  table_cols: u16,
  has_time: bool,
}

impl RawBlock {
  #[inline]
  fn link_ratio(&self) -> f32 {
    (self.link_chars as f32) / (self.chars.max(1) as f32)
  }

  #[inline]
  fn nonlink_chars(&self) -> u32 {
    self.chars.saturating_sub(self.link_chars)
  }
}

fn update_ctx(dom: &ArenaDom, id: u32, mut ctx: AncestorCtx, best_container: u32) -> AncestorCtx {
  let n = &dom.nodes[id as usize];
  if id == best_container && best_container != 0 {
    ctx.in_best_container = true;
  }
  if n.tag == TagId::Header || (n.flags & FLAG_ARIA_BANNER) != 0 {
    if (n.flags & FLAG_ARIA_BANNER) != 0 || !ctx.in_sectioning {
      ctx.in_header = true;
    } else {
      ctx.in_header_of_article = true;
    }
  }
  if n.tag == TagId::Footer || (n.flags & FLAG_ARIA_CONTENTINFO) != 0 {
    if (n.flags & FLAG_ARIA_CONTENTINFO) != 0 || !ctx.in_sectioning {
      ctx.in_footer = true;
    } else {
      ctx.in_header_of_article = true;
    }
  }
  if matches!(
    n.tag,
    TagId::Article | TagId::Main | TagId::Section | TagId::Aside | TagId::Nav
  ) {
    ctx.in_sectioning = true;
  }
  if n.tag == TagId::Main || (n.flags & FLAG_ARIA_MAIN) != 0 {
    ctx.in_main = true;
  }
  if n.tag == TagId::Article || (n.flags & (FLAG_ARIA_ARTICLE | FLAG_ITEMPROP_BODY)) != 0 {
    ctx.in_article = true;
  }
  if n.tag == TagId::Nav || (n.flags & FLAG_ARIA_NAV) != 0 {
    ctx.in_nav = true;
  }
  if n.tag == TagId::Aside || (n.flags & FLAG_ARIA_COMPLEMENTARY) != 0 {
    ctx.in_aside = true;
  }
  if n.tag == TagId::Dialog || (n.flags & (FLAG_ARIA_DIALOG | FLAG_ARIA_MODAL)) != 0 {
    ctx.in_dialog = true;
  }
  if (n.tag == TagId::Form || n.tag == TagId::Fieldset) && !ctx.in_form {
    ctx.in_form = true;
    ctx.form_chars = n.sub_chars;
  }
  if n.tag == TagId::Label {
    ctx.in_label = true;
  }
  if (n.flags & FLAG_ARIA_SEARCH_STATUS) != 0 {
    ctx.in_search_status = true;
  }
  if (n.flags & FLAG_ARIA_TABLIST) != 0 {
    ctx.in_tablist = true;
  }
  if (n.flags & FLAG_STYLE_FIXED) != 0 {
    ctx.in_fixed = true;
  }
  if n.tag == TagId::Address {
    ctx.in_address = true;
  }
  let mut self_non_aria_hidden = false;
  if (n.flags & FLAG_STYLE_HIDDEN) != 0 {
    ctx.in_style_hidden = true;
    self_non_aria_hidden = true;
  }
  if (n.flags & FLAG_STYLE_OPACITY_ZERO) != 0 {
    ctx.in_opacity_zero = true;
    // Framer Motion SSR emits opacity:0 before JS hydration.
    if n.sub_h1_count == 0 && n.sub_table_count == 0 && n.sub_chars < 220 {
      ctx.in_style_hidden = true;
      self_non_aria_hidden = true;
    }
  }
  if (n.flags & FLAG_HIDDEN_ATTR) != 0 {
    ctx.in_attr_hidden = true;
    self_non_aria_hidden = true;
  }
  if (n.flags & FLAG_ARIA_HIDDEN) != 0 {
    ctx.in_aria_hidden = true;
    ctx.aria_hidden_chars = if ctx.aria_hidden_chars == 0 {
      n.sub_chars
    } else {
      ctx.aria_hidden_chars.min(n.sub_chars)
    };
  }
  if (n.flags & FLAG_CSS_CLASS_HIDDEN) != 0 {
    ctx.in_css_hidden = true;
    self_non_aria_hidden = true;
  }
  if (n.flags & FLAG_DATA_NOSNIPPET) != 0 {
    ctx.in_data_nosnippet = true;
    self_non_aria_hidden = true;
  }
  if (n.flags & FLAG_CLOSED_DIALOG) != 0 {
    ctx.in_closed_dialog = true;
    self_non_aria_hidden = true;
  }
  if (n.flags & FLAG_COLLAPSED_TAB) != 0 {
    ctx.in_collapsed_tab = true;
    self_non_aria_hidden = true;
  }
  if self_non_aria_hidden {
    ctx.hidden_anc_chars = if ctx.hidden_anc_chars == 0 {
      n.sub_chars
    } else {
      ctx.hidden_anc_chars.min(n.sub_chars)
    };
  }
  let track = |present: &mut bool, chars: &mut u32| {
    *present = true;
    *chars = if *chars == 0 {
      n.sub_chars
    } else {
      (*chars).min(n.sub_chars)
    };
  };
  if (n.flags & FLAG_ATTR_MODAL_COOKIE) != 0 {
    track(&mut ctx.in_attr_cookie, &mut ctx.attr_cookie_chars);
  }
  if (n.flags & FLAG_ATTR_CAROUSEL_RECIRC) != 0 {
    track(&mut ctx.in_attr_recirc, &mut ctx.attr_recirc_chars);
  }
  if (n.flags & FLAG_ATTR_FOOTER_HARD) != 0 {
    track(&mut ctx.in_attr_footer_hard, &mut ctx.attr_footer_chars);
  }
  if (n.flags & FLAG_ATTR_SIDEBAR_RELATED) != 0 {
    track(&mut ctx.in_attr_sidebar, &mut ctx.attr_sidebar_chars);
  }
  if (n.flags & FLAG_ATTR_READ_POS) != 0 {
    ctx.in_attr_read_pos = true;
  }
  if (n.flags & FLAG_ATTR_READ_NEG) != 0 {
    ctx.in_attr_read_neg = true;
  }
  if n.tag == TagId::Dl {
    ctx.in_dl = true;
  }
  if n.tag == TagId::Button {
    ctx.in_button = true;
  }
  if matches!(n.tag, TagId::Details | TagId::Summary)
    || (n.flags & FLAG_IS_BUTTON_ACCORDION_BADGE) != 0
    || ((n.tag == TagId::Button || ctx.in_button) && (n.flags & FLAG_HAS_BADGE_CLASS) != 0)
  {
    ctx.in_button_accordion_badge = true;
  }
  if (n.flags & (FLAG_STYLE_FIXED | FLAG_TW_STICKY_FIXED)) != 0 {
    track(&mut ctx.in_tw_sticky_fixed, &mut ctx.sticky_fixed_chars);
  }
  if n.tag == TagId::A && (n.flags & FLAG_HAS_HREF) != 0 {
    let is_frag = (n.flags & FLAG_FRAGMENT_HREF) != 0;
    if !is_frag {
      ctx.in_non_frag_link = true;
    }
    if !(is_frag && (n.sub_heading_count > 0 || has_heading_ancestor(dom, id))) {
      ctx.in_link = true;
    }
  }
  if (n.flags & (FLAG_REL_BOOKMARK | FLAG_REL_NOFOLLOW)) != 0 {
    ctx.in_rel_bookmark = true;
  }
  if (n.flags & FLAG_HAS_CHECKBOX) != 0 {
    ctx.has_checkbox_anc = true;
  }
  if (n.flags & FLAG_ARIA_POPUP_EXP) != 0 {
    ctx.in_aria_popup = true;
  }
  ctx
}

fn table_has_header(dom: &ArenaDom, table_id: u32) -> bool {
  let mut stack = Vec::with_capacity(16);
  let mut ch = dom.nodes[table_id as usize].first_child;
  while ch != NO_NODE {
    stack.push(ch);
    ch = dom.nodes[ch as usize].next_sibling;
  }
  while let Some(id) = stack.pop() {
    let n = &dom.nodes[id as usize];
    match n.tag {
      TagId::Thead | TagId::Th => return true,
      TagId::Table | TagId::Td | TagId::Text => continue,
      _ => {
        let mut child = n.first_child;
        while child != NO_NODE {
          stack.push(child);
          child = dom.nodes[child as usize].next_sibling;
        }
      }
    }
  }
  false
}

fn is_layout_table(dom: &ArenaDom, id: u32, n: &super::dom::Node, root_chars: u32) -> bool {
  if (n.flags & FLAG_ROLE_PRESENTATION) != 0 {
    return true;
  }
  if table_has_header(dom, id) {
    return false;
  }
  if n.sub_table_count > 1 {
    return true;
  }
  let share = (n.sub_chars as f32) / (root_chars.max(1) as f32);
  share > 0.65 && n.sub_heading_count >= 2 && n.sub_p_count >= 5
}

fn collect_raw_blocks(
  dom: &ArenaDom,
  id: u32,
  parent_ctx: AncestorCtx,
  root_chars: u32,
  best_container: u32,
  scratch: &mut CollectScratch,
  out: &mut Vec<RawBlock>,
) {
  let n = &dom.nodes[id as usize];
  if n.sub_chars == 0 || (n.flags & FLAG_KATEX_VISUAL) != 0 {
    return;
  }

  let ctx = update_ctx(dom, id, parent_ctx, best_container);

  match n.tag {
    TagId::Pre => {
      emit_node_block(dom, id, BlockKind::Code, ctx, true, scratch, out);
      return;
    }
    TagId::Table => {
      if !is_layout_table(dom, id, n, root_chars) {
        emit_table_block(dom, id, ctx, scratch, out);
        return;
      }
    }
    TagId::H1 | TagId::H2 | TagId::H3 | TagId::H4 | TagId::H5 | TagId::H6 => {
      if !n.has_block_child || n.sub_chars <= 300 {
        emit_node_block_splitting_hidden(
          dom,
          id,
          BlockKind::Heading(n.tag.heading_level()),
          ctx,
          scratch,
          out,
        );
        return;
      }
    }
    TagId::P => {
      if !n.has_block_child {
        emit_node_block_splitting_hidden(dom, id, BlockKind::Paragraph, ctx, scratch, out);
        return;
      }
    }
    TagId::Li => {
      if n.sub_chars <= 450
        && n.sub_table_count == 0
        && n.sub_code_count == 0
        && n.sub_li_count <= 1
      {
        emit_node_block_splitting_hidden(dom, id, BlockKind::ListItem, ctx, scratch, out);
        return;
      }
    }
    TagId::Blockquote => {
      if n.sub_chars <= 800 && n.sub_table_count == 0 && n.sub_code_count == 0 {
        emit_node_block_splitting_hidden(dom, id, BlockKind::Quote, ctx, scratch, out);
        return;
      }
    }
    TagId::Figcaption
    | TagId::Dt
    | TagId::Dd
    | TagId::Address
    | TagId::Summary
    | TagId::Caption
      if !n.has_block_child =>
    {
      emit_node_block_splitting_hidden(dom, id, BlockKind::TextBlock, ctx, scratch, out);
      return;
    }
    _ => {}
  }

  if n.tag == TagId::Button && !n.has_block_child {
    emit_node_block_splitting_hidden(dom, id, BlockKind::DirectInline, ctx, scratch, out);
    return;
  }
  if id != 0 && n.tag.is_block() && !n.has_block_child && n.sub_form_ctrl_count == 0 {
    emit_node_block_splitting_hidden(dom, id, BlockKind::TextBlock, ctx, scratch, out);
    return;
  }

  let run_base = scratch.inline_runs.len();
  let mut ch = n.first_child;
  while ch != NO_NODE {
    let cn = &dom.nodes[ch as usize];
    if cn.tag.is_block()
      || cn.has_block_child
      || (cn.tag == TagId::Button && cn.sub_chars > 0)
      || ((cn.flags & HIDDEN_SPLIT_MASK) != 0 && !parent_is_small_hidden(ctx, root_chars))
    {
      if scratch.inline_runs.len() > run_base {
        flush_inline_run(dom, id, run_base, ctx, scratch, out);
        scratch.inline_runs.truncate(run_base);
      }
      collect_raw_blocks(dom, ch, ctx, root_chars, best_container, scratch, out);
    } else if cn.sub_chars > 0 && (cn.flags & FLAG_KATEX_VISUAL) == 0 {
      scratch.inline_runs.push(ch);
    }
    ch = cn.next_sibling;
  }
  if scratch.inline_runs.len() > run_base {
    flush_inline_run(dom, id, run_base, ctx, scratch, out);
    scratch.inline_runs.truncate(run_base);
  }
}

#[inline]
fn parent_is_hidden(ctx: AncestorCtx) -> bool {
  ctx.in_style_hidden
    || ctx.in_attr_hidden
    || ctx.in_aria_hidden
    || ctx.in_css_hidden
    || ctx.in_closed_dialog
    || ctx.in_data_nosnippet
    || ctx.in_collapsed_tab
}

#[inline]
fn parent_is_small_hidden(ctx: AncestorCtx, root_chars: u32) -> bool {
  let limit = (root_chars as u64).saturating_mul(35);
  let small_non_aria =
    ctx.hidden_anc_chars > 0 && (ctx.hidden_anc_chars as u64).saturating_mul(100) < limit;
  let small_aria = ctx.in_aria_hidden && (ctx.aria_hidden_chars as u64).saturating_mul(100) < limit;
  small_non_aria || small_aria
}

#[inline]
fn make_raw_block_from_node(
  dom: &ArenaDom,
  id: u32,
  nodes_start: u32,
  nodes_len: u32,
  kind: BlockKind,
  text: BlockText,
  ctx: AncestorCtx,
) -> RawBlock {
  let n = &dom.nodes[id as usize];
  let chars = n.sub_chars;
  let eff_link_chars = if ctx.in_link {
    chars
  } else {
    n.sub_link_chars.min(chars)
  };
  let eff_link_count = if ctx.in_link {
    n.sub_link_count.max(1)
  } else {
    n.sub_link_count
  };
  let norm_hash = norm_text_hash(&text);
  RawBlock {
    node_id: id,
    nodes_start,
    nodes_len,
    parent_id: n.parent,
    kind,
    text,
    norm_hash,
    depth: n.depth,
    ctx,
    chars,
    words: n.sub_words,
    link_chars: eff_link_chars,
    link_count: eff_link_count,
    sub_nodes: n.sub_nodes,
    digits: n.sub_digits,
    punct: n.sub_punct,
    sent_punct: n.sub_sent_punct,
    upper: n.sub_upper,
    non_ascii: n.sub_non_ascii,
    sep_chars: n.sub_sep_chars,
    copy_sym: n.sub_copy_sym,
    img_count: n.sub_img_count,
    form_ctrl_count: n.sub_form_ctrl_count,
    table_rows: 0,
    table_cols: 0,
    has_time: (n.flags & FLAG_HAS_TIME) != 0,
  }
}

fn emit_node_block_splitting_hidden(
  dom: &ArenaDom,
  id: u32,
  kind: BlockKind,
  ctx: AncestorCtx,
  scratch: &mut CollectScratch,
  out: &mut Vec<RawBlock>,
) {
  if parent_is_hidden(ctx) {
    emit_node_block(dom, id, kind, ctx, false, scratch, out);
    return;
  }
  scratch.text.clear();
  let hid_base = scratch.hidden_desc.len();
  collect_visible_and_find_hidden(
    dom,
    id,
    &mut scratch.stack,
    &mut scratch.text,
    &mut scratch.hidden_desc,
  );
  let trimmed = scratch.text.trim();
  if !trimmed.is_empty() {
    let bt = BlockText::from_str_slice(trimmed);
    let nodes_start = scratch.block_nodes.len() as u32;
    scratch.block_nodes.push(id);
    if scratch.hidden_desc.len() == hid_base {
      out.push(make_raw_block_from_node(
        dom,
        id,
        nodes_start,
        1,
        kind,
        bt,
        ctx,
      ));
    } else {
      let n = &dom.nodes[id as usize];
      let mut hid_link_chars = 0u32;
      for &hd in &scratch.hidden_desc[hid_base..] {
        hid_link_chars = hid_link_chars.saturating_add(dom.nodes[hd as usize].sub_link_chars);
      }
      let rb = make_raw_block_from_text(
        id,
        nodes_start,
        1,
        n.parent,
        kind,
        bt,
        n.depth,
        ctx,
        n.sub_link_chars.saturating_sub(hid_link_chars),
        n.sub_link_count,
        n.sub_nodes,
        n.sub_img_count,
        n.sub_form_ctrl_count,
      );
      out.push(rb);
    }
  }
  let hid_end = scratch.hidden_desc.len();
  for idx in hid_base..hid_end {
    let hd = scratch.hidden_desc[idx];
    let hctx = update_ctx(dom, hd, ctx, 0);
    emit_node_block(dom, hd, BlockKind::DirectInline, hctx, false, scratch, out);
  }
  scratch.hidden_desc.truncate(hid_base);
}

fn collect_visible_and_find_hidden(
  dom: &ArenaDom,
  root: u32,
  stack: &mut Vec<u32>,
  out: &mut String,
  hidden_out: &mut Vec<u32>,
) {
  stack.clear();
  stack.push(root);
  while let Some(id) = stack.pop() {
    let n = &dom.nodes[id as usize];
    if id != root && (n.flags & FLAG_KATEX_VISUAL) != 0 {
      continue;
    }
    if id != root && (n.flags & HIDDEN_SPLIT_MASK) != 0 {
      if n.sub_chars > 0 {
        hidden_out.push(id);
      }
      continue;
    }
    if n.tag == TagId::Text {
      let txt = dom.node_text(id);
      if !out.is_empty()
        && !super::dom::str_ends_with_ws(out)
        && !super::dom::str_starts_with_ws(txt)
      {
        out.push(' ');
      }
      append_collapsed_ws(txt, out);
      continue;
    }
    if id != root && n.tag.is_block() && !out.is_empty() && !super::dom::str_ends_with_ws(out) {
      out.push(' ');
    }
    let mut ch = n.first_child;
    let start = stack.len();
    while ch != NO_NODE {
      stack.push(ch);
      ch = dom.nodes[ch as usize].next_sibling;
    }
    stack[start..].reverse();
  }
}

fn emit_node_block(
  dom: &ArenaDom,
  id: u32,
  kind: BlockKind,
  ctx: AncestorCtx,
  preserve_ws: bool,
  scratch: &mut CollectScratch,
  out: &mut Vec<RawBlock>,
) {
  scratch.text.clear();
  dom.collect_text_with_stack(id, preserve_ws, &mut scratch.stack, &mut scratch.text);
  let trimmed = if preserve_ws {
    scratch.text.trim_matches(|c| c == '\r' || c == '\n')
  } else {
    scratch.text.trim()
  };
  if trimmed.is_empty() {
    return;
  }
  let bt = BlockText::from_str_slice(trimmed);
  let nodes_start = scratch.block_nodes.len() as u32;
  scratch.block_nodes.push(id);
  out.push(make_raw_block_from_node(
    dom,
    id,
    nodes_start,
    1,
    kind,
    bt,
    ctx,
  ));
}

fn emit_table_block(
  dom: &ArenaDom,
  id: u32,
  ctx: AncestorCtx,
  scratch: &mut CollectScratch,
  out: &mut Vec<RawBlock>,
) {
  let mut rows: Vec<Vec<String>> = Vec::new();
  let mut skipped_hidden = false;
  let mut hid_link_chars = 0u32;
  let mut hid_link_count = 0u16;
  collect_table_rows(
    dom,
    id,
    &mut scratch.stack,
    &mut rows,
    &mut skipped_hidden,
    &mut hid_link_chars,
    &mut hid_link_count,
  );
  if rows.is_empty() {
    return;
  }
  let max_cols = rows.iter().map(|r| r.len()).max().unwrap_or(0);
  if max_cols == 0 {
    return;
  }
  let mut md = String::new();
  for (ri, row) in rows.iter().enumerate() {
    if ri > 0 {
      md.push('\n');
    }
    let mut first_cell = true;
    for cell in row {
      if cell.is_empty() {
        continue;
      }
      if !first_cell {
        md.push('\t');
      }
      md.push_str(cell);
      first_cell = false;
    }
  }
  if md.trim().is_empty() {
    return;
  }
  let nodes_start = scratch.block_nodes.len() as u32;
  scratch.block_nodes.push(id);
  let mut rb = if skipped_hidden {
    let n = &dom.nodes[id as usize];
    make_raw_block_from_text(
      id,
      nodes_start,
      1,
      n.parent,
      BlockKind::Table,
      BlockText::from_string(md),
      n.depth,
      ctx,
      n.sub_link_chars.saturating_sub(hid_link_chars),
      n.sub_link_count.saturating_sub(hid_link_count),
      n.sub_nodes,
      n.sub_img_count,
      n.sub_form_ctrl_count,
    )
  } else {
    make_raw_block_from_node(
      dom,
      id,
      nodes_start,
      1,
      BlockKind::Table,
      BlockText::from_string(md),
      ctx,
    )
  };
  rb.table_rows = rows.len().min(u16::MAX as usize) as u16;
  rb.table_cols = max_cols.min(u16::MAX as usize) as u16;
  out.push(rb);
}

fn collect_table_rows(
  dom: &ArenaDom,
  node_id: u32,
  scratch: &mut Vec<u32>,
  rows: &mut Vec<Vec<String>>,
  skipped_hidden: &mut bool,
  hid_link_chars: &mut u32,
  hid_link_count: &mut u16,
) {
  let n = &dom.nodes[node_id as usize];
  if (n.flags & (HIDDEN_SPLIT_MASK | FLAG_KATEX_VISUAL)) != 0 {
    *skipped_hidden = true;
    *hid_link_chars = hid_link_chars.saturating_add(n.sub_link_chars);
    *hid_link_count = hid_link_count.saturating_add(n.sub_link_count);
    return;
  }
  if n.tag == TagId::Tr {
    let mut cells = Vec::new();
    let mut ch = n.first_child;
    while ch != NO_NODE {
      let cn = &dom.nodes[ch as usize];
      if matches!(cn.tag, TagId::Td | TagId::Th) {
        if (cn.flags & (HIDDEN_SPLIT_MASK | FLAG_KATEX_VISUAL)) != 0 {
          *skipped_hidden = true;
          *hid_link_chars = hid_link_chars.saturating_add(cn.sub_link_chars);
          *hid_link_count = hid_link_count.saturating_add(cn.sub_link_count);
        } else {
          let mut cell_txt = String::new();
          let mut hid = Vec::new();
          collect_visible_and_find_hidden(dom, ch, scratch, &mut cell_txt, &mut hid);
          if !hid.is_empty() {
            *skipped_hidden = true;
            for hd in hid {
              *hid_link_chars =
                hid_link_chars.saturating_add(dom.nodes[hd as usize].sub_link_chars);
              *hid_link_count =
                hid_link_count.saturating_add(dom.nodes[hd as usize].sub_link_count);
            }
          }
          cells.push(cell_txt.trim().to_string());
        }
      }
      ch = cn.next_sibling;
    }
    if cells.iter().any(|c| !c.is_empty()) {
      rows.push(cells);
    }
    return;
  }
  let mut ch = n.first_child;
  while ch != NO_NODE {
    collect_table_rows(
      dom,
      ch,
      scratch,
      rows,
      skipped_hidden,
      hid_link_chars,
      hid_link_count,
    );
    ch = dom.nodes[ch as usize].next_sibling;
  }
}

fn flush_inline_run(
  dom: &ArenaDom,
  parent_id: u32,
  run_base: usize,
  ctx: AncestorCtx,
  scratch: &mut CollectScratch,
  out: &mut Vec<RawBlock>,
) {
  let run_end = scratch.inline_runs.len();
  if run_base >= run_end {
    return;
  }
  scratch.text.clear();
  let mut link_chars = 0u32;
  let mut link_count = 0u16;
  let mut sub_nodes = 0u32;
  let mut img_count = 0u16;
  let mut form_ctrl = 0u16;
  let mut all_in_link = true;
  let mut any_rel_bookmark = false;
  let mut any_label = false;
  let mut any_popup = false;
  let hid_base = scratch.hidden_desc.len();

  for ri in run_base..run_end {
    let nid = scratch.inline_runs[ri];
    let n = &dom.nodes[nid as usize];
    let is_heading_fragment = (n.flags & FLAG_FRAGMENT_HREF) != 0
      && (n.sub_heading_count > 0 || has_heading_ancestor(dom, nid));
    let is_link = n.tag == TagId::A && (n.flags & FLAG_HAS_HREF) != 0 && !is_heading_fragment;
    if !is_link && n.sub_chars > 0 {
      all_in_link = false;
    }
    if (n.flags & (FLAG_REL_BOOKMARK | FLAG_REL_NOFOLLOW)) != 0 {
      any_rel_bookmark = true;
    }
    if n.tag == TagId::Label {
      any_label = true;
    }
    if (n.flags & FLAG_ARIA_POPUP_EXP) != 0 {
      any_popup = true;
    }
    if !scratch.text.is_empty() && !scratch.text.ends_with(' ') {
      scratch.text.push(' ');
    }
    let hid_before = scratch.hidden_desc.len();
    if parent_is_hidden(ctx) {
      dom.collect_text_with_stack(nid, false, &mut scratch.stack, &mut scratch.text);
    } else {
      collect_visible_and_find_hidden(
        dom,
        nid,
        &mut scratch.stack,
        &mut scratch.text,
        &mut scratch.hidden_desc,
      );
    }
    let mut hid_lc = 0u32;
    let mut hid_lcnt = 0u16;
    for &hd in &scratch.hidden_desc[hid_before..] {
      hid_lc = hid_lc.saturating_add(dom.nodes[hd as usize].sub_link_chars);
      hid_lcnt = hid_lcnt.saturating_add(dom.nodes[hd as usize].sub_link_count);
    }
    link_chars = link_chars.saturating_add(n.sub_link_chars.saturating_sub(hid_lc));
    link_count = link_count.saturating_add(n.sub_link_count.saturating_sub(hid_lcnt));
    sub_nodes = sub_nodes.saturating_add(n.sub_nodes);
    img_count = img_count.saturating_add(n.sub_img_count);
    form_ctrl = form_ctrl.saturating_add(n.sub_form_ctrl_count);
  }

  let trimmed = scratch.text.trim();
  if !trimmed.is_empty() {
    let mut rctx = ctx;
    if all_in_link {
      rctx.in_link = true;
    }
    if any_rel_bookmark {
      rctx.in_rel_bookmark = true;
    }
    if any_label {
      rctx.in_label = true;
    }
    if any_popup {
      rctx.in_aria_popup = true;
    }
    let first_id = scratch.inline_runs[run_base];
    let depth = dom.nodes[first_id as usize].depth;
    let bt = BlockText::from_str_slice(trimmed);
    let nodes_start = scratch.block_nodes.len() as u32;
    scratch
      .block_nodes
      .extend_from_slice(&scratch.inline_runs[run_base..run_end]);
    let nodes_len = (run_end - run_base) as u32;
    out.push(make_raw_block_from_text(
      first_id,
      nodes_start,
      nodes_len,
      parent_id,
      BlockKind::DirectInline,
      bt,
      depth,
      rctx,
      link_chars,
      link_count,
      sub_nodes,
      img_count,
      form_ctrl,
    ));
  }

  let hid_end = scratch.hidden_desc.len();
  for idx in hid_base..hid_end {
    let hd = scratch.hidden_desc[idx];
    let hctx = update_ctx(dom, hd, ctx, 0);
    emit_node_block(dom, hd, BlockKind::DirectInline, hctx, false, scratch, out);
  }
  scratch.hidden_desc.truncate(hid_base);
}

#[allow(clippy::too_many_arguments)]
fn make_raw_block_from_text(
  node_id: u32,
  nodes_start: u32,
  nodes_len: u32,
  parent_id: u32,
  kind: BlockKind,
  text: BlockText,
  depth: u16,
  ctx: AncestorCtx,
  link_chars: u32,
  link_count: u16,
  sub_nodes: u32,
  img_count: u16,
  form_ctrl_count: u16,
) -> RawBlock {
  let st = count_text_stats(&text);
  let chars = st.chars;
  let words = st.words;
  let digits = st.digits;
  let punct = st.punct;
  let sent_punct = st.sent_punct;
  let upper = st.upper;
  let non_ascii = st.non_ascii;
  let sep_chars = st.sep_chars;
  let copy_sym = st.copy_sym;

  let eff_link_chars = if ctx.in_link {
    chars
  } else {
    link_chars.min(chars)
  };
  let eff_link_count = if ctx.in_link {
    link_count.max(1)
  } else {
    link_count
  };
  let norm_hash = norm_text_hash(&text);

  RawBlock {
    node_id,
    nodes_start,
    nodes_len,
    parent_id,
    kind,
    text,
    norm_hash,
    depth,
    ctx,
    chars,
    words,
    link_chars: eff_link_chars,
    link_count: eff_link_count,
    sub_nodes,
    digits,
    punct,
    sent_punct,
    upper,
    non_ascii,
    sep_chars,
    copy_sym,
    img_count,
    form_ctrl_count,
    table_rows: 0,
    table_cols: 0,
    has_time: false,
  }
}

#[inline]
fn contains_whole_ascii_token(hay: &[u8], needle: &[u8]) -> bool {
  if needle.is_empty() || hay.len() < needle.len() {
    return false;
  }
  let mut i = 0usize;
  while i + needle.len() <= hay.len() {
    if &hay[i..i + needle.len()] == needle {
      let left_ok = i == 0 || !hay[i - 1].is_ascii_alphanumeric();
      let right_ok =
        i + needle.len() == hay.len() || !hay[i + needle.len()].is_ascii_alphanumeric();
      if left_ok && right_ok {
        return true;
      }
    }
    i += 1;
  }
  false
}

#[inline]
fn starts_with_measurement_unit(rem: &[u8]) -> bool {
  const UNITS: &[&[u8]] = &[
    b"GB", b"MB", b"TB", b"KB", b"GiB", b"MiB", b"ms", b"Hz", b"GHz", b"MHz", b"px", b"mm", b"cm",
    b"kg", b"lb", b"lbs", b"oz", b"mAh", b"Wh", b"kW", b"Mbps", b"Gbps", b"req/s", b"ops/s",
  ];
  for unit in UNITS {
    if rem.len() >= unit.len()
      && &rem[..unit.len()] == *unit
      && (rem.len() == unit.len() || !rem[unit.len()].is_ascii_alphanumeric())
    {
      return true;
    }
  }
  false
}

#[inline]
fn compute_structured_kv_or_price(
  text: &str,
  chars: u32,
  sub_code_count: u16,
  is_code_block: bool,
) -> (f32, bool) {
  let scan_len = text.floor_char_boundary(text.len().min(320));
  let head = &text[..scan_len];
  let slice = head.as_bytes();

  let mut has_price = false;
  let mut has_semver_or_code = sub_code_count > 0 && !is_code_block;
  let mut has_kv_colon = false;
  let mut has_unit_or_metric = false;

  let mut i = 0usize;
  let mut colon_seen = false;
  let mut words_before_colon = 0u8;
  let mut in_word = false;

  while i < scan_len {
    let b = slice[i];
    if b.is_ascii_alphanumeric() {
      if !in_word && !colon_seen {
        words_before_colon = words_before_colon.saturating_add(1);
        in_word = true;
      }
    } else {
      in_word = false;
    }

    let next_digit_after = |idx: usize| -> bool {
      idx < scan_len
        && (slice[idx].is_ascii_digit()
          || (slice[idx] == b' ' && idx + 1 < scan_len && slice[idx + 1].is_ascii_digit()))
    };
    if (b == b'$' && (next_digit_after(i + 1) || (i > 0 && slice[i - 1].is_ascii_digit())))
      || (b == 0xC2
        && i + 1 < scan_len
        && (slice[i + 1] == 0xA3 || slice[i + 1] == 0xA5)
        && next_digit_after(i + 2))
      || (b == 0xE2
        && i + 2 < scan_len
        && slice[i + 1] == 0x82
        && (slice[i + 2] == 0xAC || slice[i + 2] == 0xB9)
        && next_digit_after(i + 3))
    {
      has_price = true;
    }

    if !colon_seen
      && chars <= 84
      && b == b':'
      && (2..=28).contains(&i)
      && (1..=3).contains(&words_before_colon)
      && i + 2 < scan_len
      && slice[i + 1] == b' '
    {
      let label_is_year = i == 4 && slice[0..4].iter().all(u8::is_ascii_digit);
      let rest = &slice[i + 2..];
      if !label_is_year && rest.len() <= 44 && rest.iter().any(u8::is_ascii_alphanumeric) {
        has_kv_colon = true;
        colon_seen = true;
      }
    }

    if b.is_ascii_digit() {
      let d_start = i;
      let mut j = i;
      let mut dots = 0u8;
      let mut hyphens = 0u8;
      while j < scan_len
        && (slice[j].is_ascii_digit() || slice[j] == b'.' || slice[j] == b'-' || slice[j] == b',')
      {
        if slice[j] == b'.' {
          dots = dots.saturating_add(1);
        } else if slice[j] == b'-' {
          hyphens = hyphens.saturating_add(1);
        }
        j += 1;
      }
      if (dots >= 2 && j > d_start + 3 && slice[j - 1].is_ascii_digit())
        || (dots == 1
          && d_start > 0
          && (slice[d_start - 1] == b'v' || slice[d_start - 1] == b'V')
          && (d_start == 1 || !slice[d_start - 2].is_ascii_alphanumeric()))
      {
        has_semver_or_code = true;
      }
      if hyphens == 2
        && j - d_start == 10
        && slice[d_start + 4] == b'-'
        && slice[d_start + 7] == b'-'
      {
        has_unit_or_metric = true;
      }

      let mut u = j;
      if u < scan_len && slice[u] == b' ' {
        u += 1;
      }
      if u < scan_len {
        let rem = &slice[u..];
        if rem.starts_with(b"%") {
          has_unit_or_metric = true;
        } else if rem.starts_with(b"/mo")
          || rem.starts_with(b"/yr")
          || rem.starts_with(b"/user")
          || rem.starts_with(b"/seat")
          || rem.starts_with(b"USD")
          || rem.starts_with(b"EUR")
          || rem.starts_with(b"GBP")
        {
          has_price = true;
        } else if rem.starts_with(b"/5")
          || rem.starts_with(b"/10")
          || starts_with_measurement_unit(rem)
        {
          has_unit_or_metric = true;
        }
      }
      i = j;
      continue;
    }

    i += 1;
  }

  if !has_semver_or_code
    && chars <= 160
    && (head.contains("Apache-2")
      || contains_whole_ascii_token(slice, b"MIT")
      || head.contains("BSD-")
      || head.contains("GPL-")
      || head.contains("CC-BY")
      || head.contains("MPL-2")
      || head.contains("LGPL"))
  {
    has_semver_or_code = true;
  }

  let mut score = 0.0f32;
  if has_price {
    score += 0.50;
  }
  if has_semver_or_code {
    score += 0.40;
  }
  if has_kv_colon {
    score += 0.40;
  }
  if has_unit_or_metric {
    score += 0.35;
  }
  if chars > 400 {
    score *= 0.5;
  }
  (score.min(1.0), has_kv_colon)
}
