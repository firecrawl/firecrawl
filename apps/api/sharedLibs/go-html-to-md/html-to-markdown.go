package main

/*
#include <stdlib.h>
*/
import "C"
import (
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

var sharedConverter = newMarkdownConverter()

func newMarkdownConverter() *md.Converter {
	converter := md.NewConverter("", true, nil)
	converter.Use(plugin.GitHubFlavored())
	converter.Use(plugin.RobustCodeBlock())
	converter.Use(layoutSpacingPlugin())
	return converter
}

func convertHTMLToMarkdown(input string) string {
	markdown, err := sharedConverter.ConvertString(input)
	if err != nil {
		return ""
	}
	return markdown
}

//export ConvertHTMLToMarkdown
func ConvertHTMLToMarkdown(html *C.char) *C.char {
	return C.CString(convertHTMLToMarkdown(C.GoString(html)))
}

//export FreeCString
func FreeCString(s *C.char) {
	C.free(unsafe.Pointer(s))
}

func main() {
	// Required for -buildmode=c-shared.
}

const isoCurrencies = "AED|ARS|AUD|BRL|CAD|CHF|CLP|CNY|COP|CZK|DKK|EUR|GBP|HKD|IDR|ILS|INR|JPY|KRW|MXN|MYR|NOK|NZD|PEN|PHP|PLN|SAR|SEK|SGD|THB|TRY|TWD|USD|VND|ZAR"

var (
	currencyPriceRe      = regexp.MustCompile(`(?:^|[^\p{L}\p{N}.])(?:(?:[A-Z]{1,3})?\p{Sc}\s*[-+\x{2212}]?|(?:` + isoCurrencies + `|Rs\.|kr\.)\s+[-+\x{2212}]?)\d+(?:,\d{3})*$`)
	standaloneIntRe      = regexp.MustCompile(`(?:^|[^\p{L}\p{N}.,])\d+(?:,\d{3})*$`)
	trailingCurrencyRe   = regexp.MustCompile(`^\s*(?:\p{Sc}|(?:` + isoCurrencies + `|kr|zł)(?:$|[^\p{L}\p{N}]))`)
	standaloneCurrencyRe = regexp.MustCompile(`^(?:[A-Z]{1,3})?\p{Sc}$`)
	footnoteMetaRe       = regexp.MustCompile(`(?i)footnote|noteref|fnref|cite_ref|reference|citation`)
	decimalCentsRe       = regexp.MustCompile(`^\.\d{2}$`)
	collapseSpaceRe      = regexp.MustCompile(`\s+`)

	sectioningTags = strings.Fields("address article aside details dialog dl fieldset figcaption figure footer header hgroup legend main nav search section summary")
	blockTags      = tagSet("address article aside blockquote br caption col colgroup dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr legend li main nav ol p pre search section summary table tbody td tfoot th thead tr ul")
	structuralTags = tagSet("code colgroup datalist dl head html kbd menu noscript ol optgroup pre samp script select style table tbody textarea tfoot thead tr tt ul")
	codeTags       = tagSet("pre code kbd samp tt")
	widgetTags     = tagSet("button meter output progress small svg time")
	trimmedTags    = tagSet("a strong b i em del s strike code")
	alwaysPadTags  = tagSet("del s strike kbd samp tt")
	uriSchemeTags  = tagSet("about: blob: data: file: ftp: git: gs: http: https: javascript: mailto: s3: sftp: ssh: tel: urn: ws: wss:")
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
			// Drop tags CommonMark ignores so CollectText never reads script or style bodies.
			selection.Find("script,style,textarea,template").Remove()
			normalizeSplitPriceSups(selection)
			for _, node := range selection.Nodes {
				insertSiblingSpaces(node)
			}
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
				Filter: []string{"strong", "b"},
				Replacement: func(content string, selection *goquery.Selection, options *md.Options) *string {
					if options == nil || options.StrongDelimiter != "**" || len(selection.Nodes) == 0 ||
						selection.Parent().Is("strong, b") || content == "" ||
						content != strings.TrimSpace(content) || strings.Contains(content, "\n") {
						return nil
					}
					first, _ := utf8.DecodeRuneInString(content)
					last, _ := utf8.DecodeLastRuneInString(content)
					intraLeft := unicode.IsLower(first) && touchesLower(selection.Nodes[0], false)
					intraRight := unicode.IsLetter(last) && touchesLower(selection.Nodes[0], true)
					if !intraLeft && !intraRight {
						return nil
					}
					out := md.AddSpaceIfNessesary(selection, "**"+content+"**")
					if intraLeft {
						out = strings.TrimLeft(out, " ")
					}
					if intraRight {
						out = strings.TrimRight(out, " ")
					}
					return &out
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
	isFootnote := func(n *html.Node) bool {
		return strings.EqualFold(attr(n, "role"), "doc-noteref") || footnoteMetaRe.MatchString(attr(n, "class")+" "+attr(n, "id"))
	}
	root.Find("sup").Each(func(_ int, sel *goquery.Selection) {
		sup, cents := sel.Nodes[0], strings.TrimSpace(sel.Text())
		if len(cents) != 2 || cents[0] < '0' || cents[0] > '9' || cents[1] < '0' || cents[1] > '9' ||
			sel.ParentsFiltered("pre,code,kbd,samp,tt").Length() > 0 || sel.Find("a").Length() > 0 || isFootnote(sup) {
			return
		}
		for p := sup.Parent; p != nil; p = p.Parent {
			if isTag(p, "a") && (strings.HasPrefix(strings.TrimSpace(attr(p, "href")), "#") || isFootnote(p) || strings.TrimSpace(md.CollectText(p)) == cents) {
				return
			}
		}
		prev := strings.TrimRightFunc(inlineContext(sup, false), unicode.IsSpace)
		next := inlineContext(sup, true)
		if !currencyPriceRe.MatchString(prev) && !(standaloneIntRe.MatchString(prev) && trailingCurrencyRe.MatchString(next)) {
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

func insertSiblingSpaces(node *html.Node) {
	if node == nil || (node.Type != html.ElementNode && node.Type != html.DocumentNode) || isIn(node, codeTags) {
		return
	}
	canSpace := !isIn(node, structuralTags)
	var prev *html.Node
	sawSpace := false
	for child := node.FirstChild; child != nil; child = child.NextSibling {
		if child.Type == html.CommentNode {
			continue
		}
		if child.Type == html.TextNode && strings.TrimSpace(child.Data) == "" {
			sawSpace = true
			continue
		}
		insertSiblingSpaces(child)
		if !hasContent(child) {
			continue
		}
		if canSpace && prev != nil && !sawSpace && needsSpace(prev, child) {
			node.InsertBefore(&html.Node{Type: html.TextNode, Data: " "}, child)
		}
		prev, sawSpace = child, false
	}
}

func needsSpace(prev, next *html.Node) bool {
	if isBlock(prev) || isBlock(next) || soleSupSub(next) != nil {
		return false
	}
	if sup := soleSupSub(prev); sup != nil && !decimalCentsRe.MatchString(strings.TrimSpace(md.CollectText(sup))) {
		return false
	}
	prevText, nextText := cleanText(prev), cleanText(next)
	last, lastSz := utf8.DecodeLastRuneInString(prevText)
	first, firstSz := utf8.DecodeRuneInString(nextText)
	if lastSz == 0 || firstSz == 0 || unicode.IsSpace(last) || unicode.IsSpace(first) ||
		strings.ContainsRune(".,;:!?)]}%'\"\u2019\u201d/-\u2013\u2014\u00b0\u2032\u2033\u00ae\u2122\u00a9", first) ||
		unicode.Is(unicode.Sc, last) || strings.ContainsRune("([{\u201c\u2018'\"/-\u2013\u2014+#@.", last) {
		return false
	}
	if isIn(prev, widgetTags) || isIn(next, widgetTags) {
		return true
	}
	if prev.Type != html.ElementNode || next.Type != html.ElementNode {
		return false
	}
	prevTrim, nextTrim := strings.TrimSpace(prevText), strings.TrimSpace(nextText)
	if strings.ContainsRune(prevTrim, ' ') || strings.ContainsRune(nextTrim, ' ') ||
		(unicode.IsLetter(last) && (unicode.Is(unicode.Sc, first) || first == '(' || first == '[')) {
		return true
	}
	if unicode.IsDigit(last) && isNonCJKLetter(first) {
		return !strings.Contains(" st nd rd th ", " "+strings.ToLower(nextTrim)+" ")
	}
	if isNonCJKLetter(last) && unicode.IsDigit(first) {
		return utf8.RuneCountInString(prevTrim) > 1 && !(utf8.RuneCountInString(nextTrim) == 1 && prevTrim == strings.ToUpper(prevTrim))
	}
	if last == ':' && len(prevTrim) >= 2 && !uriSchemeTags[strings.ToLower(prevTrim)] {
		before, _ := utf8.DecodeLastRuneInString(prevTrim[:len(prevTrim)-1])
		return unicode.IsLetter(before) && !strings.ContainsAny(nextTrim, "@:")
	}
	return (unicode.IsLetter(last) || unicode.IsDigit(last)) && first == '@' &&
		(isTag(prev, "strong") || isTag(prev, "b") || strings.Count(nextTrim, "@") >= 2 || !strings.ContainsRune(nextTrim, '.'))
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
	prevText, nextText := cleanText(prev), cleanText(next)
	nextFirst, nextSz := utf8.DecodeRuneInString(nextText)
	if last, sz := utf8.DecodeLastRuneInString(prevText); !isIn(prev, trimmedTags) && sz > 0 && unicode.IsSpace(last) {
		return false
	}
	if (!isIn(next, trimmedTags) && nextSz > 0 && unicode.IsSpace(nextFirst)) ||
		(prev.Type == html.ElementNode && nextSz > 0 && unicode.IsDigit(nextFirst) && standaloneCurrencyRe.MatchString(strings.TrimSpace(prevText))) {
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

func inlineContext(node *html.Node, forward bool) string {
	var parts []string
	for cur := node; cur != nil && len(parts) < 8; cur = cur.Parent {
		for s := step(cur, forward); s != nil && len(parts) < 8; s = step(s, forward) {
			if isBlock(s) {
				goto done
			}
			if s.Type != html.CommentNode {
				parts = append(parts, cleanText(s))
			}
		}
		if cur.Parent == nil || cur.Parent.Type != html.ElementNode || isBlock(cur.Parent) {
			break
		}
	}
done:
	if !forward {
		for i, j := 0, len(parts)-1; i < j; i, j = i+1, j-1 {
			parts[i], parts[j] = parts[j], parts[i]
		}
	}
	return strings.Join(parts, "")
}

func cleanText(n *html.Node) string { return collapseSpaceRe.ReplaceAllString(md.CollectText(n), " ") }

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
	for s := step(n, forward); s != nil; s = step(s, forward) {
		if s.Type != html.CommentNode && !(s.Type == html.TextNode && strings.TrimSpace(s.Data) == "") && hasContent(s) {
			return s
		}
	}
	return nil
}

func touchesLower(n *html.Node, forward bool) bool {
	s := step(n, forward)
	for s != nil && s.Type == html.CommentNode {
		s = step(s, forward)
	}
	if s == nil || (s.Type != html.TextNode && !isTag(s, "span")) {
		return false
	}
	text := cleanText(s)
	r, sz := utf8.DecodeLastRuneInString(text)
	if forward {
		r, sz = utf8.DecodeRuneInString(text)
	}
	return sz > 0 && unicode.IsLower(r)
}

func soleSupSub(n *html.Node) *html.Node {
	for isTag(n, "span") {
		children := (&goquery.Selection{Nodes: []*html.Node{n}}).Children()
		if children.Length() != 1 || strings.TrimSpace(md.CollectText(n)) != strings.TrimSpace(md.CollectText(children.Nodes[0])) {
			return nil
		}
		n = children.Nodes[0]
	}
	if isTag(n, "sup") || isTag(n, "sub") {
		return n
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

func isNonCJKLetter(r rune) bool {
	return unicode.IsLetter(r) && !unicode.Is(unicode.Han, r) && !unicode.Is(unicode.Hiragana, r) && !unicode.Is(unicode.Katakana, r)
}

func step(n *html.Node, forward bool) *html.Node {
	if forward {
		return n.NextSibling
	}
	return n.PrevSibling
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
