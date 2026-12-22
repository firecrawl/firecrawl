package markdown

import (
	"strconv"
	"strings"
	"unicode"

	"github.com/PuerkitoBio/goquery"
	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

const (
	maxColspan = 1000
	maxRowspan = 65534
)

type tableGrid struct {
	rows           [][]*goquery.Selection
	width, headers int
}

type expansionBudget struct {
	nodes, bytes int
}

func expandTableSpans(doc *goquery.Selection) {
	budget := expansionBudget{nodes: 1 << 16, bytes: 4 << 20}
	tables := doc.Find("td[colspan], th[colspan], td[rowspan], th[rowspan]").Closest("table")
	for _, table := range tables.EachIter() {
		if table.ParentsFiltered("table, pre, code").Length() != 0 || table.Find("table").Length() != 0 {
			continue
		}
		remaining := budget
		if grid := layoutTable(table, &remaining); grid != nil {
			grid.replace(table)
			budget = remaining
		}
	}
}

func span(cell *goquery.Selection, name string, limit int) (int, bool) {
	n, err := strconv.ParseUint(strings.TrimSpace(cell.AttrOr(name, "1")), 10, 16)
	return int(n), err == nil && int(n) <= limit
}

func (b *expansionBudget) reserve(cell *goquery.Selection, copies int) bool {
	for n := range cell.Get(0).Descendants() {
		size := len(n.Data)
		for _, a := range n.Attr {
			size += len(a.Key) + len(a.Val)
		}
		if size > b.bytes/copies || 1+len(n.Attr) > b.nodes/copies {
			return false
		}
		b.bytes -= copies * size
		b.nodes -= copies * (1 + len(n.Attr))
	}
	return true
}

func (grid *tableGrid) place(cell *goquery.Selection, x, y, width, height int) bool {
	for i := y; i < y+height; i++ {
		row := grid.rows[i]
		for len(row) < x+width {
			row = append(row, nil)
		}
		for j := x; j < x+width; j++ {
			if row[j] != nil {
				return false
			}
			row[j] = cell
		}
		grid.rows[i] = row
	}
	return true
}

func layoutTable(table *goquery.Selection, budget *expansionBudget) *tableGrid {
	head := table.ChildrenFiltered("thead")
	groups := head.AddSelection(table.ChildrenFiltered("tbody")).AddSelection(table.ChildrenFiltered("tfoot"))
	height := groups.ChildrenFiltered("tr").Length()
	if height == 0 || height > budget.nodes {
		return nil
	}
	grid := &tableGrid{
		rows:    make([][]*goquery.Selection, height),
		headers: head.ChildrenFiltered("tr").Length(),
	}
	implicitHeaders := grid.headers == 0
	y := 0
	expanded := false
	for _, group := range groups.EachIter() {
		rows := group.ChildrenFiltered("tr")
		for i, row := range rows.EachIter() {
			cells := row.ChildrenFiltered("th, td")
			if implicitHeaders && y == grid.headers && cells.Length() > 0 && !cells.Is("td, [scope=row], [scope=rowgroup]") {
				grid.headers++
			}
			x := 0
			for _, cell := range cells.EachIter() {
				for x < len(grid.rows[y]) && grid.rows[y][x] != nil {
					x++
				}
				w, validWidth := span(cell, "colspan", maxColspan)
				h, validHeight := span(cell, "rowspan", maxRowspan)
				if !validWidth || w == 0 || !validHeight {
					return nil
				}
				if h == 0 || h > rows.Length()-i {
					h = rows.Length() - i
				}
				grid.width = max(grid.width, x+w)
				if !budget.reserve(cell, w*h) || grid.width > budget.nodes/height {
					return nil
				}
				if !grid.place(cell, x, y, w, h) {
					return nil
				}
				expanded = expanded || w > 1 || h > 1
				x += w
			}
			y++
		}
	}
	if !expanded {
		return nil
	}
	budget.nodes -= grid.width * height
	for i := range grid.rows {
		for len(grid.rows[i]) < grid.width {
			grid.rows[i] = append(grid.rows[i], nil)
		}
	}
	return grid
}

func element(parent *html.Node, name atom.Atom) *html.Node {
	node := &html.Node{Type: html.ElementNode, DataAtom: name, Data: name.String()}
	parent.AppendChild(node)
	return node
}

func appendContents(dst *html.Node, cell *goquery.Selection) {
	children := cell.Contents().Clone().Nodes
	for i, child := range children {
		if child.Type == html.TextNode && i == 0 {
			child.Data = strings.TrimLeftFunc(child.Data, unicode.IsSpace)
		}
		if child.Type == html.TextNode && i == len(children)-1 {
			child.Data = strings.TrimRightFunc(child.Data, unicode.IsSpace)
		}
		dst.AppendChild(child)
	}
}

func (grid *tableGrid) replace(table *goquery.Selection) {
	groups := table.ChildrenFiltered("thead, tbody, tfoot, tr")
	for _, code := range groups.Find("pre, code").Not("pre code, code code").EachIter() {
		for node := range code.Get(0).Descendants() {
			if node.Type == html.TextNode {
				node.Data = strings.ReplaceAll(node.Data, "|", `\|`)
			}
		}
	}
	groups.Remove()
	if grid.headers > 0 {
		header := element(element(table.Get(0), atom.Thead), atom.Tr)
		for x := range grid.width {
			th := element(header, atom.Th)
			var previous *goquery.Selection
			for _, row := range grid.rows[:grid.headers] {
				cell := row[x]
				if cell == nil || cell == previous {
					continue
				}
				previous = cell
				if align, ok := cell.Attr("align"); ok {
					th.Attr = []html.Attribute{{Key: "align", Val: align}}
				}
				if cell.Children().Length() == 0 && strings.TrimSpace(cell.Text()) == "" {
					continue
				}
				if th.FirstChild != nil {
					th.AppendChild(&html.Node{Type: html.TextNode, Data: " / "})
				}
				appendContents(th, cell)
			}
		}
	}
	body := element(table.Get(0), atom.Tbody)
	for _, row := range grid.rows[grid.headers:] {
		tr := element(body, atom.Tr)
		for _, cell := range row {
			td := element(tr, atom.Td)
			if cell != nil {
				appendContents(td, cell)
			}
		}
	}
}
