package main

/*
#include <stdlib.h>
*/
import "C"
import (
	"os"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
	"unsafe"

	"github.com/PuerkitoBio/goquery"
	md "github.com/firecrawl/html-to-markdown"
	"github.com/firecrawl/html-to-markdown/plugin"
	"golang.org/x/net/html"
)

var (
	baseConverter    = newBaseConverter()
	spacingConverter = newSpacingConverter()
)

func newBaseConverter() *md.Converter {
	converter := md.NewConverter("", true, nil)
	converter.Use(plugin.GitHubFlavored())
	converter.Use(plugin.RobustCodeBlock())
	return converter
}

func newSpacingConverter() *md.Converter {
	converter := newBaseConverter()
	converter.Use(layoutSpacingPlugin())
	return converter
}

func defaultLayoutSpacingEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("HTML_TO_MARKDOWN_LAYOUT_SPACING"))) {
	case "true", "1", "yes", "y", "on", "enabled":
		return true
	}
	return false
}

func convertHTMLToMarkdown(input string, layoutSpacing bool) string {
	converter := baseConverter
	if layoutSpacing {
		converter = spacingConverter
	}
	markdown, err := converter.ConvertString(input)
	if err != nil {
		return ""
	}
	return markdown
}

//export ConvertHTMLToMarkdown
func ConvertHTMLToMarkdown(html *C.char) *C.char {
	return C.CString(convertHTMLToMarkdown(C.GoString(html), defaultLayoutSpacingEnabled()))
}

//export ConvertHTMLToMarkdownWithOptions
func ConvertHTMLToMarkdownWithOptions(html *C.char, layoutSpacing C.int) *C.char {
	return C.CString(convertHTMLToMarkdown(C.GoString(html), layoutSpacing != 0))
}

//export FreeCString
func FreeCString(s *C.char) {
	C.free(unsafe.Pointer(s))
}

func main() {
	// Required for -buildmode=c-shared.
}

var (
	currencyPriceRe = regexp.MustCompile(`(?:^|[^\p{L}\p{N}.])(?:[A-Z]{1,3})?\p{Sc}\s*[-+\x{2212}]?\d+(?:,\d{3})*$`)

	sectioningTags = strings.Fields("address article aside details dialog dl fieldset figcaption figure footer header hgroup legend main nav search section summary")
	blockTags      = tagSet("address article aside blockquote br caption col colgroup dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr legend li main nav ol p pre search section summary table tbody td tfoot th thead tr ul")
	structuralTags = tagSet("code colgroup datalist dl head html kbd menu noscript ol optgroup pre samp script select style table tbody textarea tfoot thead tr tt ul")
	trimmedTags    = tagSet("a strong b i em del s strike code")
	alwaysPadTags  = tagSet("del s strike kbd samp tt")
)

const mediaSelector = `br,hr,img[src]:not([src=""]),iframe[src]:not([src=""]),a[href]:not([href=""]):not([href="#"])[title]:not([title=""]),a[href]:not([href=""]):not([href="#"])[aria-label]:not([aria-label=""])`

func tagSet(names string) map[string]bool {
	set := make(map[string]bool)
	for _, name := range strings.Fields(names) {
		set[name] = true
	}
	return set
}

func layoutSpacingPlugin() md.Plugin {
	return func(converter *md.Converter) []md.Rule {
		converter.Before(func(selection *goquery.Selection) {
			// Remove elements omitted from Markdown so CollectText never reads script or style bodies.
			selection.Find("script,style,textarea,template").Remove()
			normalizeSplitPriceSups(selection)
			normalizeTables(selection)
		})
		return []md.Rule{
			{
				Filter: sectioningTags,
				Replacement: func(content string, selection *goquery.Selection, _ *md.Options) *string {
					trimmed := strings.Trim(content, "\n")
					if strings.TrimSpace(trimmed) == "" {
						return md.String("")
					}
					if parent := goquery.NodeName(selection.Parent()); md.IsInlineElement(parent) || parent == "li" {
						return md.String("\n" + trimmed + "\n")
					}
					// Skip md.TrimpLeadingSpaces so nested <ol> and multi-paragraph <li> indentation survives.
					return md.String("\n\n" + trimmed + "\n\n")
				},
			},
			{
				Filter: []string{"dt", "dd"},
				Replacement: func(content string, selection *goquery.Selection, _ *md.Options) *string {
					trimmed := strings.TrimSpace(content)
					if trimmed == "" {
						return md.String("")
					}
					tag, prev := goquery.NodeName(selection), sibling(selection.Nodes[0], false)
					if isTag(prev, "dt") || (tag == "dd" && isTag(prev, "dd")) {
						return md.String(trimmed + "\n")
					}
					if tag == "dt" {
						return md.String("\n\n" + trimmed + "\n")
					}
					return md.String("\n" + trimmed + "\n")
				},
			},
			{
				Filter: []string{"del", "s", "strike"},
				Replacement: func(content string, _ *goquery.Selection, _ *md.Options) *string {
					if strings.TrimSpace(content) == "" {
						return md.String("")
					}
					return nil
				},
			},
			{
				Filter: []string{"img"},
				Replacement: func(_ string, selection *goquery.Selection, opt *md.Options) *string {
					src := strings.TrimSpace(selection.AttrOr("src", ""))
					if src == "" {
						return md.String("")
					}
					alt := selection.AttrOr("alt", "")
					if !strings.ContainsAny(alt, "[]\r") {
						return nil
					}
					src = opt.GetAbsoluteURL(selection, src, "")
					alt = strings.NewReplacer("\r\n", " ", "\r", " ", "\n", " ", "[", "\\[", "]", "\\]").Replace(alt)
					return md.String("![" + alt + "](" + src + ")")
				},
			},
			{
				Filter: []string{"code"},
				Replacement: func(_ string, selection *goquery.Selection, _ *md.Options) *string {
					if selection.ParentsFiltered("pre").Length() > 0 {
						return nil
					}
					raw := collectInlineCodeText(selection.Nodes[0])
					hasNewline := strings.ContainsAny(raw, "\r\n")
					if !hasNewline && !strings.Contains(raw, "`") {
						return nil
					}
					code := raw
					if hasNewline {
						code = collapseInlineCodeNewlines(raw)
						if code == "" {
							return md.String("")
						}
					}
					fence := inlineCodeFence(code)
					if strings.HasPrefix(code, "`") || strings.HasSuffix(code, "`") {
						code = " " + code + " "
					}
					return md.String(fence + code + fence)
				},
			},
			{
				Filter: []string{"#text"},
				Replacement: func(_ string, selection *goquery.Selection, _ *md.Options) *string {
					if len(selection.Nodes) == 0 || strings.TrimSpace(selection.Nodes[0].Data) != "" {
						return nil
					}
					if shouldEmitSpace(selection.Nodes[0]) {
						return md.String(" ")
					}
					return md.String("")
				},
			},
		}
	}
}

func normalizeSplitPriceSups(root *goquery.Selection) {
	root.Find("sup").Each(func(_ int, sel *goquery.Selection) {
		sup, cents := sel.Nodes[0], strings.TrimSpace(sel.Text())
		if len(cents) != 2 || cents[0] < '0' || cents[0] > '9' || cents[1] < '0' || cents[1] > '9' ||
			sel.ParentsFiltered("pre,code,kbd,samp,tt,a").Length() > 0 || sel.Find("a").Length() > 0 || strings.EqualFold(sel.AttrOr("role", ""), "doc-noteref") {
			return
		}
		var parts []string
		for cur := sup; cur != nil && len(parts) < 8; cur = cur.Parent {
			for s := cur.PrevSibling; s != nil && len(parts) < 8; s = s.PrevSibling {
				if isBlock(s) {
					cur = nil
					break
				}
				if s.Type != html.CommentNode {
					parts = append(parts, md.CollectText(s))
				}
			}
			if cur == nil || cur.Parent == nil || cur.Parent.Type != html.ElementNode || isBlock(cur.Parent) {
				break
			}
		}
		for i, j := 0, len(parts)-1; i < j; i, j = i+1, j-1 {
			parts[i], parts[j] = parts[j], parts[i]
		}
		if !currencyPriceRe.MatchString(strings.TrimRightFunc(strings.Join(parts, ""), unicode.IsSpace)) {
			return
		}
		sel.SetText("." + cents)
		for cur := sup; cur != nil; cur = cur.Parent {
			for p := cur.PrevSibling; p != nil; {
				prevSib := p.PrevSibling
				if p.Type == html.CommentNode {
					p = prevSib
					continue
				}
				if p.Type == html.TextNode {
					p.Data = strings.TrimRightFunc(p.Data, unicode.IsSpace)
					if p.Data == "" && cur.Parent != nil {
						cur.Parent.RemoveChild(p)
						p = prevSib
						continue
					}
					return
				}
				return
			}
			if !isTag(cur.Parent, "span") {
				break
			}
		}
	})
}

func shouldEmitSpace(node *html.Node) bool {
	if isIn(node.Parent, structuralTags) {
		return false
	}
	var prev *html.Node
	for s := node.PrevSibling; s != nil; s = s.PrevSibling {
		if s.Type == html.CommentNode {
			continue
		}
		if s.Type == html.TextNode && strings.TrimSpace(s.Data) == "" {
			return false
		}
		if hasContent(s) {
			prev = s
			break
		}
	}
	next := sibling(node, true)
	if prev == nil || next == nil || isBlock(prev) || isBlock(next) {
		return false
	}
	prevText, nextText := md.CollectText(prev), md.CollectText(next)
	nextFirst, nextSz := utf8.DecodeRuneInString(nextText)
	if last, sz := utf8.DecodeLastRuneInString(prevText); !isIn(prev, trimmedTags) && sz > 0 && unicode.IsSpace(last) {
		return false
	}
	if !isIn(next, trimmedTags) && nextSz > 0 && unicode.IsSpace(nextFirst) {
		return false
	}
	// Coordinate with upstream AddSpaceIfNessesary, which skips whitespace-only #text nodes.
	if callsAddSpace(next) {
		for s := next.PrevSibling; s != nil && !isTag(s, "br"); s = s.PrevSibling {
			if raw := md.CollectText(s); strings.TrimSpace(raw) != "" {
				if isIn(s, trimmedTags) {
					raw = strings.TrimSpace(raw)
				}
				if last, sz := utf8.DecodeLastRuneInString(raw); sz > 0 && !unicode.IsSpace(last) {
					return false
				}
				break
			}
		}
	}
	if callsAddSpace(prev) && !isIn(next, trimmedTags) && nextSz > 0 {
		return unicode.IsPunct(nextFirst) && !strings.ContainsRune(".,;:!?)]}%", nextFirst)
	}
	return true
}

func hasContent(n *html.Node) bool {
	if n == nil {
		return false
	}
	if strings.TrimSpace(md.CollectText(n)) != "" {
		return true
	}
	sel := &goquery.Selection{Nodes: []*html.Node{n}}
	return n.Type == html.ElementNode && (sel.Is(mediaSelector) || sel.Find(mediaSelector).Length() > 0)
}

func sibling(n *html.Node, forward bool) *html.Node {
	step := func(cur *html.Node) *html.Node {
		if forward {
			return cur.NextSibling
		}
		return cur.PrevSibling
	}
	for s := step(n); s != nil; s = step(s) {
		if s.Type != html.CommentNode && !(s.Type == html.TextNode && strings.TrimSpace(s.Data) == "") && hasContent(s) {
			return s
		}
	}
	return nil
}

func isBlock(n *html.Node) bool {
	if !isIn(n, blockTags) {
		return false
	}
	if tag := strings.ToLower(n.Data); len(tag) == 2 && tag[0] == 'h' && tag[1] >= '1' && tag[1] <= '6' {
		return (&goquery.Selection{Nodes: []*html.Node{n}}).ParentsFiltered("a").Length() == 0
	}
	return true
}

func callsAddSpace(n *html.Node) bool {
	if n == nil || n.Type != html.ElementNode {
		return false
	}
	if isIn(n, alwaysPadTags) {
		return true
	}
	switch strings.ToLower(n.Data) {
	case "strong", "b":
		return !isTag(n.Parent, "strong") && !isTag(n.Parent, "b")
	case "i", "em":
		return !isTag(n.Parent, "i") && !isTag(n.Parent, "em")
	case "a":
		href := strings.TrimSpace(attr(n, "href"))
		return href != "" && href != "#"
	case "h1", "h2", "h3", "h4", "h5", "h6":
		return !isBlock(n)
	}
	return false
}

func isIn(n *html.Node, set map[string]bool) bool {
	return n != nil && n.Type == html.ElementNode && set[strings.ToLower(n.Data)]
}
func isTag(n *html.Node, tag string) bool {
	return n != nil && n.Type == html.ElementNode && strings.EqualFold(n.Data, tag)
}
func attr(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if strings.EqualFold(a.Key, key) {
			return a.Val
		}
	}
	return ""
}

const (
	maxTableSpan    = 64
	maxExpandedCols = 128
)

func normalizeTables(root *goquery.Selection) {
	var layoutTables []*html.Node
	root.Find("table").Each(func(_ int, sel *goquery.Selection) {
		if sel.ParentsFiltered("pre").Length() > 0 {
			return
		}
		if isLayoutTable(sel) {
			layoutTables = append(layoutTables, sel.Nodes[0])
		}
	})
	for _, table := range layoutTables {
		unwrapLayoutTable(table)
	}

	root.Find("table").Each(func(_ int, sel *goquery.Selection) {
		if sel.ParentsFiltered("pre").Length() > 0 {
			return
		}
		normalizeDataTable(sel.Nodes[0])
	})
}

func isLayoutTable(sel *goquery.Selection) bool {
	if sel.Find("table").Length() > 0 {
		return true
	}
	role := strings.ToLower(strings.TrimSpace(sel.AttrOr("role", "")))
	return (role == "presentation" || role == "none") && sel.Find("th").Length() == 0
}

func unwrapLayoutTable(table *html.Node) {
	var rewrite func(n *html.Node, isRoot bool)
	rewrite = func(n *html.Node, isRoot bool) {
		if n == nil || n.Type != html.ElementNode {
			return
		}
		tag := strings.ToLower(n.Data)
		if !isRoot && tag == "table" {
			return
		}
		switch tag {
		case "colgroup", "col":
			if n.Parent != nil {
				n.Parent.RemoveChild(n)
			}
			return
		case "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption":
			n.Data = "section"
			n.DataAtom = 0
		}
		for c := n.FirstChild; c != nil; {
			next := c.NextSibling
			if c.Type == html.ElementNode {
				rewrite(c, false)
			}
			c = next
		}
	}
	rewrite(table, true)
}

type tableRowSpec struct {
	cells     []*html.Node
	fromThead bool
	allTh     bool
}

func collectTableRows(table *html.Node) []tableRowSpec {
	var headRows, bodyRows, footRows []tableRowSpec
	addRow := func(tr *html.Node, fromThead bool, dst *[]tableRowSpec) {
		var cells []*html.Node
		allTh := true
		for c := tr.FirstChild; c != nil; c = c.NextSibling {
			if c.Type != html.ElementNode {
				continue
			}
			tag := strings.ToLower(c.Data)
			if tag == "td" || tag == "th" {
				cells = append(cells, c)
				if tag != "th" {
					allTh = false
				}
			}
		}
		*dst = append(*dst, tableRowSpec{cells: cells, fromThead: fromThead, allTh: len(cells) > 0 && allTh})
	}
	for c := table.FirstChild; c != nil; c = c.NextSibling {
		if c.Type != html.ElementNode {
			continue
		}
		switch strings.ToLower(c.Data) {
		case "thead":
			for tr := c.FirstChild; tr != nil; tr = tr.NextSibling {
				if isTag(tr, "tr") {
					addRow(tr, true, &headRows)
				}
			}
		case "tbody":
			for tr := c.FirstChild; tr != nil; tr = tr.NextSibling {
				if isTag(tr, "tr") {
					addRow(tr, false, &bodyRows)
				}
			}
		case "tfoot":
			for tr := c.FirstChild; tr != nil; tr = tr.NextSibling {
				if isTag(tr, "tr") {
					addRow(tr, false, &footRows)
				}
			}
		case "tr":
			addRow(c, false, &bodyRows)
		}
	}
	rows := make([]tableRowSpec, 0, len(headRows)+len(bodyRows)+len(footRows))
	rows = append(rows, headRows...)
	rows = append(rows, bodyRows...)
	rows = append(rows, footRows...)
	return rows
}

func parseTableSpan(n *html.Node, key string) int {
	v := strings.TrimSpace(attr(n, key))
	if v == "" {
		return 1
	}
	val := 0
	for i := 0; i < len(v); i++ {
		if v[i] < '0' || v[i] > '9' {
			return 1
		}
		val = val*10 + int(v[i]-'0')
		if val > maxTableSpan {
			return maxTableSpan
		}
	}
	if val < 1 {
		return 1
	}
	return val
}

func newEmptyCell(tag string) *html.Node {
	return &html.Node{Type: html.ElementNode, Data: tag}
}

func normalizeDataTable(table *html.Node) {
	rows := collectTableRows(table)
	firstNonEmpty := -1
	for i, row := range rows {
		if len(row.cells) > 0 {
			firstNonEmpty = i
			break
		}
	}
	if firstNonEmpty < 0 {
		if hasContent(table) {
			unwrapLayoutTable(table)
		} else if table.Parent != nil {
			table.Parent.RemoveChild(table)
		}
		return
	}

	hasHeaderRow := rows[firstNonEmpty].fromThead || rows[firstNonEmpty].allTh
	var activeRowSpan []int
	grid := make([][]*html.Node, 0, len(rows))
	maxCols := 0

	var hasRealCol []bool
	for _, row := range rows {
		if len(row.cells) == 0 {
			for c := range activeRowSpan {
				if activeRowSpan[c] > 0 {
					activeRowSpan[c]--
				}
			}
			continue
		}
		cellTag := "td"
		if len(grid) == 0 && hasHeaderRow {
			cellTag = "th"
		}
		var out []*html.Node
		col := 0
		flushOccupied := func() {
			for col < len(activeRowSpan) && activeRowSpan[col] > 0 {
				out = append(out, newEmptyCell(cellTag))
				activeRowSpan[col]--
				col++
			}
		}
		for _, cell := range row.cells {
			flushOccupied()
			colSpan := parseTableSpan(cell, "colspan")
			rowSpan := parseTableSpan(cell, "rowspan")
			if col >= maxExpandedCols {
				colSpan = 1
				rowSpan = 1
			} else if col+colSpan > maxExpandedCols {
				colSpan = maxExpandedCols - col
			}
			if cell.Parent != nil {
				cell.Parent.RemoveChild(cell)
			}
			cell.Data = cellTag
			cell.DataAtom = 0
			out = append(out, cell)
			for len(hasRealCol) <= col {
				hasRealCol = append(hasRealCol, false)
			}
			hasRealCol[col] = true
			for i := 1; i < colSpan; i++ {
				out = append(out, newEmptyCell(cellTag))
			}
			if rowSpan > 1 {
				need := col + colSpan
				for len(activeRowSpan) < need {
					activeRowSpan = append(activeRowSpan, 0)
				}
				for c := col; c < need; c++ {
					if rowSpan-1 > activeRowSpan[c] {
						activeRowSpan[c] = rowSpan - 1
					}
				}
			}
			col += colSpan
		}
		flushOccupied()
		for c := col; c < len(activeRowSpan); c++ {
			if activeRowSpan[c] > 0 {
				activeRowSpan[c]--
			}
		}
		if len(out) > maxCols {
			maxCols = len(out)
		}
		grid = append(grid, out)
	}

	keepCols := make([]int, 0, maxCols)
	for c := 0; c < maxCols; c++ {
		if c < len(hasRealCol) && hasRealCol[c] {
			keepCols = append(keepCols, c)
		}
	}
	for rIdx := range grid {
		cellTag := "td"
		if rIdx == 0 && hasHeaderRow {
			cellTag = "th"
		}
		compacted := make([]*html.Node, len(keepCols))
		for i, c := range keepCols {
			if c < len(grid[rIdx]) {
				compacted[i] = grid[rIdx][c]
			} else {
				compacted[i] = newEmptyCell(cellTag)
			}
		}
		grid[rIdx] = compacted
	}

	for c := table.FirstChild; c != nil; {
		next := c.NextSibling
		table.RemoveChild(c)
		if isTag(c, "caption") && table.Parent != nil {
			table.Parent.InsertBefore(c, table)
		}
		c = next
	}

	appendRow := func(parent *html.Node, cells []*html.Node) {
		tr := &html.Node{Type: html.ElementNode, Data: "tr"}
		for _, cell := range cells {
			tr.AppendChild(cell)
		}
		parent.AppendChild(tr)
	}

	startBody := 0
	if hasHeaderRow {
		thead := &html.Node{Type: html.ElementNode, Data: "thead"}
		appendRow(thead, grid[0])
		table.AppendChild(thead)
		startBody = 1
	}
	if startBody < len(grid) {
		tbody := &html.Node{Type: html.ElementNode, Data: "tbody"}
		for rIdx := startBody; rIdx < len(grid); rIdx++ {
			appendRow(tbody, grid[rIdx])
		}
		table.AppendChild(tbody)
	}
}

func collectInlineCodeText(root *html.Node) string {
	var b strings.Builder
	var walk func(n *html.Node)
	walk = func(n *html.Node) {
		if n == nil {
			return
		}
		switch n.Type {
		case html.TextNode:
			b.WriteString(n.Data)
		case html.ElementNode:
			if class := strings.ToLower(attr(n, "class")); strings.Contains(class, "gutter") || strings.Contains(class, "line-numbers") {
				return
			}
			tag := strings.ToLower(n.Data)
			if tag == "br" {
				b.WriteByte('\n')
				return
			}
			for c := n.FirstChild; c != nil; c = c.NextSibling {
				walk(c)
			}
			if blockTags[tag] {
				b.WriteByte('\n')
			}
		}
	}
	walk(root)
	return b.String()
}

func collapseInlineCodeNewlines(raw string) string {
	s := strings.ReplaceAll(raw, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	lines := strings.Split(s, "\n")
	parts := make([]string, 0, len(lines))
	for _, line := range lines {
		if trimmed := strings.TrimSpace(line); trimmed != "" {
			parts = append(parts, trimmed)
		}
	}
	return strings.Join(parts, " ")
}

func inlineCodeFence(code string) string {
	maxRun, cur := 0, 0
	for i := 0; i < len(code); i++ {
		if code[i] == '`' {
			cur++
			if cur > maxRun {
				maxRun = cur
			}
		} else {
			cur = 0
		}
	}
	return strings.Repeat("`", maxRun+1)
}
