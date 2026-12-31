#![allow(clippy::arithmetic_side_effects, clippy::indexing_slicing)]

use std::sync::OnceLock;

use super::features::{ExtractedBlocks, FEATURE_STRIDE, NUM_FEATURES};

#[derive(Debug, Clone, Copy)]
pub struct TreeNode {
  pub feature: u16,
  pub left: u16,
  pub right: u16,
  pub val: f32,
}

#[derive(Debug)]
pub struct StaticGbdt {
  pub base_score: f32,
  pub threshold: f32,
  pub tree_offsets: &'static [u32],
  pub nodes: &'static [TreeNode],
}

#[repr(C)]
#[derive(Clone, Copy)]
struct CompactNode {
  val: f32,
  feature: u8,
  left: u8,
  right: u8,
  _pad: u8,
}

impl CompactNode {
  const ZERO: Self = Self {
    val: 0.0,
    feature: 0,
    left: 0,
    right: 0,
    _pad: 0,
  };
}

struct CompactGbdt {
  base_score: f32,
  trees: Vec<[CompactNode; 64]>,
}

fn tree_max_depth(tree: &[TreeNode], idx: usize, depth_left: usize) -> Option<u8> {
  if depth_left == 0 {
    return None;
  }
  let n = *tree.get(idx)?;
  if n.feature == u16::MAX {
    return Some(0);
  }
  if (n.feature as usize) >= NUM_FEATURES {
    return None;
  }
  let dl = tree_max_depth(tree, n.left as usize, depth_left - 1)?;
  let dr = tree_max_depth(tree, n.right as usize, depth_left - 1)?;
  Some(1 + dl.max(dr))
}

impl CompactGbdt {
  fn compile(model: &StaticGbdt) -> Option<Self> {
    let num_trees = model.tree_offsets.len();
    let mut trees = Vec::with_capacity(num_trees);
    for t in 0..num_trees {
      let start = model.tree_offsets[t] as usize;
      let end = if t + 1 < num_trees {
        model.tree_offsets[t + 1] as usize
      } else {
        model.nodes.len()
      };
      if start >= end || end > model.nodes.len() {
        return None;
      }
      let tree = &model.nodes[start..end];
      if tree.len() > 64 {
        return None;
      }
      let max_depth = tree_max_depth(tree, 0, 12)?;
      if max_depth > 5 {
        return None;
      }
      let mut arr = [CompactNode::ZERO; 64];
      for (i, &n) in tree.iter().enumerate() {
        if n.feature == u16::MAX {
          let self_idx = i as u8;
          arr[i] = CompactNode {
            val: n.val,
            feature: 0,
            left: self_idx,
            right: self_idx,
            _pad: 0,
          };
        } else {
          if (n.feature as usize) >= NUM_FEATURES
            || (n.left as usize) >= tree.len()
            || (n.right as usize) >= tree.len()
          {
            return None;
          }
          arr[i] = CompactNode {
            val: n.val,
            feature: n.feature as u8,
            left: n.left as u8,
            right: n.right as u8,
            _pad: 0,
          };
        }
      }
      trees.push(arr);
    }
    Some(Self {
      base_score: model.base_score,
      trees,
    })
  }

  #[inline(always)]
  fn step_node(node: CompactNode, feats: &[f32; FEATURE_STRIDE]) -> usize {
    if feats[(node.feature & 127) as usize] <= node.val {
      (node.left & 63) as usize
    } else {
      (node.right & 63) as usize
    }
  }

  #[inline(always)]
  fn eval_depth5_8(tree: &[CompactNode; 64], batch: &[[f32; FEATURE_STRIDE]; 8]) -> [f32; 8] {
    let r = tree[0];
    let mut i0 = Self::step_node(r, &batch[0]);
    let mut i1 = Self::step_node(r, &batch[1]);
    let mut i2 = Self::step_node(r, &batch[2]);
    let mut i3 = Self::step_node(r, &batch[3]);
    let mut i4 = Self::step_node(r, &batch[4]);
    let mut i5 = Self::step_node(r, &batch[5]);
    let mut i6 = Self::step_node(r, &batch[6]);
    let mut i7 = Self::step_node(r, &batch[7]);
    for _ in 0..4 {
      i0 = Self::step_node(tree[i0 & 63], &batch[0]);
      i1 = Self::step_node(tree[i1 & 63], &batch[1]);
      i2 = Self::step_node(tree[i2 & 63], &batch[2]);
      i3 = Self::step_node(tree[i3 & 63], &batch[3]);
      i4 = Self::step_node(tree[i4 & 63], &batch[4]);
      i5 = Self::step_node(tree[i5 & 63], &batch[5]);
      i6 = Self::step_node(tree[i6 & 63], &batch[6]);
      i7 = Self::step_node(tree[i7 & 63], &batch[7]);
    }
    [
      tree[i0 & 63].val,
      tree[i1 & 63].val,
      tree[i2 & 63].val,
      tree[i3 & 63].val,
      tree[i4 & 63].val,
      tree[i5 & 63].val,
      tree[i6 & 63].val,
      tree[i7 & 63].val,
    ]
  }

  #[inline(always)]
  fn eval_depth5_one(tree: &[CompactNode; 64], feats: &[f32; FEATURE_STRIDE]) -> f32 {
    let mut i = Self::step_node(tree[0], feats);
    for _ in 0..4 {
      i = Self::step_node(tree[i & 63], feats);
    }
    tree[i & 63].val
  }

  fn score_active(&self, features: &[[f32; FEATURE_STRIDE]]) -> Vec<f32> {
    let n = features.len();
    let mut probs = vec![0.0f32; n];
    if n == 0 {
      return probs;
    }
    const TILE: usize = 32;
    let mut sums = [0.0f32; TILE];
    let mut base = 0usize;
    while base < n {
      let clen = (n - base).min(TILE);
      let slice = &features[base..base + clen];
      sums[..clen].fill(self.base_score);
      for tree in &self.trees {
        let mut k = 0usize;
        while k + 8 <= clen {
          let Ok(batch) = <&[[f32; FEATURE_STRIDE]; 8]>::try_from(&slice[k..k + 8]) else {
            break;
          };
          let v = Self::eval_depth5_8(tree, batch);
          sums[k] += v[0];
          sums[k + 1] += v[1];
          sums[k + 2] += v[2];
          sums[k + 3] += v[3];
          sums[k + 4] += v[4];
          sums[k + 5] += v[5];
          sums[k + 6] += v[6];
          sums[k + 7] += v[7];
          k += 8;
        }
        while k < clen {
          sums[k] += Self::eval_depth5_one(tree, &slice[k]);
          k += 1;
        }
      }
      for k in 0..clen {
        probs[base + k] = 1.0 / (1.0 + (-sums[k].clamp(-20.0, 20.0)).exp());
      }
      base += clen;
    }
    probs
  }
}

static EMBEDDED_COMPACT: OnceLock<Option<CompactGbdt>> = OnceLock::new();

#[inline(always)]
fn eval_tree_one(tree: &[TreeNode], features: &[f32; FEATURE_STRIDE]) -> f32 {
  let mut idx = 0usize;
  while let Some(&n) = tree.get(idx) {
    if n.feature == u16::MAX {
      return n.val;
    }
    let fi = n.feature as usize;
    let fv = if fi < NUM_FEATURES { features[fi] } else { 0.0 };
    idx = if fv <= n.val {
      n.left as usize
    } else {
      n.right as usize
    };
  }
  0.0
}

impl StaticGbdt {
  pub fn score_blocks(&self, extracted: &ExtractedBlocks) -> Vec<f32> {
    let n_blocks = extracted.blocks.len();
    let mut probs = vec![0.0f32; n_blocks];
    if extracted.features.is_empty() {
      return probs;
    }
    let active_probs = if let Some(compact) =
      std::ptr::eq(self, &super::model_weights::EMBEDDED_MODEL)
        .then(|| {
          EMBEDDED_COMPACT
            .get_or_init(|| CompactGbdt::compile(self))
            .as_ref()
        })
        .flatten()
    {
      compact.score_active(&extracted.features)
    } else {
      self.score_active_generic(&extracted.features)
    };
    for (prob, block) in probs.iter_mut().zip(extracted.blocks.iter()) {
      if block.feat_idx == u32::MAX {
        continue;
      }
      if let Some(&p) = active_probs.get(block.feat_idx as usize) {
        *prob = p;
      }
    }
    probs
  }

  fn score_active_generic(&self, features: &[[f32; FEATURE_STRIDE]]) -> Vec<f32> {
    let n = features.len();
    let mut probs = vec![0.0f32; n];
    let nodes = self.nodes;
    let offsets = self.tree_offsets;
    let num_trees = offsets.len();
    for (k, feat) in features.iter().enumerate() {
      let mut sum = self.base_score;
      for t in 0..num_trees {
        let start = offsets[t] as usize;
        let end = if t + 1 < num_trees {
          offsets[t + 1] as usize
        } else {
          nodes.len()
        };
        if start < end && end <= nodes.len() {
          sum += eval_tree_one(&nodes[start..end], feat);
        }
      }
      probs[k] = 1.0 / (1.0 + (-sum.clamp(-20.0, 20.0)).exp());
    }
    probs
  }
}

#[cfg(test)]
mod tests {
  use super::CompactGbdt;

  #[test]
  fn embedded_model_compiles_into_compact_depth5_trees() {
    let compiled = CompactGbdt::compile(&super::super::model_weights::EMBEDDED_MODEL);
    assert!(compiled.is_some());
  }
}
