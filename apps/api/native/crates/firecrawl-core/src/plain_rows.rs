//! Keeps the plain rows of very large tables out of the DOM.
//!
//! A parsed cell takes several hundred bytes, so the HTML of a large
//! spreadsheet needs over a gigabyte as a tree. Rows that hold nothing but
//! text come out of cleaning as they went in, so each run of them is replaced
//! by one row with the same text, and put back afterwards.

use std::sync::LazyLock;

use kuchikiki::{parse_html, traits::TendrilSink};
use regex::Regex;

/// Smaller pages are always parsed whole.
const MIN_HTML_BYTES: usize = 1024 * 1024;

/// How much of a run is parsed at a time when it is put back.
const CHUNK_BYTES: usize = 256 * 1024;

/// Cleaning rearranges elements nested about twice as deep as this.
const MAX_OPEN_TAGS: usize = 256;

const MARKER: &str = "data-firecrawl-plain-rows";

const VOID_TAGS: [&str; 4] = ["br", "hr", "img", "input"];

/// Tags that the parser nests exactly as written when they are balanced. Any
/// other markup means the page is parsed whole.
const NESTING_TAGS: [&str; 26] = [
  "a",
  "blockquote",
  "code",
  "del",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "ol",
  "p",
  "pre",
  "strong",
  "sub",
  "sup",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "ul",
  "b",
];

static PLAIN_ROW: LazyLock<Option<Regex>> = LazyLock::new(|| {
  Regex::new(concat!(
    r#"\A<tr>[ \t\n]*(?:<td(?: align="(?:left|center|right)")?>"#,
    r"(?:[^<&]|&(?:amp|lt|gt|quot|nbsp|#39);|<br>)*",
    r"</td>[ \t\n]*)+</tr>",
  ))
  .ok()
});

static TAG: LazyLock<Option<Regex>> = LazyLock::new(|| {
  Regex::new(r#"\A<(/?)([a-z][a-z0-9]*)(?:[ \n]+[a-z-]+(?:="[^"<>]*")?)*[ \n]*/?>"#).ok()
});

/// A tag name, class or id that cannot match part of a plain row.
static SAFE_SELECTOR: LazyLock<Option<Regex>> =
  LazyLock::new(|| Regex::new(r"\A[.#]?[a-zA-Z][a-zA-Z0-9_-]*\z").ok());

#[derive(Debug)]
pub struct PlainRows<'a> {
  /// The page with every run of plain rows replaced by a single row.
  pub html: String,
  runs: Vec<&'a str>,
}

impl<'a> PlainRows<'a> {
  /// `None` when the page is small, has no plain rows, or has markup that
  /// could make the parser treat the rows differently.
  pub fn collapse(html: &'a str) -> Option<Self> {
    if html.len() < MIN_HTML_BYTES || html.contains(MARKER) {
      return None;
    }

    let mut out = String::new();
    let mut runs = Vec::new();
    let mut open: Vec<&str> = Vec::new();
    let mut rest = html;
    while let Some(tag_start) = rest.find('<') {
      let (text, at_tag) = rest.split_at_checked(tag_start)?;
      out.push_str(text);

      if open.ends_with(&["table", "tbody"]) {
        let (run, after) = split_plain_rows(at_tag)?;
        if !run.is_empty() {
          out.push_str(&format!("<tr><td {MARKER}=\"{}\">", runs.len()));
          push_text(run, &mut out);
          out.push_str("</td></tr>");
          runs.push(run);
          rest = after;
          continue;
        }
      }

      let tag = TAG.as_ref()?.captures(at_tag)?;
      let whole = tag.get(0)?.as_str();
      let name = tag.get(2)?.as_str();
      let is_wrapper = matches!(
        (open.as_slice(), name),
        ([], "html") | (["html"], "body" | "html") | (["html", "body"], "body")
      );
      if is_wrapper || NESTING_TAGS.contains(&name) {
        if tag.get(1)?.is_empty() {
          open.push(name);
          if open.len() > MAX_OPEN_TAGS {
            return None;
          }
        } else if open.pop() != Some(name) {
          return None;
        }
      } else if !VOID_TAGS.contains(&name) {
        return None;
      }
      out.push_str(whole);
      rest = at_tag.strip_prefix(whole)?;
    }
    out.push_str(rest);

    (!runs.is_empty() && open.is_empty()).then_some(Self { html: out, runs })
  }

  /// Puts the rows back into the cleaned page. `None` when a replacement row
  /// was changed, so its rows have no place to go.
  pub fn restore(&self, cleaned: &str) -> Option<String> {
    let row_start = format!("<tr><td {MARKER}=\"");
    let mut out = Vec::new();
    let mut rest = cleaned;
    while let Some((before, after)) = rest.split_once(&row_start) {
      if before.contains(MARKER) {
        return None;
      }
      out.extend_from_slice(before.as_bytes());
      let (index, after) = after.split_once("\">")?;
      let (text, after) = after.split_once("</td></tr>")?;
      if text.contains('<') {
        return None;
      }
      push_normalized(self.runs.get(index.parse::<usize>().ok()?)?, &mut out)?;
      rest = after;
    }
    if rest.contains(MARKER) {
      return None;
    }
    out.extend_from_slice(rest.as_bytes());
    String::from_utf8(out).ok()
  }
}

/// Whether include and exclude selectors leave the inside of plain rows alone.
pub fn selectors_skip_plain_rows<'a>(mut selectors: impl Iterator<Item = &'a String>) -> bool {
  selectors.all(|selector| {
    !["tr", "td", "br"]
      .iter()
      .any(|tag| selector.eq_ignore_ascii_case(tag))
      && SAFE_SELECTOR
        .as_ref()
        .is_some_and(|safe| safe.is_match(selector))
  })
}

/// Splits off the plain rows `html` starts with, if any.
fn split_plain_rows(html: &str) -> Option<(&str, &str)> {
  let mut end = 0usize;
  let mut next = 0usize;
  while let Some(row) = PLAIN_ROW.as_ref()?.find(html.get(next..)?) {
    end = next.checked_add(row.end())?;
    let after = html.get(end..)?;
    let space = after
      .len()
      .checked_sub(after.trim_start_matches([' ', '\t', '\n']).len())?;
    next = end.checked_add(space)?;
  }
  html.split_at_checked(end)
}

/// Appends the text of plain rows. Joining the trimmed cells keeps the
/// character counts that cleaning bases its decisions on.
fn push_text(rows: &str, out: &mut String) {
  for piece in rows.split('<') {
    if let Some((_, text)) = piece.split_once('>') {
      out.push_str(text.replace("&nbsp;", "\u{a0}").trim());
    }
  }
}

/// Appends rows as the parser and serializer would write them.
fn push_normalized(rows: &str, out: &mut Vec<u8>) -> Option<()> {
  const ROW_END: &str = "</tr>";
  let mut rest = rows;
  while !rest.is_empty() {
    let chunk_end = (CHUNK_BYTES..rest.len())
      .find(|&i| rest.is_char_boundary(i))
      .and_then(|from| rest.get(from..)?.find(ROW_END)?.checked_add(from))
      .and_then(|at| at.checked_add(ROW_END.len()))
      .unwrap_or(rest.len());
    let (chunk, after) = rest.split_at_checked(chunk_end)?;
    let document = parse_html()
      .one(format!("<table><tbody>{chunk}</tbody></table>"))
      .document_node;
    let body = document.select_first("tbody").ok()?;
    for node in body.as_node().children() {
      node.serialize(out).ok()?;
    }
    rest = after;
  }
  Some(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::panic)]
mod tests {
  use super::*;
  use crate::html::{
    TransformHtmlOptions, extract_links, transform_document, transform_html, transform_html_checked,
  };

  fn large_page(before: &str, row: &str, after: &str) -> String {
    let rows = row.repeat(MIN_HTML_BYTES.div_ceil(row.len()));
    format!(
      "{before}<table>\n<thead>\n<tr>\n<th>a</th>\n</tr>\n</thead>\n<tbody>{rows}</tbody></table>\n{after}"
    )
  }

  fn options(html: &str, exclude_tags: &[&str]) -> TransformHtmlOptions {
    TransformHtmlOptions {
      html: html.to_string(),
      url: "https://example.com/a".to_string(),
      include_tags: Vec::new(),
      exclude_tags: exclude_tags.iter().map(ToString::to_string).collect(),
      only_main_content: true,
      preserve_section_headers: true,
      strip_permalinks_and_boilerplate: true,
    }
  }

  fn transform_whole(opts: &TransformHtmlOptions) -> String {
    let document = parse_html().one(opts.html.as_str()).document_node;
    transform_document(document, opts).unwrap().to_string()
  }

  const PLAIN: &str =
    "<tr>\n<td> 1 &amp; 2<br>&quot;é\u{a0}</td>\n<td align=\"right\">a > b</td>\n</tr>\n";

  #[test]
  fn cleaned_html_is_the_same_as_without_collapsing() {
    let linked = format!("{PLAIN}{PLAIN}<tr>\n<td><a href=\"/x\">y</a></td>\n</tr>\n");
    for row in [PLAIN, &linked] {
      let html = large_page("<h2>Sheet</h2>\n", row, "<p><a href=\"b\">c</a></p>\n");
      assert!(PlainRows::collapse(&html).unwrap().html.len() < html.len());
      let opts = options(&html, &["h2", ".ad"]);
      let whole = transform_whole(&opts);
      assert!(transform_html(opts.clone()).unwrap() == whole);
      let checked = transform_html_checked(opts, true).unwrap();
      assert!(checked.html == whole);
      assert_eq!(checked.baseline_html_len, whole.len());
      assert_eq!(checked.retention_percent, 100);
    }
  }

  #[test]
  fn links_outside_plain_rows_are_kept() {
    let html = large_page("<p><a href=\"/x\">y</a></p>\n", PLAIN, "");
    assert_eq!(extract_links(&html).unwrap(), ["/x"]);

    let cleaned = transform_whole(&options(&html, &[]));
    assert!(PlainRows::collapse(&cleaned).is_some());
    assert_eq!(extract_links(&cleaned).unwrap(), ["https://example.com/x"]);
  }

  #[test]
  fn pages_that_may_parse_differently_are_left_alone() {
    for (before, after) in [
      ("<!-- ", " -->"),
      ("<script>\"", "\"</script>"),
      ("<textarea>", "</textarea>"),
      ("<div class=\"x\">", "</div>"),
      ("<p>", ""),
      (&"<blockquote>".repeat(600), &"</blockquote>".repeat(600)),
    ] {
      assert!(PlainRows::collapse(&large_page(before, PLAIN, after)).is_none());
    }
  }

  #[test]
  fn selectors_that_could_reach_into_rows_are_refused() {
    let skips = |selector: &str| selectors_skip_plain_rows([selector.to_string()].iter());
    for selector in ["nav", "table", ".ad", "#main-content"] {
      assert!(skips(selector), "{selector}");
    }
    for selector in ["td", "TR", "*", "td:first-child", "table td", "[align]", ""] {
      assert!(!skips(selector), "{selector}");
    }
  }

  #[test]
  fn changed_replacement_rows_are_refused() {
    let html = large_page("", PLAIN, "");
    let rows = PlainRows::collapse(&html).unwrap();
    assert!(rows.restore(&rows.html).is_some());
    for changed in [
      rows.html.replace("<tr><td data", "<td data"),
      rows.html.replace("</td></tr>", "<b></b></td></tr>"),
      rows.html.replace("plain-rows=\"0\"", "plain-rows=\"1\""),
    ] {
      assert!(rows.restore(&changed).is_none());
    }
  }
}
