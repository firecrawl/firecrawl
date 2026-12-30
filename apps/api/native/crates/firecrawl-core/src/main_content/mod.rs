mod dom;
mod features;
mod gbdt;
mod model_weights;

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

    let mut node_has_kept = vec![false; n_nodes];
    let mut node_has_dropped = vec![false; n_nodes];

    for (block, &score) in extracted.blocks.iter().zip(scores.iter()) {
      if score >= threshold {
        let start = block.nodes_start as usize;
        let end = start.saturating_add(block.nodes_len as usize);
        if let Some(nids) = extracted.block_nodes.get(start..end) {
          for &nid in nids {
            if let Some(slot) = node_has_kept.get_mut(nid as usize) {
              *slot = true;
            }
          }
        }
      }
    }

    // Arena node ids satisfy parent < child, so one reverse pass propagates flags to every ancestor.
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

    for (block, &score) in extracted.blocks.iter().zip(scores.iter()) {
      if score < threshold {
        let start = block.nodes_start as usize;
        let end = start.saturating_add(block.nodes_len as usize);
        if let Some(nids) = extracted.block_nodes.get(start..end) {
          for &nid in nids {
            let idx = nid as usize;
            if let Some(slot) = (!node_has_kept.get(idx).copied().unwrap_or(false))
              .then(|| node_has_dropped.get_mut(idx))
              .flatten()
            {
              *slot = true;
            }
          }
        }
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
      let mut stack: Vec<u32> = Vec::with_capacity(64);
      stack.push(0);
      while let Some(id) = stack.pop() {
        let idx = id as usize;
        let Some(node) = dom.nodes.get(idx) else {
          continue;
        };
        let kept = node_has_kept.get(idx).copied().unwrap_or(false);
        let dropped = node_has_dropped.get(idx).copied().unwrap_or(false);
        let is_chrome_landmark = matches!(
          node.tag,
          dom::TagId::Header | dom::TagId::Nav | dom::TagId::Aside | dom::TagId::Footer
        );
        let protect = matches!(
          node.tag,
          dom::TagId::Root | dom::TagId::Html | dom::TagId::Body
        ) || (node.flags & dom::FLAG_HAS_DIRECT_IMG) != 0
          || (!is_chrome_landmark && node.sub_img_count > 0);

        if !protect && !kept && dropped {
          drop_spans.push((node.span_start as usize, node.span_end as usize));
          continue;
        }
        if dropped {
          let mut child = node.first_child;
          while child != dom::NO_NODE {
            let cidx = child as usize;
            if node_has_dropped.get(cidx).copied().unwrap_or(false) {
              stack.push(child);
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
  fn preserves_img_across_dropped_text_abrupt_comments_and_rawtext_close_boundaries() {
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
      r#"<aside class="rail">Ad<img src="keep-inline.png" alt="Inline">More</aside>"#,
      "</article></main></my-page>",
      "</body></html>"
    );

    let pruned = prune_main_content_html(html);

    assert!(pruned.contains("Reliability Report"));
    assert!(pruned.contains("Arena spans keep every slice aligned"));
    assert!(pruned.contains(r#"src="chart.png""#));
    assert!(pruned.contains(r#"src="keep-inline.png""#));
    assert!(!pruned.contains("__LEAK__"));
    assert!(!pruned.contains("color: red"));
    assert!(!pruned.contains(r#"<nav><a href="/1">Home</a>"#));
  }

  #[test]
  fn keeps_document_when_every_scored_block_falls_below_threshold() {
    let html = r#"<html><body><script>var x = 1;</script><div class="links"><a href="/a">A</a> <a href="/b">B</a></div></body></html>"#;
    let pruned = prune_main_content_html(html);
    assert!(!pruned.contains("var x = 1"));
    assert!(pruned.contains(r#"<a href="/a">A</a>"#));
    assert!(pruned.contains(r#"<a href="/b">B</a>"#));
  }
}
