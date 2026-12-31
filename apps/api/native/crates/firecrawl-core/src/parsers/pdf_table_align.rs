use std::collections::HashSet;
use std::ops::{Range, RangeInclusive};

use pdf_inspector::{
  PositionOptions, TextItem, extract_text_with_positions_mem,
  extract_text_with_positions_mem_with_options,
};

const ROW_SLACK: f32 = 3.0;
const NEXT_ROW_LIMIT: f32 = 48.0;
const WORD_GAP: f32 = 0.12;
const CELL_GAP: f32 = 0.35;
// Keep explicit selection bounded by the API's PDF parser maxPages limit.
const MAX_SELECTED_PAGES: u32 = 10_000;

struct PdfRow {
  page: u32,
  y: f32,
  cells: Vec<(f32, String)>,
}

/// Restore empty cells in matching Markdown tables using the PDF text positions.
pub fn realign_tagged_tables(pdf: &[u8], markdown: String, max_pages: Option<u32>) -> String {
  realign_tagged_tables_with_pdf(markdown, max_pages, || Some(pdf))
}

pub(super) fn realign_tagged_tables_with_pdf<P: AsRef<[u8]>>(
  markdown: String,
  max_pages: Option<u32>,
  read_pdf: impl FnOnce() -> Option<P>,
) -> String {
  if !may_need_table_alignment(&markdown) {
    return markdown;
  }
  let Some(pdf) = read_pdf().filter(|pdf| !pdf.as_ref().is_empty()) else {
    return markdown;
  };
  let items = match positioned_text(pdf.as_ref(), max_pages) {
    Ok(items) => items,
    Err(_) => return markdown,
  };
  replace_matching_tables(markdown, &pdf_rows(&items))
}

pub(super) fn selected_pages(max_pages: Option<u32>) -> Option<RangeInclusive<u32>> {
  max_pages
    .filter(|&limit| limit > 0)
    .map(|limit| 1..=limit.min(MAX_SELECTED_PAGES))
}

fn positioned_text(
  pdf: &[u8],
  max_pages: Option<u32>,
) -> Result<Vec<TextItem>, pdf_inspector::PdfError> {
  match selected_pages(max_pages) {
    Some(pages) => {
      let pages: HashSet<u32> = pages.collect();
      extract_text_with_positions_mem_with_options(pdf, Some(&pages), PositionOptions::new())
    }
    _ => extract_text_with_positions_mem(pdf),
  }
}

fn may_need_table_alignment(markdown: &str) -> bool {
  // Alignment preserves the number and order of values. Only a row that
  // contains both empty and filled cells can have a value in the wrong column.
  markdown.lines().filter_map(pipe_row_body).any(|row| {
    let mut cells = cells(row);
    let first_empty = cells.next().is_some_and(str::is_empty);
    cells.any(|cell| cell.is_empty() != first_empty)
  })
}

fn pdf_rows(items: &[TextItem]) -> Vec<PdfRow> {
  let mut ordered: Vec<&TextItem> = items
    .iter()
    .filter(|item| !item.text.trim().is_empty())
    .collect();
  ordered.sort_by(|left, right| {
    left
      .page
      .cmp(&right.page)
      .then(right.line_y().total_cmp(&left.line_y()))
      .then(left.x.total_cmp(&right.x))
  });

  let mut rows: Vec<Vec<&TextItem>> = Vec::new();
  for item in ordered {
    if let Some(row) = rows.last_mut().filter(|row| {
      row.first().is_some_and(|first| {
        first.page == item.page && (first.line_y() - item.line_y()).abs() <= ROW_SLACK
      })
    }) {
      row.push(item);
    } else {
      rows.push(vec![item]);
    }
  }

  rows
    .into_iter()
    .filter_map(|row| {
      let first = *row.first()?;
      Some(PdfRow {
        page: first.page,
        y: first.line_y(),
        cells: merge_row(row),
      })
    })
    .filter(|row| !row.cells.is_empty())
    .collect()
}

fn merge_row(mut parts: Vec<&TextItem>) -> Vec<(f32, String)> {
  parts.sort_by(|left, right| left.x.total_cmp(&right.x));
  let mut cells: Vec<(f32, String, f32)> = Vec::new();
  for item in parts {
    let piece = item.text.trim();
    if piece.is_empty() {
      continue;
    }
    let advance = if item.width > 0.0 {
      item.width
    } else {
      item.font_size * 0.5 * piece.chars().count() as f32
    };
    let em = item.font_size.max(1.0);
    let attached = if let Some((_, text, right)) = cells.last_mut() {
      let gap = item.x - *right;
      if gap <= (em * WORD_GAP).max(0.4) {
        text.push_str(piece);
        *right = item.x + advance;
        true
      } else if gap <= (em * CELL_GAP).max(1.5) {
        if word_boundary(text, piece) {
          text.push(' ');
        }
        text.push_str(piece);
        *right = item.x + advance;
        true
      } else {
        false
      }
    } else {
      false
    };
    if !attached {
      cells.push((item.x, piece.to_string(), item.x + advance));
    }
  }
  cells.into_iter().map(|(x, text, _)| (x, text)).collect()
}

fn word_boundary(previous: &str, next: &str) -> bool {
  let previous_end = previous.chars().last();
  let next_start = next.chars().next();
  !matches!(previous_end, Some('-' | '(' | '[' | '{'))
    && !matches!(
      next_start,
      Some('-' | ')' | ']' | '}' | ',' | '.' | ';' | ':' | '!' | '?')
    )
}

fn align_table(
  parsed: &[Vec<String>],
  pdf_rows: &[PdfRow],
  starts: Range<usize>,
  gap_limit: f32,
) -> Option<(Vec<Vec<String>>, Range<usize>)> {
  if parsed.len() < 2 {
    return None;
  }
  let header = parsed.first()?;
  pdf_rows
    .windows(parsed.len())
    .enumerate()
    .take(starts.end)
    .skip(starts.start)
    .find_map(|(start, rows)| {
      let (header_row, body_rows) = rows.split_first()?;
      if header_row.cells.len() != header.len()
        || !header_row
          .cells
          .iter()
          .zip(header)
          .all(|((_, text), token)| reads_as(token, text))
      {
        return None;
      }
      let mut previous_y = header_row.y;
      let mut body = Vec::with_capacity(body_rows.len());
      for row in body_rows {
        if row.page != header_row.page || (previous_y - row.y).abs() > gap_limit {
          return None;
        }
        previous_y = row.y;
        body.push(row.cells.clone());
      }
      let mut grid = place_on_columns(&header_row.cells, &body)?;
      keep_markdown_tokens(parsed, &mut grid)
        .then_some((grid, start..start.saturating_add(rows.len())))
    })
}

fn reads_as(token: &str, text: &str) -> bool {
  token.trim() == text.trim() || token.trim().replace(r"\|", "|") == text.trim()
}

fn keep_markdown_tokens(parsed: &[Vec<String>], grid: &mut [Vec<String>]) -> bool {
  parsed.len() == grid.len()
    && parsed.iter().zip(grid).all(|(source, placed)| {
      let mut tokens = nonempty(source);
      source.len() == placed.len()
        && placed
          .iter_mut()
          .filter(|cell| !cell.trim().is_empty())
          .all(|cell| {
            tokens
              .next()
              .filter(|token| reads_as(token, cell))
              .map(|token| token.clone_into(cell))
              .is_some()
          })
        && tokens.next().is_none()
    })
}

fn place_on_columns(
  header: &[(f32, String)],
  body: &[Vec<(f32, String)>],
) -> Option<Vec<Vec<String>>> {
  if header.len() < 2 || body.is_empty() {
    return None;
  }
  let xs: Vec<f32> = header.iter().map(|(x, _)| *x).collect();
  let mut min_gap = f32::MAX;
  let mut last_width = 36.0_f32;
  for (&left, &right) in xs.iter().zip(xs.iter().skip(1)) {
    if right <= left {
      return None;
    }
    let gap = right - left;
    min_gap = min_gap.min(gap);
    last_width = last_width.max(gap);
  }
  let slack = (min_gap * 0.25).clamp(2.0, 12.0);

  let mut grid = Vec::with_capacity(body.len().saturating_add(1));
  grid.push(header.iter().map(|(_, text)| text.clone()).collect());
  for row in body {
    let mut placed = vec![String::new(); header.len()];
    for (x, text) in row {
      let cell = placed.get_mut(column_for(*x, &xs, slack, last_width)?)?;
      if cell.is_empty() {
        cell.clone_from(text);
      } else {
        cell.push(' ');
        cell.push_str(text);
      }
    }
    grid.push(placed);
  }
  Some(grid)
}

fn column_for(x: f32, xs: &[f32], slack: f32, last_width: f32) -> Option<usize> {
  xs.iter().enumerate().position(|(index, &start)| {
    let left = start - slack;
    let right = xs
      .get(index.saturating_add(1))
      .map_or(start + last_width, |next| next - slack);
    x >= left && x < right
  })
}

fn fence_marker(line: &str) -> Option<(u8, usize, &str)> {
  let marker_line = line.trim_start_matches(' ');
  if line.len().saturating_sub(marker_line.len()) > 3 {
    return None;
  }
  let marker = *marker_line.as_bytes().first()?;
  if !matches!(marker, b'`' | b'~') {
    return None;
  }
  let width = marker_line
    .bytes()
    .take_while(|&byte| byte == marker)
    .count();
  (width >= 3).then_some((marker, width, marker_line.get(width..)?))
}

fn table_runs(lines: &[&str]) -> Vec<(Range<usize>, bool)> {
  let mut runs: Vec<(Range<usize>, bool)> = Vec::new();
  let mut fence = None;
  for (index, line) in lines.iter().enumerate() {
    if let Some((marker, width, tail)) = fence_marker(line) {
      match fence {
        None if marker != b'`' || !tail.contains('`') => fence = Some((marker, width)),
        Some((opening, minimum))
          if marker == opening && width >= minimum && tail.trim_matches([' ', '\t']).is_empty() =>
        {
          fence = None;
        }
        _ => {}
      }
    }
    if pipe_row_body(line).is_none() {
      continue;
    }
    let end = index.saturating_add(1);
    if let Some((run, _)) = runs.last_mut().filter(|(run, _)| run.end == index) {
      run.end = end;
    } else {
      runs.push((index..end, fence.is_some()));
    }
  }
  runs
}

fn replace_matching_tables(markdown: String, pdf_rows: &[PdfRow]) -> String {
  let lines: Vec<&str> = markdown.lines().collect();
  let tables: Vec<_> = table_runs(&lines)
    .into_iter()
    .filter_map(|(run, literal)| {
      let (parsed, sources): (Vec<_>, Vec<_>) = lines
        .get(run.clone())?
        .iter()
        .filter_map(|&line| split_row(line).map(|row| (row, line)))
        .filter(|(row, _)| !is_separator(row))
        .unzip();
      (parsed.len() >= 2).then_some((run, parsed, sources, literal))
    })
    .collect();
  let mut tables = tables.into_iter();
  let has_match =
    |table: &[Vec<String>], starts| align_table(table, pdf_rows, starts, NEXT_ROW_LIMIT).is_some();
  let mut out: Vec<String> = Vec::new();
  let mut emitted = 0;
  let mut cursor = 0;
  let mut literals: Vec<Vec<Vec<String>>> = Vec::new();
  while let Some((run, parsed, source_rows, literal)) = tables.next() {
    if literal {
      literals.push(parsed);
      continue;
    }
    let Some((grid, matched)) =
      align_table(&parsed, pdf_rows, cursor..pdf_rows.len(), NEXT_ROW_LIMIT)
    else {
      continue;
    };
    let matches_literal = |grid: &[Vec<String>], exact: bool| {
      literals
        .iter()
        .any(|literal| same_values(literal, grid) && (!exact || !placement_differs(literal, grid)))
    };
    // A gap-rejected match can reserve rows without a rewrite.
    let read_only = align_table(&parsed, pdf_rows, cursor..matched.start, f32::INFINITY)
      .filter(|(_, rows)| rows.end <= matched.start);
    let proposed = read_only.as_ref().map_or(&matched, |(_, rows)| rows);
    let skips_neighbor = proposed.start > cursor
      && tables.as_slice().iter().any(|(_, later, _, literal)| {
        if *literal || same_values(&parsed, later) {
          return false;
        }
        let Some((earlier_grid, earlier)) =
          align_table(later, pdf_rows, cursor..proposed.start, NEXT_ROW_LIMIT)
        else {
          return false;
        };
        let fenced = matches_literal(&earlier_grid, false);
        let has_later = || has_match(later, proposed.end..pdf_rows.len());
        // An overlap yields to a disjoint later match unless it matches a literal.
        if earlier.end > proposed.start {
          return fenced || !has_later();
        }
        !fenced || has_match(later, earlier.start.saturating_add(1)..proposed.start) || !has_later()
      });
    let ambiguous = matches_literal(&grid, true)
      || (matches_literal(&grid, false)
        && has_match(&parsed, matched.start.saturating_add(1)..pdf_rows.len()));
    if skips_neighbor || ambiguous {
      continue;
    }
    cursor = proposed.end;
    literals.clear();
    if read_only.is_some() || !placement_differs(&parsed, &grid) {
      continue;
    }
    out.extend(
      lines
        .get(emitted..run.start)
        .unwrap_or_default()
        .iter()
        .map(|line| line.to_string()),
    );
    let divider = lines
      .get(run.start.saturating_add(1))
      .copied()
      .filter(|line| split_row(line).is_some_and(|row| is_separator(&row)));
    out.push(render_table(&grid, &source_rows, divider));
    emitted = run.end;
  }
  if emitted == 0 {
    return markdown;
  }
  out.extend(lines.iter().skip(emitted).map(|line| line.to_string()));
  let mut rendered = out.join("\n");
  if markdown.ends_with('\n') {
    rendered.push('\n');
  }
  rendered
}

fn pipe_row_body(line: &str) -> Option<&str> {
  line.trim().strip_prefix('|')?.strip_suffix('|')
}

fn split_row(line: &str) -> Option<Vec<String>> {
  Some(cells(pipe_row_body(line)?).map(str::to_string).collect())
}

fn cells(body: &str) -> impl Iterator<Item = &str> {
  let mut escaped = false;
  body
    .split(move |character| {
      let delimiter = character == '|' && !escaped;
      escaped = character == '\\' && !escaped;
      delimiter
    })
    .map(str::trim)
}

fn is_separator(row: &[String]) -> bool {
  !row.is_empty()
    && row.iter().all(|cell| {
      let cell = cell.trim().trim_matches(':');
      !cell.is_empty() && cell.chars().all(|character| character == '-')
    })
}

fn nonempty(row: &[String]) -> impl Iterator<Item = &str> {
  row
    .iter()
    .map(|cell| cell.trim())
    .filter(|cell| !cell.is_empty())
}

fn same_values(parsed: &[Vec<String>], placed: &[Vec<String>]) -> bool {
  parsed.len() == placed.len()
    && parsed
      .iter()
      .zip(placed)
      .all(|(left, right)| left.len() == right.len() && nonempty(left).eq(nonempty(right)))
}

fn placement_differs(parsed: &[Vec<String>], placed: &[Vec<String>]) -> bool {
  parsed.iter().zip(placed).any(|(left, right)| {
    left
      .iter()
      .map(|cell| cell.trim())
      .ne(right.iter().map(|cell| cell.trim()))
  })
}

fn render_table(grid: &[Vec<String>], source_rows: &[&str], divider: Option<&str>) -> String {
  let (Some(header), Some(&source_header)) = (grid.first(), source_rows.first()) else {
    return String::new();
  };
  let mut lines: Vec<_> = grid
    .iter()
    .zip(source_rows)
    .map(|(row, source)| with_margins(source, &pipe_row(row)))
    .collect();
  let divider_line = divider
    .filter(|line| compatible_separator(line, header.len()))
    .map_or_else(
      || with_margins(divider.unwrap_or(source_header), &separator(header.len())),
      str::to_owned,
    );
  lines.insert(1, divider_line);
  lines.join("\n")
}

fn with_margins(source: &str, content: &str) -> String {
  let leading = source.len().saturating_sub(source.trim_start().len());
  let prefix = source.get(..leading).unwrap_or_default();
  let suffix = source.get(source.trim_end().len()..).unwrap_or_default();
  format!("{prefix}{content}{suffix}")
}

fn compatible_separator(line: &str, columns: usize) -> bool {
  let Some(row) = split_row(line) else {
    return false;
  };
  row.len() == columns
    && row.iter().all(|cell| {
      let cell = cell.strip_prefix(':').unwrap_or(cell);
      let cell = cell.strip_suffix(':').unwrap_or(cell);
      !cell.is_empty() && cell.bytes().all(|byte| byte == b'-')
    })
}

fn pipe_row(row: &[String]) -> String {
  let mut line = String::from("|");
  for cell in row {
    line.push_str(cell.trim());
    line.push('|');
  }
  line
}

fn separator(columns: usize) -> String {
  let mut line = String::from("|");
  for _ in 0..columns {
    line.push_str("---|");
  }
  line
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
  use super::*;

  #[test]
  fn a_cell_outside_the_header_columns_is_not_placed() {
    let header = [(100.0, "A".to_owned()), (180.0, "B".to_owned())];
    let body = [vec![(20.0, "1".to_owned()), (180.0, "2".to_owned())]];
    assert!(place_on_columns(&header, &body).is_none());
  }

  #[test]
  fn an_already_aligned_table_is_left_unchanged() {
    let markdown = "| A | B | C |\n|---|---|---|\n| 1 | 2 | 3 |\n";
    let rows = three_column_rows(&[["A", "B", "C"], ["1", "2", "3"]]);
    assert_eq!(
      replace_matching_tables(markdown.to_owned(), &rows),
      markdown
    );
  }

  fn three_column_rows(rows: &[[&str; 3]]) -> Vec<PdfRow> {
    rows
      .iter()
      .enumerate()
      .map(|(index, row)| PdfRow {
        page: 1,
        y: 720.0 - index as f32 * 20.0,
        cells: row
          .iter()
          .zip([72.0, 144.0, 216.0])
          .filter(|(text, _)| !text.is_empty())
          .map(|(&text, x)| (x, text.to_owned()))
          .collect(),
      })
      .collect()
  }

  #[test]
  fn an_escaped_pipe_stays_inside_its_cell() {
    for (pdf, token) in [(r"a\|b", r"a\|b"), ("a|b", r"a\|b"), (r"a\\|b", r"a\\\|b")] {
      let rows = three_column_rows(&[["A", "B|C", "D"], [pdf, "", "2"]]);
      let heading = "|A|B\\|C|D|\n|---|---|---|\n";
      let repaired = format!("{heading}|{token}||2|\n");
      assert_eq!(
        replace_matching_tables(format!("{heading}|{token}|2||\n"), &rows),
        repaired
      );
      assert_eq!(replace_matching_tables(repaired.clone(), &rows), repaired);
    }
  }

  #[test]
  fn a_pipe_after_an_even_backslash_run_is_a_delimiter() {
    let rows = three_column_rows(&[["A", "B", "C"], [r"a\\|b", "", "2"]]);
    let markdown = "|A|B|C|\n|---|---|---|\n|a\\\\|b|2||\n";
    assert_eq!(
      replace_matching_tables(markdown.to_owned(), &rows),
      markdown
    );
  }

  #[test]
  fn identical_values_use_each_grid_once_in_order() {
    let first = "|A|B|C|\n|:---|:---:|---:|\n|1|2||\n";
    let rows = three_column_rows(&[
      ["A", "B", "C"],
      ["1", "2", ""],
      ["A", "B", "C"],
      ["1", "", "2"],
    ]);
    assert_eq!(
      replace_matching_tables(format!("{first}\n{first}"), &rows),
      format!("{first}\n|A|B|C|\n|:---|:---:|---:|\n|1||2|\n"),
    );
  }

  #[test]
  fn a_missing_or_incompatible_separator_uses_the_default() {
    let rows = three_column_rows(&[["A", "B", "C"], ["1", "", "2"]]);
    for separator in ["", "|:---|---:|\n", "|::---|---|---:|\n"] {
      let markdown = format!("|A|B|C|\n{separator}|1|2||\n");
      assert_eq!(
        replace_matching_tables(markdown, &rows),
        "|A|B|C|\n|---|---|---|\n|1||2|\n"
      );
    }
  }

  #[test]
  fn a_table_with_no_empty_cells_does_not_read_the_pdf_again() {
    let markdown = "  |A|B| \n  |---|---| \n  |1|2| \n";
    let mut read = false;
    let aligned = realign_tagged_tables_with_pdf(markdown.to_string(), None, || {
      read = true;
      None::<&[u8]>
    });
    assert_eq!(aligned, markdown);
    assert!(!read);
  }

  fn text_item(text: &str, x: f32, width: f32, y: f32, page: u32) -> TextItem {
    TextItem {
      text: text.to_string(),
      x,
      y,
      width,
      height: 12.0,
      font: "F1".to_string(),
      font_tag: String::new(),
      legacy_symbol_rewrite: false,
      font_size: 12.0,
      page,
      is_bold: false,
      is_italic: false,
      font_weight: None,
      bold_source: None,
      fixed_pitch: None,
      fill_color: None,
      stroke_color: None,
      render_mode: None,
      is_underline: false,
      is_strikeout: false,
      layout_strikeout: false,
      rotation: 0.0,
      advance_known: true,
      item_type: pdf_inspector::types::ItemType::Text,
      mcid: None,
      baseline_shift: 0.0,
    }
  }

  #[test]
  fn repeated_headers_reserve_only_accepted_pdf_rows() {
    let rows = [
      (["A", "B", "C"], 720.0, 1),
      (["1", "", "9"], 700.0, 1),
      (["A", "B", "C"], 680.0, 1),
      (["1", "", "8"], 620.0, 1),
      (["A", "B", "C"], 570.0, 1),
      (["1", "", "2"], 550.0, 1),
      (["A", "B", "C"], 520.0, 1),
      (["1", "2", ""], 500.0, 1),
      (["A", "B", "C"], 440.0, 1),
      (["1", "", "2"], 700.0, 2),
      (["A", "B", "C"], 660.0, 2),
    ];
    let items: Vec<_> = rows
      .into_iter()
      .flat_map(|(cells, y, page)| {
        cells
          .into_iter()
          .zip([72.0, 144.0, 216.0])
          .filter(|(text, _)| !text.is_empty())
          .map(move |(text, x)| text_item(text, x, 8.0, y, page))
      })
      .collect();
    let heading = "|A|B|C|\n|:---|---:|:---:|\n";
    let shifted = format!("{heading}|1|2||\n");
    let repaired = format!("{heading}|1||2|\n");
    let markdown = format!("{shifted}\n{shifted}\n{shifted}");
    assert_eq!(
      replace_matching_tables(markdown, &pdf_rows(&items)),
      format!("{repaired}\n{shifted}\n{shifted}")
    );
  }

  #[test]
  fn a_word_gap_keeps_a_space_and_kerning_does_not() {
    let mobile = text_item("MOBILE", 100.0, 48.0, 700.0, 1);
    let deposit = text_item("DEPOSIT", 151.0, 52.0, 700.0, 1);
    let with = text_item("With", 100.0, 24.0, 680.0, 1);
    let drawals = text_item("drawals", 124.2, 40.0, 680.0, 1);
    let words = merge_row(vec![&mobile, &deposit]);
    let kerned = merge_row(vec![&with, &drawals]);
    assert_eq!(words, vec![(100.0, "MOBILE DEPOSIT".to_string())]);
    assert_eq!(kerned, vec![(100.0, "Withdrawals".to_string())]);
  }

  #[test]
  fn rows_on_different_pages_stay_apart() {
    let page_one_header = text_item("Date", 40.0, 26.0, 700.0, 1);
    let page_one_value = text_item("10/01", 40.0, 28.0, 680.0, 1);
    let page_two_header = text_item("Date", 40.0, 26.0, 700.0, 2);
    let page_two_value = text_item("10/02", 40.0, 28.0, 680.0, 2);
    let rows = pdf_rows(&[
      page_one_header,
      page_two_header,
      page_one_value,
      page_two_value,
    ]);
    let labels: Vec<(&str, u32)> = rows
      .iter()
      .map(|row| {
        (
          row.cells.first().expect("row has text").1.as_str(),
          row.page,
        )
      })
      .collect();
    assert_eq!(
      labels,
      vec![("Date", 1), ("10/01", 1), ("Date", 2), ("10/02", 2)]
    );
  }
}
