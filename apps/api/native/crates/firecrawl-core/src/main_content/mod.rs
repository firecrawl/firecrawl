mod dom;
mod features;
mod gbdt;
mod model_weights;

use features::{BlockKind, ExtractedBlocks};
use rustc_hash::FxHashMap;

const EXPLICIT_HIDDEN_FLAGS: u64 = dom::FLAG_STYLE_HIDDEN
  | dom::FLAG_HIDDEN_ATTR
  | dom::FLAG_ARIA_HIDDEN
  | dom::FLAG_CSS_CLASS_HIDDEN
  | dom::FLAG_KATEX_VISUAL;

const EXPLICIT_HIDDEN_NON_ARIA_FLAGS: u64 = dom::FLAG_STYLE_HIDDEN
  | dom::FLAG_HIDDEN_ATTR
  | dom::FLAG_CSS_CLASS_HIDDEN
  | dom::FLAG_KATEX_VISUAL;

const ZERO_TEXT_CHROME_FLAGS: u64 = dom::FLAG_STYLE_HIDDEN
  | dom::FLAG_HIDDEN_ATTR
  | dom::FLAG_CSS_CLASS_HIDDEN
  | dom::FLAG_ATTR_MODAL_COOKIE
  | dom::FLAG_ATTR_FOOTER_HARD
  | dom::FLAG_ARIA_BANNER
  | dom::FLAG_ARIA_NAV
  | dom::FLAG_ARIA_COMPLEMENTARY
  | dom::FLAG_ARIA_CONTENTINFO;

const CHROME_OR_HIDDEN_FLAGS: u64 = ZERO_TEXT_CHROME_FLAGS
  | dom::FLAG_ARIA_HIDDEN
  | dom::FLAG_KATEX_VISUAL
  | dom::FLAG_ATTR_CAROUSEL_RECIRC
  | dom::FLAG_ATTR_SIDEBAR_RELATED;

#[inline]
fn kind_disc(k: BlockKind) -> u8 {
  match k {
    BlockKind::Paragraph => 0,
    BlockKind::Heading(_) => 1,
    BlockKind::ListItem => 2,
    BlockKind::Table => 3,
    BlockKind::Code => 4,
    BlockKind::Quote => 5,
    BlockKind::TextBlock => 6,
    BlockKind::DirectInline => 7,
  }
}

#[inline]
fn is_protected(kind: BlockKind) -> bool {
  matches!(
    kind,
    BlockKind::Table | BlockKind::Code | BlockKind::Heading(1)
  )
}

#[inline]
fn is_structured_entity(bf: &[f32; features::FEATURE_STRIDE]) -> bool {
  (bf[122] >= 0.35 && bf[3] < 0.75) || bf[123] >= 0.5 || bf[125] > 0.5
}

#[inline]
fn is_frag_toc(bf: &[f32; features::FEATURE_STRIDE]) -> bool {
  bf[124] > 0.5 && bf[3] >= 0.40
}

fn prune_link_group(
  indices: &[usize],
  extracted: &ExtractedBlocks,
  scores: &[f32],
  keep: &mut [bool],
  kept_chars: &mut usize,
  (min_lr, max_ch, max_sc): (f32, f32, f32),
) {
  if indices.len() < 3 {
    return;
  }
  let nf = indices.len() as f32;
  let mut sum_lr = 0.0f32;
  let mut sum_ch = 0usize;
  let mut sum_sc = 0.0f32;
  for &i in indices {
    let Some(block) = extracted.blocks.get(i) else {
      return;
    };
    let Some(bf) = extracted.features.get(block.feat_idx as usize) else {
      return;
    };
    let Some(&sc) = scores.get(i) else {
      return;
    };
    sum_lr += bf[3];
    sum_ch = sum_ch.saturating_add(block.chars as usize);
    sum_sc += sc;
  }
  let mean_lr = sum_lr / nf;
  let mean_ch = (sum_ch as f32) / nf;
  let mean_sc = sum_sc / nf;
  if mean_lr >= min_lr && mean_ch <= max_ch && mean_sc < max_sc {
    for &i in indices {
      let Some(block) = extracted.blocks.get(i) else {
        continue;
      };
      let Some(bf) = extracted.features.get(block.feat_idx as usize) else {
        continue;
      };
      if bf[3] < min_lr {
        continue;
      }
      let ch = block.chars as usize;
      let Some(slot) = keep.get_mut(i) else {
        continue;
      };
      if *slot && kept_chars.saturating_sub(ch) >= 120 {
        *slot = false;
        *kept_chars = kept_chars.saturating_sub(ch);
      }
    }
  }
}

fn compute_keep_mask(extracted: &ExtractedBlocks, scores: &[f32], threshold: f32) -> Vec<bool> {
  let blocks = &extracted.blocks;
  let features = &extracted.features;
  let n = blocks.len();
  let mut keep = vec![false; n];
  if n == 0 {
    return keep;
  }

  let mut kept_chars = 0usize;
  let ln3 = 2.0f32.ln_1p();

  for (i, block) in blocks.iter().enumerate() {
    if block.hard_hidden || block.chars == 0 {
      continue;
    }
    let Some(bf) = features.get(block.feat_idx as usize) else {
      continue;
    };
    let Some(&score) = scores.get(i) else {
      continue;
    };
    let mut eff_thr = threshold;
    if matches!(block.kind, BlockKind::Table) {
      let clean_data_table = bf[94] >= ln3
        && bf[95] >= ln3
        && bf[3] < 0.72
        && bf[28] < 0.5
        && bf[29] < 0.5
        && bf[31] < 0.5
        && bf[32] < 0.5
        && bf[101] < 0.5
        && bf[103] < 0.5
        && bf[105] < 0.5
        && bf[107] < 0.5;
      if clean_data_table {
        eff_thr = (threshold - 0.14).max(0.32);
      }
    } else if !is_protected(block.kind) {
      let clean_dl_spec = bf[123] >= 0.99
        && bf[3] < 0.35
        && bf[28] < 0.5
        && bf[30] < 0.5
        && bf[31] < 0.5
        && bf[32] < 0.5
        && bf[38] < 0.5
        && bf[39] < 0.5
        && bf[40] < 0.5
        && bf[41] < 0.5
        && bf[42] < 0.5
        && bf[43] < 0.5
        && bf[101] < 0.5
        && bf[103] < 0.5
        && bf[105] < 0.5
        && bf[117] < 0.5
        && bf[118] < 0.5;
      if clean_dl_spec {
        eff_thr = (threshold - 0.32).max(0.10);
      }
      let is_structured_entity = is_structured_entity(bf);
      let is_frag_toc = is_frag_toc(bf);
      if bf[28] > 0.5 && bf[3] >= 0.70 && !is_frag_toc && !is_structured_entity {
        eff_thr = eff_thr.max((threshold + 0.28).min(0.92));
      }
      if bf[29] > 0.5 && !is_structured_entity && !is_frag_toc {
        eff_thr = eff_thr.max((threshold + 0.26).min(0.90));
      }
      if bf[32] > 0.5 && bf[26] < 0.5 && bf[27] < 0.5 && !is_structured_entity {
        eff_thr = eff_thr.max((threshold + 0.20).min(0.88));
      }
      if bf[30] > 0.5 && (bf[55] >= 0.40 || bf[3] >= 0.50) && !is_structured_entity && !is_frag_toc
      {
        eff_thr = eff_thr.max((threshold + 0.18).min(0.86));
      }
      if bf[103] > 0.5 && bf[89] >= 0.25 && !is_structured_entity {
        eff_thr = eff_thr.max((threshold + 0.24).min(0.90));
      }
      if bf[126] > 0.5 && bf[3] >= 0.65 && !is_structured_entity && !is_frag_toc {
        eff_thr = eff_thr.max((threshold + 0.18).min(0.88));
      }
      if bf[121] > 0.5 && !is_structured_entity && !is_frag_toc {
        let is_chrome_outside = (bf[107] > 0.5 && bf[108] < 0.35 && bf[55] >= 0.35)
          || bf[115] >= 0.85
          || (bf[111] > 0.5 && bf[89] >= 0.30)
          || (bf[3] >= 0.90 && bf[55] >= 0.85 && bf[89] >= 0.25);
        if is_chrome_outside {
          eff_thr = eff_thr.max((threshold + 0.22).min(0.88));
        }
      }
    }
    if score >= eff_thr {
      if let Some(slot) = keep.get_mut(i) {
        *slot = true;
      }
      kept_chars = kept_chars.saturating_add(block.chars as usize);
    }
  }

  for i in 0..n.saturating_sub(1) {
    if keep.get(i).copied().unwrap_or(false) {
      continue;
    }
    let Some(block) = blocks.get(i) else {
      continue;
    };
    let Some(&score) = scores.get(i) else {
      continue;
    };
    let BlockKind::Heading(lvl) = block.kind else {
      continue;
    };
    if block.hard_hidden || lvl > 4 || score < (threshold - 0.16).max(0.25) {
      continue;
    }
    let Some(bf) = features.get(block.feat_idx as usize) else {
      continue;
    };
    let clean = bf[3] < 0.35
      && bf[28] < 0.5
      && bf[29] < 0.5
      && bf[30] < 0.5
      && bf[31] < 0.5
      && bf[32] < 0.5
      && bf[38] < 0.5
      && bf[39] < 0.5
      && bf[40] < 0.5
      && bf[62] < 0.25
      && bf[101] < 0.5
      && bf[103] < 0.5
      && bf[105] < 0.5
      && bf[107] < 0.5
      && bf[111] < 0.5
      && bf[114] < 0.5
      && bf[126] < 0.5;
    if !clean {
      continue;
    }
    let look_start = i.saturating_add(1);
    let look_end = i.saturating_add(4).min(n);
    let next_strong = (look_start..look_end).any(|j| {
      keep.get(j).copied().unwrap_or(false)
        && blocks
          .get(j)
          .is_some_and(|b| !matches!(b.kind, BlockKind::Heading(_)) && b.chars >= 20)
        && scores
          .get(j)
          .is_some_and(|&s| s >= (threshold + 0.08).min(0.95))
    });
    if next_strong {
      if let Some(slot) = keep.get_mut(i) {
        *slot = true;
      }
      kept_chars = kept_chars.saturating_add(block.chars as usize);
    }
  }

  let mut peak_i = 0usize;
  let mut peak_nl = 0.0f32;
  let mut doc_main_nl = 0.0f32;
  let mut kept_nl_total = 0.0f32;
  for (i, block) in blocks.iter().enumerate() {
    if !keep.get(i).copied().unwrap_or(false) {
      continue;
    }
    let Some(bf) = features.get(block.feat_idx as usize) else {
      continue;
    };
    let nl = (block.chars as f32) * (1.0 - bf[3]).max(0.0);
    kept_nl_total += nl;
    if !matches!(block.kind, BlockKind::Table | BlockKind::Code) && nl > peak_nl {
      peak_nl = nl;
      peak_i = i;
    }
    if bf[26] > 0.5 || bf[27] > 0.5 {
      doc_main_nl += nl;
    }
  }
  let kept_nl_ratio = if kept_chars > 0 {
    kept_nl_total / (kept_chars as f32)
  } else {
    0.0
  };
  let is_article_prose_page = peak_nl >= 140.0 && kept_nl_ratio >= 0.42;
  let has_rich_doc_main = doc_main_nl >= 400.0;

  for (i, block) in blocks.iter().enumerate() {
    if !keep.get(i).copied().unwrap_or(false) || is_protected(block.kind) {
      continue;
    }
    let Some(bf) = features.get(block.feat_idx as usize) else {
      continue;
    };
    let Some(&sc) = scores.get(i) else {
      continue;
    };
    if is_structured_entity(bf) || is_frag_toc(bf) {
      continue;
    }
    let lr = bf[3];
    let is_unlinked_hdg = matches!(block.kind, BlockKind::Heading(_)) && lr < 0.70;
    let ch = block.chars as usize;

    let drop_recirc = is_article_prose_page
      && extracted.doc_prose_ratio >= 0.25
      && bf[103] > 0.5
      && lr >= 0.40
      && sc < 0.92;
    let drop_card_grid = is_article_prose_page
      && extracted.doc_prose_ratio >= 0.35
      && i > peak_i
      && bf[111] > 0.5
      && lr >= 0.80
      && sc < 0.85;
    let drop_iso_widget =
      is_article_prose_page && i > peak_i && bf[114] > 0.5 && lr >= 0.85 && sc < 0.85;
    let drop_out_main_link =
      !is_unlinked_hdg && bf[45] > 0.5 && lr >= 0.80 && ch < 240 && sc < 0.86;
    let drop_out_core_menu =
      !is_unlinked_hdg && (bf[121] > 0.5 || bf[45] > 0.5) && lr >= 0.92 && sc < 0.85;
    let drop_out_main_tail =
      !is_unlinked_hdg && has_rich_doc_main && bf[45] > 0.5 && bf[49] >= 0.70 && sc < 0.84;
    let drop_nav_footer_link = (bf[28] > 0.5 || bf[31] > 0.5) && lr >= 0.60 && sc < 0.92;
    let drop_sticky_nav = !is_unlinked_hdg && bf[126] > 0.5 && lr >= 0.80 && ch < 180 && sc < 0.80;
    let drop_sidebar_link = !is_unlinked_hdg
      && bf[107] > 0.5
      && lr >= 0.78
      && sc < 0.90
      && (bf[45] > 0.5 || (is_article_prose_page && i > peak_i));

    if (drop_recirc
      || drop_card_grid
      || drop_iso_widget
      || drop_out_main_link
      || drop_out_core_menu
      || drop_out_main_tail
      || drop_nav_footer_link
      || drop_sticky_nav
      || drop_sidebar_link)
      && kept_chars.saturating_sub(ch) >= 120
    {
      if let Some(slot) = keep.get_mut(i) {
        *slot = false;
      }
      kept_chars = kept_chars.saturating_sub(ch);
    }
  }

  if is_article_prose_page && extracted.doc_prose_ratio >= 0.35 && kept_chars >= 260 {
    let mut by_parent: FxHashMap<u32, Vec<usize>> = FxHashMap::default();
    let mut by_section: FxHashMap<(u32, u8), Vec<usize>> = FxHashMap::default();
    for i in peak_i.saturating_add(1)..n {
      if !keep.get(i).copied().unwrap_or(false) {
        continue;
      }
      let Some(block) = blocks.get(i) else {
        continue;
      };
      if is_protected(block.kind) {
        continue;
      }
      if features.get(block.feat_idx as usize).is_some_and(|bf| {
        is_structured_entity(bf)
          || is_frag_toc(bf)
          || (matches!(block.kind, BlockKind::Heading(_)) && bf[3] < 0.70)
      }) {
        continue;
      }
      by_parent.entry(block.parent_id).or_default().push(i);
      by_section
        .entry((block.section_id, kind_disc(block.kind)))
        .or_default()
        .push(i);
    }
    let mut parent_groups: Vec<Vec<usize>> = by_parent.into_values().collect();
    parent_groups.sort_unstable_by_key(|g| g.first().copied().unwrap_or(usize::MAX));
    for grp in &parent_groups {
      prune_link_group(
        grp,
        extracted,
        scores,
        &mut keep,
        &mut kept_chars,
        (0.78, 150.0, 0.84),
      );
    }
    let mut section_groups: Vec<Vec<usize>> = by_section.into_values().collect();
    section_groups.sort_unstable_by_key(|g| g.first().copied().unwrap_or(usize::MAX));
    for grp in &section_groups {
      let active: Vec<usize> = grp
        .iter()
        .copied()
        .filter(|&i| keep.get(i).copied().unwrap_or(false))
        .collect();
      prune_link_group(
        &active,
        extracted,
        scores,
        &mut keep,
        &mut kept_chars,
        (0.84, 130.0, 0.82),
      );
    }
  }

  if kept_chars >= 260 {
    for i in (0..n).rev() {
      if !keep.get(i).copied().unwrap_or(false) {
        continue;
      }
      let Some(block) = blocks.get(i) else {
        continue;
      };
      let Some(bf) = features.get(block.feat_idx as usize) else {
        continue;
      };
      if bf[49] < 0.80 {
        break;
      }
      let ch = block.chars as usize;
      if (bf[119] > 0.5 || bf[120] > 0.5) && kept_chars.saturating_sub(ch) >= 140 {
        if let Some(slot) = keep.get_mut(i) {
          *slot = false;
        }
        kept_chars = kept_chars.saturating_sub(ch);
      }
    }
  }

  for i in 0..n {
    if !keep.get(i).copied().unwrap_or(false) {
      continue;
    }
    let Some(block) = blocks.get(i) else {
      continue;
    };
    let Some(bf) = features.get(block.feat_idx as usize) else {
      continue;
    };
    let Some(&sc) = scores.get(i) else {
      continue;
    };
    let ch = block.chars as usize;
    if !is_protected(block.kind)
      && !is_structured_entity(bf)
      && ch <= 55
      && bf[9] == 0.0
      && sc < (threshold + 0.14).min(0.92)
    {
      let win_start = i.saturating_add(1);
      let win_end = i.saturating_add(4).min(n);
      let dropped_after = keep
        .get(win_start..win_end)
        .map_or(0, |s| s.iter().filter(|&&k| !k).count());
      if dropped_after >= 2 {
        let has_kept_sib = (win_start..n)
          .take_while(|&j| {
            blocks
              .get(j)
              .is_some_and(|b| b.parent_id == block.parent_id)
          })
          .any(|j| keep.get(j).copied().unwrap_or(false));
        if !has_kept_sib {
          if let Some(slot) = keep.get_mut(i) {
            *slot = false;
          }
          kept_chars = kept_chars.saturating_sub(ch);
        }
      }
    }
  }

  let mut has_body_for_level = [false; 7];
  for i in (0..n).rev() {
    if !keep.get(i).copied().unwrap_or(false) {
      continue;
    }
    let Some(block) = blocks.get(i) else {
      continue;
    };
    match block.kind {
      BlockKind::Heading(lvl) => {
        let l = usize::from(lvl).min(6);
        let has_body = has_body_for_level.get(l).copied().unwrap_or(false);
        let keep_strong_heading = features
          .get(block.feat_idx as usize)
          .is_some_and(is_structured_entity)
          || scores.get(i).copied().unwrap_or(0.0) >= 0.85;
        if l >= 2 && !has_body && !keep_strong_heading {
          if let Some(slot) = keep.get_mut(i) {
            *slot = false;
          }
        } else {
          if let Some(parents) = has_body_for_level.get_mut(..l) {
            parents.fill(true);
          }
          if let Some(slots) = has_body_for_level.get_mut(l..) {
            slots.fill(false);
          }
        }
      }
      _ => {
        has_body_for_level.fill(true);
      }
    }
  }

  keep
}

/// Prunes non-main-content subtrees and raw `<script>`/`<style>` spans from HTML
/// by slicing byte ranges out of the original document without re-serializing kept markup.
pub fn prune_main_content_html(html: &str) -> String {
  if html.is_empty() || html.len() > u32::MAX as usize {
    return html.to_string();
  }

  let dom = dom::parse_html(html);
  let n_nodes = dom.nodes.len();
  if n_nodes <= 1 && dom.raw_strip_spans.is_empty() {
    return html.to_string();
  }

  let mut drop_spans: Vec<(usize, usize)> =
    Vec::with_capacity(dom.raw_strip_spans.len().saturating_add(32));

  if n_nodes > 1 {
    let extracted = features::extract_blocks(&dom);
    let scores = model_weights::EMBEDDED_MODEL.score_blocks(&extracted);
    let threshold = model_weights::EMBEDDED_MODEL.threshold;
    let keep = compute_keep_mask(&extracted, &scores, threshold);

    let mut explicit_dropped = vec![false; n_nodes];
    let mut node_has_kept = vec![false; n_nodes];
    let mut node_has_dropped = vec![false; n_nodes];

    for (block, &kept) in extracted.blocks.iter().zip(keep.iter()) {
      let start = block.nodes_start as usize;
      let end = start.saturating_add(block.nodes_len as usize);
      let Some(nids) = extracted.block_nodes.get(start..end) else {
        continue;
      };
      for &nid in nids {
        let idx = nid as usize;
        if kept {
          if let Some(slot) = node_has_kept.get_mut(idx) {
            *slot = true;
          }
        } else if let Some(slot) = explicit_dropped.get_mut(idx) {
          *slot = true;
        }
      }
    }

    // Arena ids satisfy parent < child, so 1..n_nodes visits parents before descendants.
    let mut in_kept_block = node_has_kept.clone();
    let mut in_main_or_article = vec![false; n_nodes];
    let mut in_code_or_math = vec![false; n_nodes];
    for id in 1..n_nodes {
      let Some(node) = dom.nodes.get(id) else {
        continue;
      };
      let parent_idx = (node.parent != dom::NO_NODE).then_some(node.parent as usize);
      let parent_main = parent_idx
        .and_then(|p| in_main_or_article.get(p).copied())
        .unwrap_or(false);
      let is_main = parent_main
        || matches!(node.tag, dom::TagId::Main | dom::TagId::Article)
        || (node.flags & (dom::FLAG_ARIA_MAIN | dom::FLAG_ARIA_ARTICLE | dom::FLAG_ITEMPROP_BODY))
          != 0;
      if let Some(slot) = in_main_or_article.get_mut(id) {
        *slot = is_main;
      }

      let parent_code_math = parent_idx
        .and_then(|p| in_code_or_math.get(p).copied())
        .unwrap_or(false);
      let is_code_math = parent_code_math || matches!(node.tag, dom::TagId::Pre | dom::TagId::Math);
      if let Some(slot) = in_code_or_math.get_mut(id) {
        *slot = is_code_math;
      }

      let parent_kept_block = parent_idx
        .and_then(|p| in_kept_block.get(p).copied())
        .unwrap_or(false);
      let hidden_mask = if is_code_math {
        EXPLICIT_HIDDEN_NON_ARIA_FLAGS
      } else {
        EXPLICIT_HIDDEN_FLAGS
      };
      if parent_kept_block
        && !explicit_dropped.get(id).copied().unwrap_or(false)
        && (node.flags & hidden_mask) == 0
      {
        if let Some(slot) = in_kept_block.get_mut(id) {
          *slot = true;
        }
        if let Some(slot) = node_has_kept.get_mut(id) {
          *slot = true;
        }
      }
    }

    for id in (1..n_nodes).rev() {
      if !node_has_kept.get(id).copied().unwrap_or(false) {
        continue;
      }
      if let Some(pslot) = dom
        .nodes
        .get(id)
        .filter(|node| node.parent != dom::NO_NODE)
        .and_then(|node| node_has_kept.get_mut(node.parent as usize))
      {
        *pslot = true;
      }
    }

    for id in 1..n_nodes {
      if node_has_kept.get(id).copied().unwrap_or(false) {
        continue;
      }
      let Some(node) = dom.nodes.get(id) else {
        continue;
      };
      let parent_idx = (node.parent != dom::NO_NODE).then_some(node.parent as usize);
      let parent_main = parent_idx
        .and_then(|p| in_main_or_article.get(p).copied())
        .unwrap_or(false);
      let parent_kept_block = parent_idx
        .and_then(|p| in_kept_block.get(p).copied())
        .unwrap_or(false);
      let is_main = in_main_or_article.get(id).copied().unwrap_or(false);
      let is_code_math = in_code_or_math.get(id).copied().unwrap_or(false);
      let hidden_mask = if is_code_math {
        EXPLICIT_HIDDEN_NON_ARIA_FLAGS
      } else {
        EXPLICIT_HIDDEN_FLAGS
      };
      let hidden_in_kept_block = parent_kept_block && (node.flags & hidden_mask) != 0;

      let zero_text_chrome = (node.flags & dom::FLAG_KATEX_VISUAL) != 0
        || (node.sub_chars == 0
          && (matches!(node.tag, dom::TagId::Nav | dom::TagId::Aside)
            || (matches!(node.tag, dom::TagId::Header | dom::TagId::Footer) && !parent_main)
            || (node.flags & ZERO_TEXT_CHROME_FLAGS) != 0
            || ((node.flags & dom::FLAG_ARIA_HIDDEN) != 0 && !is_code_math)
            || ((node.flags & (dom::FLAG_ATTR_SIDEBAR_RELATED | dom::FLAG_ATTR_CAROUSEL_RECIRC))
              != 0
              && !is_main)));

      if !explicit_dropped.get(id).copied().unwrap_or(false)
        && !hidden_in_kept_block
        && !zero_text_chrome
      {
        continue;
      }
      if let Some(slot) = node_has_dropped.get_mut(id) {
        *slot = true;
      }
    }

    for id in (1..n_nodes).rev() {
      if !node_has_dropped.get(id).copied().unwrap_or(false) {
        continue;
      }
      if let Some(pslot) = dom
        .nodes
        .get(id)
        .filter(|node| node.parent != dom::NO_NODE)
        .and_then(|node| node_has_dropped.get_mut(node.parent as usize))
      {
        *pslot = true;
      }
    }

    if node_has_kept.first().copied().unwrap_or(false)
      && node_has_dropped.first().copied().unwrap_or(false)
    {
      let mut stack: Vec<(u32, bool)> = Vec::with_capacity(64);
      stack.push((0, false));
      while let Some((id, in_chrome)) = stack.pop() {
        let idx = id as usize;
        let Some(node) = dom.nodes.get(idx) else {
          continue;
        };
        let kept = node_has_kept.get(idx).copied().unwrap_or(false);
        let dropped = node_has_dropped.get(idx).copied().unwrap_or(false);
        let parent_idx = (node.parent != dom::NO_NODE).then_some(node.parent as usize);
        let parent_kept = parent_idx
          .and_then(|p| node_has_kept.get(p).copied())
          .unwrap_or(false);
        let parent_main = parent_idx
          .and_then(|p| in_main_or_article.get(p).copied())
          .unwrap_or(false);
        let is_chrome_node = matches!(node.tag, dom::TagId::Nav | dom::TagId::Aside)
          || (matches!(node.tag, dom::TagId::Header | dom::TagId::Footer) && !parent_main)
          || (node.flags & CHROME_OR_HIDDEN_FLAGS) != 0;
        let next_in_chrome = in_chrome || is_chrome_node;

        let is_protected_figure = node.tag == dom::TagId::Figure && !next_in_chrome && parent_kept;
        let protect = matches!(
          node.tag,
          dom::TagId::Root | dom::TagId::Html | dom::TagId::Body
        ) || is_protected_figure;

        if !protect && !kept && dropped {
          drop_spans.push((node.span_start as usize, node.span_end as usize));
          continue;
        }
        if dropped {
          let mut child = node.first_child;
          while child != dom::NO_NODE {
            let cidx = child as usize;
            if node_has_dropped.get(cidx).copied().unwrap_or(false) {
              stack.push((child, next_in_chrome));
            }
            child = dom.nodes.get(cidx).map_or(dom::NO_NODE, |n| n.next_sibling);
          }
        }
      }
    }
  }

  drop_spans.extend(
    dom
      .raw_strip_spans
      .iter()
      .map(|&(s, e)| (s as usize, e as usize)),
  );

  if drop_spans.is_empty() {
    return html.to_string();
  }

  drop_spans.sort_unstable_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.cmp(&a.1)));

  let html_len = html.len();
  let mut merged: Vec<(usize, usize)> = Vec::with_capacity(drop_spans.len());
  let mut dropped_bytes = 0usize;
  for (s, e) in drop_spans {
    if s >= e || e > html_len || !html.is_char_boundary(s) || !html.is_char_boundary(e) {
      continue;
    }
    if let Some(last) = merged.last_mut().filter(|last| s <= last.1) {
      if e > last.1 {
        dropped_bytes = dropped_bytes.saturating_add(e.saturating_sub(last.1));
        last.1 = e;
      }
      continue;
    }
    dropped_bytes = dropped_bytes.saturating_add(e.saturating_sub(s));
    merged.push((s, e));
  }

  let mut out = String::with_capacity(html_len.saturating_sub(dropped_bytes));
  let mut cursor = 0usize;
  for (s, e) in merged {
    if let Some(slice) = (s > cursor).then(|| html.get(cursor..s)).flatten() {
      out.push_str(slice);
    }
    cursor = e;
  }
  if let Some(tail) = (cursor < html_len).then(|| html.get(cursor..)).flatten() {
    out.push_str(tail);
  }
  out
}

#[cfg(test)]
mod tests {
  use super::prune_main_content_html;

  #[test]
  fn prunes_chrome_and_scripts_while_preserving_main_article_markup() {
    let html = r#"<!doctype html>
<html>
<head>
  <base href="https://example.com/blog/">
  <style>.hidden-note { display: none; } body { color: #222; }</style>
  <script>window.__INIT__ = { large: "inline script payload" };</script>
</head>
<body>
  <header class="site-header">
    <nav class="main-nav">
      <a href="/">Home</a>
      <a href="/pricing">Pricing</a>
      <a href="/docs">Docs</a>
      <a href="/blog">Blog</a>
      <a href="/login">Sign in</a>
    </nav>
  </header>
  <aside class="cookie-banner">
    <p>We use cookies to personalize ads and measure traffic. Manage your preferences or accept all cookies.</p>
    <button>Accept all</button>
    <button>Reject</button>
  </aside>
  <main>
    <article>
      <h1>Quarterly Engineering Update</h1>
      <p>Over the past quarter our storage engine reduced tail read latency by forty percent across production clusters by replacing scattered heap allocations with contiguous arena buffers and batched index lookups.</p>
      <p>Read the <a href="architecture.html">architecture notes</a> for benchmarks and migration steps covering every shard layout.</p>
      <table>
        <thead><tr><th>Cluster</th><th>P99 ms</th></tr></thead>
        <tbody>
          <tr><td>us-east</td><td>11.4</td></tr>
          <tr><td>eu-west</td><td>13.8</td></tr>
        </tbody>
      </table>
      <pre><code>fn arena_len(buf: &amp;[u8]) -&gt; usize { buf.len() }</code></pre>
    </article>
  </main>
  <footer class="site-footer">
    <p>&copy; 2026 Example Corp. All rights reserved.</p>
    <a href="/privacy">Privacy</a>
    <a href="/terms">Terms</a>
  </footer>
</body>
</html>"#;

    let pruned = prune_main_content_html(html);

    assert!(pruned.contains(r#"<base href="https://example.com/blog/">"#));
    assert!(pruned.contains("Quarterly Engineering Update"));
    assert!(pruned.contains("reduced tail read latency by forty percent"));
    assert!(pruned.contains(r#"<a href="architecture.html">architecture notes</a>"#));
    assert!(pruned.contains("<table>"));
    assert!(pruned.contains("<td>us-east</td><td>11.4</td>"));
    assert!(pruned.contains("<pre><code>fn arena_len"));

    assert!(!pruned.contains("window.__INIT__"));
    assert!(!pruned.contains("color: #222"));
    assert!(!pruned.contains("We use cookies to personalize ads"));
    assert!(!pruned.contains("All rights reserved"));
    assert!(!pruned.contains(r#"<nav class="main-nav">"#));
  }

  #[test]
  fn strips_heavy_nav_and_chrome_on_short_page_without_rescuing_nav() {
    let mut nav_links = String::new();
    for i in 0..50 {
      nav_links.push_str(&format!(r#"<a href="/cat-{i}">Category {i}</a> "#));
    }
    let html = format!(
      r#"<html><body>
        <header class="site-header"><a href="/">Acme Portal</a></header>
        <nav class="top-nav">{nav_links}</nav>
        <aside class="cookie-banner"><p>Cookie preferences notice. Accept cookies to continue.</p></aside>
        <main>
          <h1>Status</h1>
          <p>All systems operational.</p>
          <p>Updated five minutes ago.</p>
        </main>
        <footer class="site-footer"><p>&copy; 2026 Acme Inc.</p><a href="/legal">Legal</a></footer>
      </body></html>"#
    );

    let pruned = prune_main_content_html(&html);

    assert!(pruned.contains("All systems operational."));
    assert!(!pruned.contains("Category 0"));
    assert!(!pruned.contains("Category 49"));
    assert!(!pruned.contains("Cookie preferences notice"));
    assert!(!pruned.contains("Acme Inc."));
  }

  #[test]
  fn handles_multibyte_utf8_unclosed_tags_and_nested_spans() {
    let html = concat!(
      "<html><body>",
      r#"<nav><a href="/es">Inicio</a> <a href="/jp">ホーム</a> <a href="/en">Home</a></nav>"#,
      "<main><article>",
      "<h1>Guía técnica de rendimiento 🚀</h1>",
      "<p>Las pruebas en español con acentos (áéíóúñ) y texto japonés 日本語の本文テスト muestran mejoras claras en cada nodo sin romper límites UTF-8.",
      r#"<div class="nested"><span>Primera parte con <strong>énfasis 🔥</strong> y detalles adicionales de producción para mantener la puntuación estable.</div>"#,
      "</article></main>",
      "<footer><p>© 2026 Prueba</footer>",
      "</body></html>"
    );

    let pruned = prune_main_content_html(html);

    assert!(pruned.contains("Guía técnica de rendimiento 🚀"));
    assert!(pruned.contains("日本語の本文テスト"));
    assert!(pruned.contains("énfasis 🔥"));
    assert!(!pruned.contains("© 2026 Prueba"));
  }

  #[test]
  fn returns_empty_string_for_empty_html() {
    assert_eq!(prune_main_content_html(""), "");
  }

  #[test]
  fn preserves_figure_img_while_dropping_chrome_images_comments_and_rawtext() {
    let html = concat!(
      "<html><body>",
      "<!--><!--->",
      r#"<script src=https://cdn.example.com/app/>const s = "</scripture>"; window.__LEAK__ = 1;</script>"#,
      r#"<style data-x=foo/>/* </stylesheet> */ body { color: red; }</style>"#,
      r#"<my-page><nav><a href="/1">Home</a> <a href="/2">Docs</a></nav></i>"#,
      "<main><article>",
      "<h1>Reliability Report</h1>",
      "<p>Arena spans keep every slice aligned to tag boundaries without swallowing adjacent images or custom elements across malformed markup.</p>",
      r#"<figure><img src="chart.png" alt="Throughput chart"><figcaption><a href="/credit">Credit</a></figcaption></figure>"#,
      r#"<aside class="rail">Ad<img src="rail-ad.png" alt="Ad">More</aside>"#,
      "</article></main></my-page>",
      "</body></html>"
    );

    let pruned = prune_main_content_html(html);

    assert!(pruned.contains("Reliability Report"));
    assert!(pruned.contains("Arena spans keep every slice aligned"));
    assert!(pruned.contains(r#"src="chart.png""#));
    assert!(!pruned.contains(r#"src="rail-ad.png""#));
    assert!(!pruned.contains("__LEAK__"));
    assert!(!pruned.contains("color: red"));
    assert!(!pruned.contains(r#"<nav><a href="/1">Home</a>"#));
  }

  #[test]
  fn drops_non_landmark_chrome_containers_with_images_and_zero_text_banners() {
    let html = r#"<html><body>
      <header class="top-banner"><a href="/"><img src="header-logo.png" alt="Logo"></a></header>
      <div class="site-header">
        <a href="/"><img src="div-header-logo.png" alt="Brand"></a>
        <a href="/products">Products</a>
        <a href="/pricing">Pricing</a>
        <a href="/login">Log in</a>
      </div>
      <div class="sidebar">
        <img src="sidebar-ad.png" alt="Promo">
        <a href="/promo">Special offer</a>
      </div>
      <div class="site-footer">
        <img src="footer-badge.png" alt="Badge">
        <p>&copy; 2026 Acme Corp. All rights reserved.</p>
      </div>
      <main><article>
        <h1>Distributed Storage Internals</h1>
        <p>Write-ahead logs append immutable segments sequentially to disk so recovery replays only uncommitted pages after an unexpected restart.</p>
        <p>Compaction merges sorted runs in the background while readers continue serving queries from memory-mapped indexes without blocking writers.</p>
        <figure><img src="wal-architecture.png" alt="WAL architecture"></figure>
      </article></main>
    </body></html>"#;

    let pruned = prune_main_content_html(html);

    assert!(pruned.contains("Distributed Storage Internals"));
    assert!(pruned.contains(r#"src="wal-architecture.png""#));
    assert!(!pruned.contains("header-logo.png"));
    assert!(!pruned.contains("div-header-logo.png"));
    assert!(!pruned.contains("sidebar-ad.png"));
    assert!(!pruned.contains("footer-badge.png"));
    assert!(!pruned.contains("All rights reserved"));
  }

  #[test]
  fn drops_hard_hidden_cookie_modal_recirc_and_hidden_blocks() {
    let html = r##"<html><body>
      <div class="cookie-banner">
        <p>We store cookies on your device to personalize content, analyze traffic, and measure campaign effectiveness across every browser session.</p>
        <button>Accept all</button>
      </div>
      <div style="display:none"><p>Hidden inline modal text that must never appear in extracted main content output.</p></div>
      <div data-nosnippet><p>Excluded nosnippet notice that should be dropped cleanly during pruning.</p></div>
      <div role="tablist"><a href="#t1">Tab One</a> <a href="#t2">Tab Two</a></div>
      <main><article>
        <h1>Query Planner Overview</h1>
        <p>The cost-based optimizer estimates selectivity from column histograms and picks hash joins when the build input fits inside the configured work memory budget.</p>
        <p>Predicate pushdown moves filter expressions below joins and scans so storage engines skip non-matching row groups before deserializing column values.</p>
      </article></main>
      <div class="related-posts">
        <p>Read our next article on storage compaction, index tuning, and distributed failover across multi-region database clusters.</p>
      </div>
    </body></html>"##;

    let pruned = prune_main_content_html(html);

    assert!(pruned.contains("Query Planner Overview"));
    assert!(pruned.contains("cost-based optimizer"));
    assert!(!pruned.contains("We store cookies on your device"));
    assert!(!pruned.contains("Hidden inline modal text"));
    assert!(!pruned.contains("Excluded nosnippet notice"));
    assert!(!pruned.contains("Tab One"));
    assert!(!pruned.contains("Read our next article on storage compaction"));
  }

  #[test]
  fn preserves_p_bearing_data_table_with_thead_and_th_without_mid_table_slicing() {
    let html = r#"<html><body>
      <nav><a href="/">Home</a> <a href="/docs">Docs</a> <a href="/pricing">Pricing</a></nav>
      <main><article>
        <h1>Plan Comparison</h1>
        <p>Compare resource limits and support tiers across every deployment option before selecting a plan for your team.</p>
        <table>
          <thead>
            <tr><th>Feature</th><th>Free</th><th>Pro</th></tr>
          </thead>
          <tbody>
            <tr><td><p>Bandwidth</p></td><td><p>10 GB</p></td><td><p>1 TB</p></td></tr>
            <tr><td><p>Workers</p></td><td><p>Yes</p></td><td><p>Yes</p></td></tr>
            <tr><td><p>SSO</p></td><td><p>No</p></td><td><p>Yes</p></td></tr>
            <tr><td><p>Audit logs</p></td><td><p>7d</p></td><td><p>90d</p></td></tr>
            <tr><td><p>Support</p></td><td><p>Forum</p></td><td><p>24/7</p></td></tr>
            <tr><td><p>SLA</p></td><td><p>None</p></td><td><p>99.9%</p></td><td style="display:none">Secret cell</td></tr>
          </tbody>
        </table>
      </article></main>
    </body></html>"#;

    let pruned = prune_main_content_html(html);

    assert!(pruned.contains("<table>"));
    assert!(pruned.contains("<thead>"));
    assert!(pruned.contains("<th>Feature</th>"));
    assert!(pruned.contains("<td><p>Bandwidth</p></td><td><p>10 GB</p></td><td><p>1 TB</p></td>"));
    assert!(pruned.contains("<td><p>SSO</p></td><td><p>No</p></td><td><p>Yes</p></td>"));
    assert!(pruned.contains("<td><p>SLA</p></td><td><p>None</p></td><td><p>99.9%</p></td>"));
    assert!(!pruned.contains("Secret cell"));
  }

  #[test]
  fn preserves_fragment_anchor_headings_inside_or_wrapping_headings() {
    let html = r##"<html><body>
      <nav><a href="#top">Top</a> <a href="#pricing">Pricing</a> <a href="#faq">FAQ</a></nav>
      <main><article>
        <h1>API Reference</h1>
        <p>This guide documents the HTTP endpoints, authentication headers, and pagination cursors used by the client libraries.</p>
        <h2><a href="&#35;authentication">Authentication</a></h2>
        <p>Pass your bearer token in the Authorization header on every request to authenticate against the API gateway and verify workspace permissions.</p>
        <a href="#rate-limits"><h3>Rate Limits</h3></a>
        <p>Responses include remaining quota counters and reset timestamps so clients can pace retries smoothly without dropping queued jobs.</p>
      </article></main>
    </body></html>"##;

    let pruned = prune_main_content_html(html);

    assert!(pruned.contains("Authentication"));
    assert!(pruned.contains("Rate Limits"));
    assert!(!pruned.contains(r##"<a href="#pricing">Pricing</a>"##));
  }

  #[test]
  fn keeps_document_when_every_scored_block_falls_below_threshold() {
    let html = r#"<html><body><script>var x = 1;</script><div class="links"><a href="/a">A</a> <a href="/b">B</a></div></body></html>"#;
    let pruned = prune_main_content_html(html);
    assert!(!pruned.contains("var x = 1"));
    assert!(pruned.contains(r#"<a href="/a">A</a>"#));
    assert!(pruned.contains(r#"<a href="/b">B</a>"#));
  }

  #[test]
  fn structural_features_f122_to_f127_separate_content_from_chrome() {
    let html = r##"<!doctype html><html><body>
      <header class="sticky top-0 z-50"><a href="/home">Home</a><button>Sign in</button></header>
      <main>
        <nav aria-label="TOC"><ul><li><a href="#pricing">Jump to Pricing</a></li></ul></nav>
        <h1>Cloud Platform</h1>
        <div class="pricing-card">
          <p>Pro Plan: $49/mo per seat</p>
          <dl><dt>Storage</dt><dd>256 GB NVMe</dd></dl>
          <button aria-expanded="false">What is included in Pro?</button>
          <button data-license="MIT">License: MIT</button>
        </div>
        <pre><code>fn main() { println!("hello"); }</code></pre>
        <table><thead><tr><th>Tier</th><th>Price</th></tr></thead><tbody><tr><td>Pro</td><td>$49</td></tr></tbody></table>
      </main>
    </body></html>"##;

    let parsed = super::dom::parse_html(html);
    let extracted = super::features::extract_blocks(&parsed);
    let find_feat = |needle: &str| -> [f32; super::features::FEATURE_STRIDE] {
      let found = extracted.blocks.iter().find_map(|b| {
        if b.hard_hidden {
          return None;
        }
        let start = b.nodes_start as usize;
        let end = start.saturating_add(b.nodes_len as usize);
        let mut text = String::new();
        let mut stack = Vec::new();
        if let Some(nids) = extracted.block_nodes.get(start..end) {
          for &nid in nids {
            parsed.collect_text_with_stack(nid, false, &mut stack, &mut text);
          }
        }
        text
          .contains(needle)
          .then(|| extracted.features.get(b.feat_idx as usize).copied())
          .flatten()
      });
      assert!(
        found.is_some(),
        "missing visible block containing {needle:?}"
      );
      found.unwrap_or([0.0; super::features::FEATURE_STRIDE])
    };

    let f_price = find_feat("Pro Plan: $49/mo");
    assert!(
      f_price[122] >= 0.85,
      "expected price/kv score >= 0.85, got {}",
      f_price[122]
    );
    assert_eq!(f_price[125], 0.0);
    assert_eq!(f_price[126], 0.0);
    assert_eq!(f_price[127], 0.0);

    let f_dd = find_feat("256 GB NVMe");
    assert_eq!(f_dd[123], 1.0);
    assert!(f_dd[122] >= 0.35);

    let f_toc = find_feat("Jump to Pricing");
    assert_eq!(f_toc[124], 1.0);

    let f_home = find_feat("Home");
    assert_eq!(f_home[124], 0.0);
    assert_eq!(f_home[126], 1.0);

    let f_faq = find_feat("What is included in Pro?");
    assert_eq!(f_faq[125], 1.0);

    let f_lic = find_feat("License: MIT");
    assert_eq!(f_lic[125], 1.0);

    let f_signin = find_feat("Sign in");
    assert_eq!(f_signin[125], -1.0);

    let f_code = find_feat("println!");
    assert_eq!(f_code[127], 1.0);

    let f_tbl = find_feat("Tier");
    assert_eq!(f_tbl[127], 1.0);

    let edge_html = r##"<!doctype html><html><body>
      <header class="absolute inset-0 z-[-1]"><a href="#main">Skip</a><a href="/pricing">Pricing</a><button>SUBMIT</button></header>
      <main><h1>Docs</h1><p>Body paragraph with sufficient detail for extraction scoring.</p></main>
    </body></html>"##;
    let edge_dom = super::dom::parse_html(edge_html);
    let edge_ex = super::features::extract_blocks(&edge_dom);
    let find_edge = |needle: &str| -> [f32; super::features::FEATURE_STRIDE] {
      let found = edge_ex.blocks.iter().find_map(|b| {
        if b.hard_hidden {
          return None;
        }
        let s = b.nodes_start as usize;
        let e = s.saturating_add(b.nodes_len as usize);
        let mut text = String::new();
        let mut stack = Vec::new();
        if let Some(nids) = edge_ex.block_nodes.get(s..e) {
          for &nid in nids {
            edge_dom.collect_text_with_stack(nid, false, &mut stack, &mut text);
          }
        }
        text
          .contains(needle)
          .then(|| edge_ex.features.get(b.feat_idx as usize).copied())
          .flatten()
      });
      assert!(found.is_some(), "missing edge block containing {needle:?}");
      found.unwrap_or([0.0; super::features::FEATURE_STRIDE])
    };
    let f_mixed_nav = find_edge("Pricing");
    assert_eq!(f_mixed_nav[124], 0.0);
    assert_eq!(f_mixed_nav[126], 0.0);
    let f_submit = find_edge("SUBMIT");
    assert_eq!(f_submit[122], 0.0);
    assert_eq!(f_submit[125], -1.0);
  }

  #[test]
  fn prunes_sticky_chrome_while_preserving_structured_sidebar_and_pricing() {
    let html = r#"<!doctype html><html><body>
      <header class="sticky top-0 z-50"><a href="/">Brand</a><a href="/docs">Docs</a><button>Sign in</button></header>
      <main>
        <h1>Storage SDK</h1>
        <p>Fast zero-copy object client with streaming checksums and retry policies for cloud storage workloads.</p>
        <section class="pricing">
          <h2>Pro Plan</h2>
          <p>Pro Plan: $49/mo per seat</p>
          <ul><li>Throughput: 10 Gbps burst</li><li>Retention: 365 days</li></ul>
        </section>
      </main>
      <aside class="package-sidebar">
        <dl>
          <dt>Version</dt><dd>2.4.1</dd>
          <dt>License</dt><dd>Apache-2.0</dd>
          <dt>Size</dt><dd>128 KB</dd>
        </dl>
      </aside>
      <footer class="site-footer"><p>&copy; 2026 Example Inc. All rights reserved.</p></footer>
    </body></html>"#;

    let pruned = prune_main_content_html(html);
    assert!(pruned.contains("Storage SDK"));
    assert!(pruned.contains("$49/mo"));
    assert!(pruned.contains("2.4.1"));
    assert!(pruned.contains("Apache-2.0"));
    assert!(!pruned.contains("All rights reserved"));
    assert!(!pruned.contains("Sign in"));
  }

  #[test]
  fn nested_hidden_chrome_inside_large_aria_hidden_wrapper_stays_hidden() {
    let body_p = "<p>Distributed storage nodes commit write-ahead log segments to NVMe storage and replicate snapshots across availability zones with bounded read tail latency.</p>".repeat(8);
    let html = format!(
      r#"<!doctype html><html><body>
        <div id="app" aria-hidden="true">
          <h1>Storage Guide</h1>
          {body_p}
          <div style="display: none"><p>Nested tooltip notice</p></div>
          <span aria-hidden="true">Nested icon label</span>
        </div>
      </body></html>"#
    );

    let parsed = super::dom::parse_html(&html);
    let extracted = super::features::extract_blocks(&parsed);
    let find_block = |needle: &str| {
      extracted.blocks.iter().find_map(|b| {
        let s = b.nodes_start as usize;
        let e = s.saturating_add(b.nodes_len as usize);
        let mut text = String::new();
        let mut stack = Vec::new();
        if let Some(nids) = extracted.block_nodes.get(s..e) {
          for &nid in nids {
            parsed.collect_text_with_stack(nid, false, &mut stack, &mut text);
          }
        }
        text.contains(needle).then(|| {
          (
            b.hard_hidden,
            extracted.features.get(b.feat_idx as usize).copied(),
          )
        })
      })
    };

    let (h1_hh, h1_f) = find_block("Storage Guide").unwrap_or((true, None));
    assert!(!h1_hh);
    let h1_f = h1_f.unwrap_or([1.0; super::features::FEATURE_STRIDE]);
    assert_eq!(
      h1_f[40], 0.0,
      "large >=35% aria-hidden wrapper must clear f[40]"
    );
    assert_eq!(
      h1_f[88], 0.0,
      "large >=35% aria-hidden wrapper must clear f[88]"
    );

    let (tip_hh, _) = find_block("Nested tooltip notice").unwrap_or((false, None));
    assert!(
      tip_hh,
      "nested small display:none inside large aria-hidden wrapper must be hard_hidden"
    );

    let (icon_hh, icon_f) = find_block("Nested icon label").unwrap_or((true, None));
    assert!(!icon_hh);
    let icon_f = icon_f.unwrap_or([0.0; super::features::FEATURE_STRIDE]);
    assert_eq!(
      icon_f[40], 1.0,
      "nested small aria-hidden element must keep f[40]=1.0"
    );
    assert!(
      icon_f[88] > 0.0 && icon_f[88] < 0.35,
      "nested small aria-hidden must keep positive f[88]"
    );
  }

  #[test]
  fn in_main_tablist_and_linked_card_headings_stay_visible_while_outside_tablist_stays_hidden() {
    let html = r#"<!doctype html><html><body>
      <header><div role="tablist"><button role="tab">Global Tab A</button><button role="tab">Global Tab B</button></div></header>
      <article><div role="tablist"><button role="tab">Article Tab</button></div></article>
      <main>
        <h1>Plans and Directory</h1>
        <p>Compare our cloud database plans and partner directory entries for production engineering teams across global regions with predictable billing and dedicated support tiers.</p>
        <div role="tablist"><button role="tab">Monthly Billing</button><button role="tab">Annual Billing</button></div>
        <div class="cards">
          <div class="card"><h3><a href="/dir/alpha">Alpha Cloud Directory</a></h3></div>
          <div class="card"><h3><a href="/dir/beta">Beta Storage Directory</a></h3></div>
          <div class="card"><h3><a href="/dir/gamma">Gamma Compute Directory</a></h3></div>
          <div class="card"><h3><a href="/dir/delta">Delta Analytics Directory</a></h3></div>
        </div>
      </main>
    </body></html>"#;

    let parsed = super::dom::parse_html(html);
    let extracted = super::features::extract_blocks(&parsed);
    let is_visible = |needle: &str| -> Option<bool> {
      extracted.blocks.iter().find_map(|b| {
        let s = b.nodes_start as usize;
        let e = s.saturating_add(b.nodes_len as usize);
        let mut text = String::new();
        let mut stack = Vec::new();
        if let Some(nids) = extracted.block_nodes.get(s..e) {
          for &nid in nids {
            parsed.collect_text_with_stack(nid, false, &mut stack, &mut text);
          }
        }
        text.contains(needle).then_some(!b.hard_hidden)
      })
    };

    assert_eq!(is_visible("Monthly Billing"), Some(true));
    assert_eq!(is_visible("Article Tab"), Some(true));
    assert_eq!(is_visible("Global Tab A"), Some(false));
    assert_eq!(is_visible("Alpha Cloud Directory"), Some(true));
  }

  #[test]
  fn guard_refinements_handle_orphan_headings_frag_toc_and_high_score_chrome() {
    use super::features::{BlockKind, CandidateBlock, ExtractedBlocks, FEATURE_STRIDE};

    let make_block = |kind: BlockKind, chars: u32, feat_idx: u32| CandidateBlock {
      parent_id: 1,
      section_id: 1,
      kind,
      chars,
      feat_idx,
      hard_hidden: false,
      nodes_start: 0,
      nodes_len: 0,
    };

    let mut f_body = [0.0f32; FEATURE_STRIDE];
    f_body[26] = 1.0;
    f_body[89] = 0.60;

    let mut f_aside_frag_prose = [0.0f32; FEATURE_STRIDE];
    f_aside_frag_prose[29] = 1.0;
    f_aside_frag_prose[124] = 1.0;
    f_aside_frag_prose[3] = 0.05;

    let mut f_real_toc = [0.0f32; FEATURE_STRIDE];
    f_real_toc[29] = 1.0;
    f_real_toc[124] = 1.0;
    f_real_toc[3] = 0.90;

    let mut f_recirc_link = [0.0f32; FEATURE_STRIDE];
    f_recirc_link[103] = 1.0;
    f_recirc_link[3] = 0.85;
    f_recirc_link[89] = 0.60;

    let mut f_nav_link = [0.0f32; FEATURE_STRIDE];
    f_nav_link[28] = 1.0;
    f_nav_link[3] = 0.85;

    let mut f_sidebar_link = [0.0f32; FEATURE_STRIDE];
    f_sidebar_link[107] = 1.0;
    f_sidebar_link[45] = 1.0;
    f_sidebar_link[3] = 0.85;

    let mut f_struct_hdg = [0.0f32; FEATURE_STRIDE];
    f_struct_hdg[122] = 0.60;

    let f_plain_hdg = [0.0f32; FEATURE_STRIDE];

    let mut f_clean_dl = [0.0f32; FEATURE_STRIDE];
    f_clean_dl[123] = 1.0;

    let mut f_hidden_dl = [0.0f32; FEATURE_STRIDE];
    f_hidden_dl[123] = 1.0;
    f_hidden_dl[30] = 1.0;

    let mut f_nosnippet_dl = [0.0f32; FEATURE_STRIDE];
    f_nosnippet_dl[123] = 1.0;
    f_nosnippet_dl[42] = 1.0;

    let extracted = ExtractedBlocks {
      blocks: vec![
        make_block(BlockKind::Paragraph, 240, 0),
        make_block(BlockKind::Paragraph, 90, 1),
        make_block(BlockKind::ListItem, 40, 2),
        make_block(BlockKind::ListItem, 60, 3),
        make_block(BlockKind::ListItem, 50, 4),
        make_block(BlockKind::ListItem, 55, 5),
        make_block(BlockKind::TextBlock, 12, 8),
        make_block(BlockKind::TextBlock, 12, 9),
        make_block(BlockKind::TextBlock, 12, 10),
        make_block(BlockKind::Heading(2), 20, 7),
        make_block(BlockKind::Heading(3), 30, 6),
        make_block(BlockKind::Heading(2), 24, 7),
        make_block(BlockKind::Heading(2), 24, 7),
      ],
      features: vec![
        f_body,
        f_aside_frag_prose,
        f_real_toc,
        f_recirc_link,
        f_nav_link,
        f_sidebar_link,
        f_struct_hdg,
        f_plain_hdg,
        f_clean_dl,
        f_hidden_dl,
        f_nosnippet_dl,
      ],
      block_nodes: Vec::new(),
      doc_prose_ratio: 0.60,
    };
    let scores = vec![
      0.96, 0.55, 0.55, 0.89, 0.89, 0.88, 0.18, 0.18, 0.18, 0.55, 0.60, 0.90, 0.55,
    ];
    let keep = super::compute_keep_mask(&extracted, &scores, 0.44);

    assert_eq!(
      keep,
      vec![
        true, false, true, false, false, false, true, false, false, true, true, true, false
      ]
    );
  }
}
