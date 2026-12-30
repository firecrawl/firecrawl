package main

/*
#include <stdlib.h>
*/
import "C"
import (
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

var blockElementTags = map[string]struct{}{
	"address": {}, "article": {}, "aside": {}, "blockquote": {}, "caption": {},
	"col": {}, "colgroup": {}, "dd": {}, "details": {}, "dialog": {}, "div": {},
	"dl": {}, "dt": {}, "fieldset": {}, "figcaption": {}, "figure": {},
	"footer": {}, "form": {}, "h1": {}, "h2": {}, "h3": {}, "h4": {}, "h5": {},
	"h6": {}, "header": {}, "hgroup": {}, "hr": {}, "legend": {}, "li": {},
	"main": {}, "nav": {}, "ol": {}, "p": {}, "pre": {}, "search": {},
	"section": {}, "summary": {}, "table": {}, "tbody": {}, "td": {},
	"tfoot": {}, "th": {}, "thead": {}, "tr": {}, "ul": {},
}

var html5BlockRuleTags = []string{
	"address", "article", "aside", "details", "dialog", "dl", "fieldset",
	"figcaption", "figure", "footer", "header", "hgroup", "legend", "main",
	"nav", "search", "section", "summary",
}

var nonInlineContainerTags = map[string]struct{}{
	"code": {}, "colgroup": {}, "datalist": {}, "dl": {}, "head": {},
	"html": {}, "kbd": {}, "menu": {}, "noscript": {}, "ol": {}, "optgroup": {},
	"pre": {}, "samp": {}, "script": {}, "select": {}, "style": {}, "table": {},
	"tbody": {}, "textarea": {}, "tfoot": {}, "thead": {}, "tr": {}, "tt": {},
	"ul": {},
}

var codeLikeTags = map[string]struct{}{
	"code": {}, "kbd": {}, "pre": {}, "samp": {}, "tt": {},
}

var removedElementTags = map[string]struct{}{
	"head": {}, "link": {}, "meta": {}, "noscript": {}, "script": {},
	"style": {}, "template": {}, "textarea": {},
}

var distinctWidgetTags = map[string]struct{}{
	"button": {}, "meter": {}, "output": {}, "progress": {}, "small": {},
	"svg": {}, "time": {},
}

var isoCurrencyCodes = map[string]struct{}{
	"AED": {}, "ARS": {}, "AUD": {}, "BRL": {}, "CAD": {}, "CHF": {}, "CLP": {},
	"CNY": {}, "COP": {}, "CZK": {}, "DKK": {}, "EUR": {}, "GBP": {}, "HKD": {},
	"IDR": {}, "ILS": {}, "INR": {}, "JPY": {}, "KRW": {}, "MXN": {}, "MYR": {},
	"NOK": {}, "NZD": {}, "PEN": {}, "PHP": {}, "PLN": {}, "SAR": {}, "SEK": {},
	"SGD": {}, "THB": {}, "TRY": {}, "TWD": {}, "USD": {}, "VND": {}, "ZAR": {},
}

var uriSchemePrefixes = map[string]struct{}{
	"about:": {}, "blob:": {}, "data:": {}, "file:": {}, "ftp:": {}, "git:": {},
	"gs:": {}, "http:": {}, "https:": {}, "javascript:": {}, "mailto:": {},
	"s3:": {}, "sftp:": {}, "ssh:": {}, "tel:": {}, "urn:": {}, "ws:": {}, "wss:": {},
}

var englishOrdinalSuffixes = map[string]struct{}{
	"nd": {}, "rd": {}, "st": {}, "th": {},
}

type nodeTextSummary struct {
	hasText          bool
	hasRenderable    bool
	firstRune        rune
	lastRune         rune
	hasLower         bool
	hasInternalSpace bool
	runeCount        int
	startsWithSpace  bool
	endsWithSpace    bool
}

func layoutSpacingPlugin() md.Plugin {
	return func(c *md.Converter) []md.Rule {
		c.Before(func(selec *goquery.Selection) {
			for _, n := range selec.Nodes {
				normalizeSplitPriceSups(n, false)
				insertSiblingSpaces(n, false)
			}
		})

		return []md.Rule{
			{
				Filter: html5BlockRuleTags,
				Replacement: func(content string, selec *goquery.Selection, opt *md.Options) *string {
					if strings.TrimSpace(content) == "" {
						return md.String("")
					}
					trimmed := strings.Trim(content, "\n")
					parent := goquery.NodeName(selec.Parent())
					if md.IsInlineElement(parent) || parent == "li" {
						return md.String("\n" + trimmed + "\n")
					}
					// Avoid md.TrimpLeadingSpaces here so nested <ol> and multi-paragraph <li> indentation stays intact.
					return md.String("\n\n" + trimmed + "\n\n")
				},
			},
			{
				Filter: []string{"dt"},
				Replacement: func(content string, selec *goquery.Selection, opt *md.Options) *string {
					trimmed := strings.TrimSpace(content)
					if trimmed == "" {
						return md.String("")
					}
					if len(selec.Nodes) > 0 {
						if prev := prevMeaningfulSibling(selec.Nodes[0]); isElementTag(prev, "dt") {
							return md.String(trimmed + "\n")
						}
					}
					return md.String("\n\n" + trimmed + "\n")
				},
			},
			{
				Filter: []string{"dd"},
				Replacement: func(content string, selec *goquery.Selection, opt *md.Options) *string {
					trimmed := strings.TrimSpace(content)
					if trimmed == "" {
						return md.String("")
					}
					if len(selec.Nodes) > 0 {
						if prev := prevMeaningfulSibling(selec.Nodes[0]); isElementTag(prev, "dt") || isElementTag(prev, "dd") {
							return md.String(trimmed + "\n")
						}
					}
					return md.String("\n" + trimmed + "\n")
				},
			},
			{
				Filter: []string{"strong", "b"},
				Replacement: func(content string, selec *goquery.Selection, opt *md.Options) *string {
					if opt == nil || opt.StrongDelimiter != "**" || len(selec.Nodes) == 0 {
						return nil
					}
					parent := selec.Parent()
					if parent.Is("strong") || parent.Is("b") {
						return nil
					}
					if content == "" || content != strings.TrimSpace(content) || strings.Contains(content, "\n") {
						return nil
					}
					node := selec.Nodes[0]
					first, _ := utf8.DecodeRuneInString(content)
					last, _ := utf8.DecodeLastRuneInString(content)
					intraLeft := isIntrawordSiblingLeft(node, first)
					intraRight := isIntrawordSiblingRight(node, last)
					if !intraLeft && !intraRight {
						return nil
					}
					out := "**" + content + "**"
					if !intraLeft && needsLeadingSpaceForFormatted(node) {
						out = " " + out
					}
					if !intraRight && needsTrailingSpaceForFormatted(node) {
						out = out + " "
					}
					return &out
				},
			},
			{
				Filter: []string{"#text"},
				Replacement: func(content string, selec *goquery.Selection, opt *md.Options) *string {
					if len(selec.Nodes) == 0 {
						return nil
					}
					text := selec.Nodes[0].Data
					if strings.TrimSpace(text) != "" {
						return nil
					}
					if shouldEmitInlineWhitespace(selec.Nodes[0]) {
						return md.String(" ")
					}
					return md.String("")
				},
			},
		}
	}
}

func normalizeSplitPriceSups(n *html.Node, insideCode bool) {
	if n == nil {
		return
	}
	if n.Type == html.ElementNode {
		tag := strings.ToLower(n.Data)
		if _, removed := removedElementTags[tag]; removed {
			return
		}
		if _, isCode := codeLikeTags[tag]; isCode {
			insideCode = true
		}
		if tag == "sup" && !insideCode {
			if cents, ok := matchSplitPriceSup(n); ok {
				rewriteSupWithDecimal(n, cents)
				trimTrailingSpaceBeforeSplitPriceSup(n)
				return
			}
		}
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		normalizeSplitPriceSups(c, insideCode)
	}
}

func matchSplitPriceSup(sup *html.Node) (string, bool) {
	raw := collectCollapsedText(sup, 8)
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) != 2 || !isASCIIDigit(trimmed[0]) || !isASCIIDigit(trimmed[1]) {
		return "", false
	}
	if isFootnoteSup(sup) || hasDescendantTag(sup, "a") || hasFootnoteAnchorAncestor(sup, trimmed) {
		return "", false
	}

	prevText := collectPrecedingInlineText(sup, 64)
	nextText := collectFollowingInlineText(sup, 24)
	if !isSplitPriceContext(prevText, nextText) {
		return "", false
	}
	return trimmed, true
}

func rewriteSupWithDecimal(sup *html.Node, cents string) {
	for sup.FirstChild != nil {
		sup.RemoveChild(sup.FirstChild)
	}
	sup.AppendChild(&html.Node{
		Type: html.TextNode,
		Data: "." + cents,
	})
}

func trimTrailingSpaceBeforeSplitPriceSup(sup *html.Node) {
	cur := sup
	for cur != nil {
		for p := cur.PrevSibling; p != nil; p = p.PrevSibling {
			if p.Type == html.CommentNode {
				continue
			}
			if p.Type == html.TextNode {
				trimmed := strings.TrimRightFunc(p.Data, unicode.IsSpace)
				p.Data = trimmed
				if trimmed != "" {
					return
				}
				continue
			}
			if p.Type == html.ElementNode {
				if _, removed := removedElementTags[strings.ToLower(p.Data)]; removed {
					continue
				}
			}
			return
		}
		parent := cur.Parent
		if parent == nil || !isElementTag(parent, "span") {
			return
		}
		cur = parent
	}
}

func isNormalizedSplitPriceSup(n *html.Node) bool {
	sup := unwrapSingleSup(n)
	if sup == nil {
		return false
	}
	txt := strings.TrimSpace(collectCollapsedText(sup, 6))
	return len(txt) == 3 && txt[0] == '.' && isASCIIDigit(txt[1]) && isASCIIDigit(txt[2])
}

func insertSiblingSpaces(n *html.Node, insideCode bool) nodeTextSummary {
	if n == nil {
		return nodeTextSummary{}
	}
	if n.Type == html.TextNode {
		return summarizeText(n.Data)
	}
	if n.Type != html.ElementNode && n.Type != html.DocumentNode {
		return nodeTextSummary{}
	}

	tag := strings.ToLower(n.Data)
	if n.Type == html.ElementNode {
		if _, removed := removedElementTags[tag]; removed {
			return nodeTextSummary{}
		}
		if tag == "img" || tag == "iframe" {
			if strings.TrimSpace(nodeAttr(n, "src")) != "" {
				return nodeTextSummary{hasRenderable: true}
			}
			return nodeTextSummary{}
		}
		if tag == "br" || tag == "hr" {
			return nodeTextSummary{hasRenderable: true}
		}
	}

	childInsideCode := insideCode
	if n.Type == html.ElementNode {
		if _, isCode := codeLikeTags[tag]; isCode {
			childInsideCode = true
		}
	}

	canInsert := !childInsideCode
	if n.Type == html.ElementNode {
		if _, blocked := nonInlineContainerTags[tag]; blocked {
			canInsert = false
		}
	}

	var agg nodeTextSummary
	var prev *html.Node
	var prevSummary nodeTextSummary
	sawWhitespace := false

	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if c.Type == html.CommentNode {
			continue
		}
		if c.Type == html.TextNode && strings.TrimSpace(c.Data) == "" {
			sawWhitespace = true
			if agg.hasText {
				agg.endsWithSpace = true
			} else {
				agg.startsWithSpace = true
			}
			continue
		}

		curSummary := insertSiblingSpaces(c, childInsideCode)
		if !curSummary.hasRenderable {
			continue
		}

		if canInsert && prev != nil && !sawWhitespace {
			if shouldInsertSpaceBetween(n, prev, prevSummary, c, curSummary) {
				n.InsertBefore(&html.Node{Type: html.TextNode, Data: " "}, c)
				if agg.hasText {
					agg.endsWithSpace = true
				}
			}
		}

		mergeSummary(&agg, curSummary)
		prev = c
		prevSummary = curSummary
		sawWhitespace = false
	}

	if n.Type == html.ElementNode && tag == "a" && !agg.hasRenderable && linkHasFallbackLabel(n) {
		agg.hasRenderable = true
		label := nodeAttr(n, "title")
		if label == "" {
			label = nodeAttr(n, "aria-label")
		}
		mergeSummary(&agg, summarizeText(label))
	}

	return agg
}

func summarizeText(s string) nodeTextSummary {
	var sum nodeTextSummary
	if s == "" {
		return sum
	}
	first, _ := utf8.DecodeRuneInString(s)
	last, _ := utf8.DecodeLastRuneInString(s)
	sum.startsWithSpace = unicode.IsSpace(first)
	sum.endsWithSpace = unicode.IsSpace(last)

	seenNonSpace := false
	seenSpaceAfterText := false
	for _, r := range s {
		if unicode.IsSpace(r) {
			if seenNonSpace {
				seenSpaceAfterText = true
			}
			continue
		}
		if !seenNonSpace {
			sum.firstRune = r
			seenNonSpace = true
		} else if seenSpaceAfterText {
			sum.hasInternalSpace = true
		}
		sum.lastRune = r
		if unicode.IsLower(r) {
			sum.hasLower = true
		}
		if sum.runeCount < 2 {
			sum.runeCount++
		}
	}
	sum.hasText = seenNonSpace
	sum.hasRenderable = seenNonSpace
	return sum
}

func mergeSummary(agg *nodeTextSummary, child nodeTextSummary) {
	if !child.hasRenderable {
		return
	}
	if child.hasText {
		if !agg.hasText {
			agg.firstRune = child.firstRune
			if !agg.startsWithSpace {
				agg.startsWithSpace = child.startsWithSpace
			}
		} else if agg.endsWithSpace || child.startsWithSpace {
			agg.hasInternalSpace = true
		}
		agg.lastRune = child.lastRune
		agg.endsWithSpace = child.endsWithSpace
		if child.hasLower {
			agg.hasLower = true
		}
		if child.hasInternalSpace {
			agg.hasInternalSpace = true
		}
		agg.runeCount += child.runeCount
		if agg.runeCount > 2 {
			agg.runeCount = 2
		}
		agg.hasText = true
	}
	agg.hasRenderable = true
}

func shouldInsertSpaceBetween(parent, prev *html.Node, prevSum nodeTextSummary, next *html.Node, nextSum nodeTextSummary) bool {
	if isBlockOrBreak(prev) || isBlockOrBreak(next) {
		return false
	}
	if !prevSum.hasText || !nextSum.hasText {
		return false
	}
	if prevSum.endsWithSpace || nextSum.startsWithSpace {
		return false
	}
	if unwrapSingleSupOrSub(next) != nil {
		return false
	}
	if unwrapSingleSupOrSub(prev) != nil && !isNormalizedSplitPriceSup(prev) {
		return false
	}
	if isAttachingOpeningRight(nextSum.firstRune) || isAttachingClosingLeft(prevSum.lastRune) {
		return false
	}
	if isDistinctWidget(prev) || isDistinctWidget(next) {
		return true
	}
	if prev.Type != html.ElementNode || next.Type != html.ElementNode {
		return false
	}

	last := prevSum.lastRune
	first := nextSum.firstRune

	if isDigitLetterBoundary(prev, prevSum, next, nextSum) {
		return true
	}
	if last == ':' && isLabelColonBoundary(prev, next) {
		return true
	}
	if (unicode.IsLetter(last) || unicode.IsDigit(last)) &&
		((first == '@' && isHandleMentionBoundary(prev, prevSum, next)) ||
			(unicode.IsLetter(last) && unicode.Is(unicode.Sc, first)) ||
			first == '(' || first == '[') {
		return true
	}
	if prevSum.hasInternalSpace || nextSum.hasInternalSpace {
		return true
	}
	if prevSum.runeCount >= 2 && nextSum.runeCount >= 2 && unicode.IsUpper(first) &&
		(last == ')' || last == ']' || last == '%' || last == '+') {
		return true
	}
	if hasFlexOrGridStyle(parent) || hasInlineBoxSpacingStyle(prev) || hasInlineBoxSpacingStyle(next) {
		return true
	}
	return false
}

func isDigitLetterBoundary(prev *html.Node, prevSum nodeTextSummary, next *html.Node, nextSum nodeTextSummary) bool {
	last := prevSum.lastRune
	first := nextSum.firstRune
	if isCJK(last) || isCJK(first) {
		return false
	}
	if unicode.IsDigit(last) && unicode.IsLetter(first) {
		nextTxt := strings.ToLower(strings.TrimSpace(collectCollapsedText(next, 6)))
		if _, ordinal := englishOrdinalSuffixes[nextTxt]; ordinal {
			return false
		}
		return true
	}
	if unicode.IsLetter(last) && unicode.IsDigit(first) {
		if prevSum.runeCount == 1 {
			return false
		}
		if !prevSum.hasLower && nextSum.runeCount == 1 {
			return false
		}
		return true
	}
	return false
}

func isLabelColonBoundary(prev, next *html.Node) bool {
	txt := strings.TrimSpace(collectTrailingCollapsedText(prev, 16))
	if len(txt) < 2 || !strings.HasSuffix(txt, ":") {
		return false
	}
	lower := strings.ToLower(txt)
	if _, isScheme := uriSchemePrefixes[lower]; isScheme {
		return false
	}
	beforeColon, _ := utf8.DecodeLastRuneInString(txt[:len(txt)-1])
	if !unicode.IsLetter(beforeColon) {
		return false
	}
	nextTxt := strings.TrimSpace(collectCollapsedText(next, 64))
	if strings.ContainsAny(nextTxt, "@:") {
		return false
	}
	return true
}

func isHandleMentionBoundary(prev *html.Node, prevSum nodeTextSummary, next *html.Node) bool {
	if prevSum.hasInternalSpace || isFormattedElement(prev) {
		return true
	}
	// Preserve span-obfuscated emails like <span>alice</span><span>@example.com</span>
	// while separating fediverse handles (@user@host) or plain @mentions.
	nextTxt := strings.TrimSpace(collectCollapsedText(next, 64))
	if strings.Count(nextTxt, "@") >= 2 {
		return true
	}
	return !strings.ContainsRune(nextTxt, '.')
}

func shouldEmitInlineWhitespace(node *html.Node) bool {
	parent := node.Parent
	if parent != nil && parent.Type == html.ElementNode {
		if _, blocked := nonInlineContainerTags[strings.ToLower(parent.Data)]; blocked {
			return false
		}
	}

	var prev *html.Node
	for p := node.PrevSibling; p != nil; p = p.PrevSibling {
		if p.Type == html.CommentNode {
			continue
		}
		if p.Type == html.TextNode && strings.TrimSpace(p.Data) == "" {
			// Only the first whitespace node in a run separated by comments emits a space.
			return false
		}
		if !nodeHasRenderableContent(p) {
			continue
		}
		prev = p
		break
	}
	if prev == nil || isBlockOrBreak(prev) {
		return false
	}

	var next *html.Node
	for nx := node.NextSibling; nx != nil; nx = nx.NextSibling {
		if nx.Type == html.CommentNode {
			continue
		}
		if nx.Type == html.TextNode && strings.TrimSpace(nx.Data) == "" {
			continue
		}
		if !nodeHasRenderableContent(nx) {
			continue
		}
		next = nx
		break
	}
	if next == nil || isBlockOrBreak(next) {
		return false
	}

	if isNormalizedSplitPriceSup(next) {
		return false
	}

	nextFirst, nextHasRune := firstRuneOfNode(next)
	if !isUtilsTrimmedElement(prev) {
		if prevLast, ok := lastRuneOfNode(prev); ok && unicode.IsSpace(prevLast) {
			return false
		}
	}
	if !isUtilsTrimmedElement(next) && nextHasRune && unicode.IsSpace(nextFirst) {
		return false
	}

	// Keep pretty-printed split currency symbols attached to their integer part:
	// <span>$</span>\n<span>319</span> -> "$319" rather than "$ 319".
	if prev.Type == html.ElementNode && nextHasRune && unicode.IsDigit(nextFirst) && isStandaloneCurrencySymbolNode(prev) {
		return false
	}

	// CommonMark and strikethrough rules call AddSpaceIfNessesary on these elements,
	// which skips whitespace-only #text nodes and adds its own padding space only when
	// upstream CollectText finds non-empty text in a sibling.
	if callsAddSpace(next) && upstreamWillPrependSpace(next) {
		return false
	}
	if callsAddSpace(prev) && upstreamWillAppendSpace(prev, next, nextFirst, nextHasRune) {
		return false
	}
	if callsAddSpace(prev) && !isUtilsTrimmedElement(next) && nextHasRune && isClosingPunct(nextFirst) {
		return false
	}

	return true
}

func upstreamWillPrependSpace(next *html.Node) bool {
	for p := next.PrevSibling; p != nil; p = p.PrevSibling {
		if p.Type == html.ElementNode && strings.EqualFold(p.Data, "br") {
			return false
		}
		raw := collectUpstreamTrailingText(p, 16)
		if strings.TrimSpace(raw) == "" {
			continue
		}
		if isUtilsTrimmedElement(p) {
			raw = strings.TrimSpace(raw)
		}
		last, size := utf8.DecodeLastRuneInString(raw)
		return size > 0 && !unicode.IsSpace(last)
	}
	return false
}

func upstreamWillAppendSpace(prev, next *html.Node, nextFirst rune, nextHasRune bool) bool {
	if isUtilsTrimmedElement(next) {
		return false
	}
	if !nextHasRune {
		return false
	}
	return !unicode.IsSpace(nextFirst) && !unicode.IsPunct(nextFirst)
}

func isSplitPriceContext(prevText, nextText string) bool {
	trimmedPrev := strings.TrimRightFunc(prevText, unicode.IsSpace)
	if trimmedPrev == "" {
		return false
	}

	intStart, ok := scanTrailingInteger(trimmedPrev)
	if !ok {
		return false
	}

	prefix := trimmedPrev[:intStart]
	if hasLeadingCurrency(prefix) {
		return true
	}

	if isStandaloneIntPrefix(prefix) && hasTrailingCurrency(nextText) {
		return true
	}
	return false
}

func scanTrailingInteger(s string) (int, bool) {
	i := len(s)
	if i == 0 || !isASCIIDigit(s[i-1]) {
		return 0, false
	}
	for i > 0 && (isASCIIDigit(s[i-1]) || s[i-1] == ',') {
		i--
	}
	num := s[i:]
	if num == "" || num[0] == ',' {
		return 0, false
	}
	if strings.ContainsRune(num, ',') {
		parts := strings.Split(num, ",")
		if len(parts[0]) == 0 || len(parts[0]) > 3 {
			return 0, false
		}
		for _, p := range parts[1:] {
			if len(p) != 3 {
				return 0, false
			}
		}
	}
	if i > 0 && s[i-1] == '.' {
		return 0, false
	}
	return i, true
}

func hasLeadingCurrency(prefix string) bool {
	p := strings.TrimRightFunc(prefix, unicode.IsSpace)
	if p == "" {
		return false
	}
	if strings.HasSuffix(p, "-") || strings.HasSuffix(p, "+") || strings.HasSuffix(p, "\u2212") {
		_, size := utf8.DecodeLastRuneInString(p)
		p = strings.TrimRightFunc(p[:len(p)-size], unicode.IsSpace)
		if p == "" {
			return false
		}
	}

	last, size := utf8.DecodeLastRuneInString(p)
	if unicode.Is(unicode.Sc, last) {
		before := p[:len(p)-size]
		if before == "" {
			return true
		}
		bLast, _ := utf8.DecodeLastRuneInString(before)
		if !unicode.IsLetter(bLast) && !unicode.IsDigit(bLast) {
			return true
		}
		j := len(before)
		count := 0
		for j > 0 && count < 4 {
			r, sz := utf8.DecodeLastRuneInString(before[:j])
			if !unicode.IsUpper(r) {
				break
			}
			j -= sz
			count++
		}
		if count >= 1 && count <= 3 {
			if j == 0 {
				return true
			}
			prevR, _ := utf8.DecodeLastRuneInString(before[:j])
			return !unicode.IsLetter(prevR) && !unicode.IsDigit(prevR)
		}
		return false
	}

	if strings.HasSuffix(p, "Rs.") || strings.HasSuffix(p, "kr.") {
		rem := p[:len(p)-3]
		if rem == "" {
			return true
		}
		r, _ := utf8.DecodeLastRuneInString(rem)
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	}

	if len(p) >= 3 {
		code := p[len(p)-3:]
		if _, ok := isoCurrencyCodes[code]; ok {
			rem := p[:len(p)-3]
			if rem == "" {
				return true
			}
			r, _ := utf8.DecodeLastRuneInString(rem)
			return !unicode.IsLetter(r) && !unicode.IsDigit(r)
		}
	}

	return false
}

func isStandaloneCurrencySymbolNode(n *html.Node) bool {
	text := strings.TrimSpace(collectCollapsedText(n, 16))
	if text == "" || len(text) > 8 {
		return false
	}
	last, size := utf8.DecodeLastRuneInString(text)
	if !unicode.Is(unicode.Sc, last) {
		return false
	}
	before := text[:len(text)-size]
	if before == "" {
		return true
	}
	if len(before) > 3 {
		return false
	}
	for _, r := range before {
		if !unicode.IsUpper(r) {
			return false
		}
	}
	return true
}

func isStandaloneIntPrefix(prefix string) bool {
	if prefix == "" {
		return true
	}
	r, _ := utf8.DecodeLastRuneInString(prefix)
	if r == '.' || r == ',' || unicode.IsLetter(r) || unicode.IsDigit(r) {
		return false
	}
	return true
}

func hasTrailingCurrency(nextText string) bool {
	s := strings.TrimLeftFunc(nextText, unicode.IsSpace)
	if s == "" {
		return false
	}
	first, _ := utf8.DecodeRuneInString(s)
	if unicode.Is(unicode.Sc, first) {
		return true
	}
	if len(s) >= 3 {
		code := s[:3]
		if _, ok := isoCurrencyCodes[code]; ok {
			if len(s) == 3 {
				return true
			}
			after, _ := utf8.DecodeRuneInString(s[3:])
			return !unicode.IsLetter(after) && !unicode.IsDigit(after)
		}
	}
	for _, tok := range []string{"kr", "zł"} {
		if strings.HasPrefix(s, tok) {
			if len(s) == len(tok) {
				return true
			}
			after, _ := utf8.DecodeRuneInString(s[len(tok):])
			return !unicode.IsLetter(after) && !unicode.IsDigit(after)
		}
	}
	return false
}

func collectPrecedingInlineText(node *html.Node, maxBytes int) string {
	var chunks []string
	total := 0
	cur := node
	for cur != nil && total < maxBytes {
		for p := cur.PrevSibling; p != nil && total < maxBytes; p = p.PrevSibling {
			if p.Type == html.CommentNode {
				continue
			}
			if isBlockOrBreak(p) {
				return joinReversed(chunks)
			}
			if p.Type == html.ElementNode {
				if _, removed := removedElementTags[strings.ToLower(p.Data)]; removed {
					continue
				}
			}
			txt := collectTrailingCollapsedText(p, maxBytes-total)
			if txt != "" {
				chunks = append(chunks, txt)
				total += len(txt)
			}
		}
		parent := cur.Parent
		if parent == nil || parent.Type != html.ElementNode || isBlockOrBreak(parent) {
			break
		}
		cur = parent
	}
	return joinReversed(chunks)
}

func collectFollowingInlineText(node *html.Node, maxBytes int) string {
	var b strings.Builder
	lastSpace := false
	cur := node
	for cur != nil && b.Len() < maxBytes {
		for nx := cur.NextSibling; nx != nil && b.Len() < maxBytes; nx = nx.NextSibling {
			if nx.Type == html.CommentNode {
				continue
			}
			if isBlockOrBreak(nx) {
				return b.String()
			}
			if nx.Type == html.ElementNode {
				if _, removed := removedElementTags[strings.ToLower(nx.Data)]; removed {
					continue
				}
			}
			collectCollapsedInto(nx, &b, maxBytes, &lastSpace)
		}
		parent := cur.Parent
		if parent == nil || parent.Type != html.ElementNode || isBlockOrBreak(parent) {
			break
		}
		cur = parent
	}
	return b.String()
}

func collectCollapsedText(n *html.Node, maxBytes int) string {
	var b strings.Builder
	lastSpace := false
	collectCollapsedInto(n, &b, maxBytes, &lastSpace)
	return b.String()
}

func collectCollapsedInto(n *html.Node, b *strings.Builder, maxBytes int, lastSpace *bool) {
	if n == nil || b.Len() >= maxBytes {
		return
	}
	if n.Type == html.TextNode {
		for _, r := range n.Data {
			if unicode.IsSpace(r) {
				if !*lastSpace && b.Len() < maxBytes {
					b.WriteByte(' ')
					*lastSpace = true
				}
				continue
			}
			rl := utf8.RuneLen(r)
			if rl < 0 || b.Len()+rl > maxBytes {
				return
			}
			b.WriteRune(r)
			*lastSpace = false
		}
		return
	}
	if n.Type == html.ElementNode {
		if _, removed := removedElementTags[strings.ToLower(n.Data)]; removed {
			return
		}
	}
	for c := n.FirstChild; c != nil && b.Len() < maxBytes; c = c.NextSibling {
		collectCollapsedInto(c, b, maxBytes, lastSpace)
	}
}

func collectTrailingCollapsedText(n *html.Node, maxBytes int) string {
	return collectTrailingText(n, maxBytes, true)
}

func collectUpstreamTrailingText(n *html.Node, maxBytes int) string {
	return collectTrailingText(n, maxBytes, false)
}

func collectTrailingText(n *html.Node, maxBytes int, skipRemoved bool) string {
	var rev []rune
	total := 0
	lastSpace := false
	var walk func(*html.Node)
	walk = func(cur *html.Node) {
		if cur == nil || total >= maxBytes {
			return
		}
		if cur.Type == html.TextNode {
			s := cur.Data
			for len(s) > 0 && total < maxBytes {
				r, sz := utf8.DecodeLastRuneInString(s)
				s = s[:len(s)-sz]
				if unicode.IsSpace(r) {
					if !lastSpace {
						rev = append(rev, ' ')
						total++
						lastSpace = true
					}
					continue
				}
				if total+sz > maxBytes {
					return
				}
				rev = append(rev, r)
				total += sz
				lastSpace = false
			}
			return
		}
		if skipRemoved && cur.Type == html.ElementNode {
			if _, removed := removedElementTags[strings.ToLower(cur.Data)]; removed {
				return
			}
		}
		for c := cur.LastChild; c != nil && total < maxBytes; c = c.PrevSibling {
			walk(c)
		}
	}
	walk(n)
	for i, j := 0, len(rev)-1; i < j; i, j = i+1, j-1 {
		rev[i], rev[j] = rev[j], rev[i]
	}
	return string(rev)
}

func firstRuneOfNode(n *html.Node) (rune, bool) {
	s := collectCollapsedText(n, 4)
	if s == "" {
		return 0, false
	}
	r, _ := utf8.DecodeRuneInString(s)
	return r, true
}

func lastRuneOfNode(n *html.Node) (rune, bool) {
	s := collectTrailingCollapsedText(n, 4)
	if s == "" {
		return 0, false
	}
	r, _ := utf8.DecodeLastRuneInString(s)
	return r, true
}

func joinReversed(chunks []string) string {
	var b strings.Builder
	for i := len(chunks) - 1; i >= 0; i-- {
		b.WriteString(chunks[i])
	}
	return b.String()
}

func isElementTag(n *html.Node, tag string) bool {
	return n != nil && n.Type == html.ElementNode && strings.EqualFold(n.Data, tag)
}

func isBlockOrBreak(n *html.Node) bool {
	if n == nil || n.Type != html.ElementNode {
		return false
	}
	tag := strings.ToLower(n.Data)
	if tag == "br" {
		return true
	}
	switch tag {
	case "h1", "h2", "h3", "h4", "h5", "h6":
		// CommonMark renders headings inside <a> inline as bold text.
		return !hasAncestorTag(n, "a")
	}
	_, ok := blockElementTags[tag]
	return ok
}

func isDistinctWidget(n *html.Node) bool {
	if n == nil || n.Type != html.ElementNode {
		return false
	}
	_, ok := distinctWidgetTags[strings.ToLower(n.Data)]
	return ok
}

func isFormattedElement(n *html.Node) bool {
	if n == nil || n.Type != html.ElementNode {
		return false
	}
	switch strings.ToLower(n.Data) {
	case "strong", "b", "em", "i", "a":
		return true
	}
	return false
}

func unwrapSingleSup(n *html.Node) *html.Node {
	el := unwrapSingleSupOrSub(n)
	if isElementTag(el, "sup") {
		return el
	}
	return nil
}

func unwrapSingleSupOrSub(n *html.Node) *html.Node {
	cur := n
	for cur != nil && cur.Type == html.ElementNode {
		tag := strings.ToLower(cur.Data)
		if tag == "sup" || tag == "sub" {
			return cur
		}
		if tag != "span" {
			return nil
		}
		var sole *html.Node
		for c := cur.FirstChild; c != nil; c = c.NextSibling {
			if c.Type == html.CommentNode {
				continue
			}
			if c.Type == html.TextNode && strings.TrimSpace(c.Data) == "" {
				continue
			}
			if sole != nil {
				return nil
			}
			sole = c
		}
		cur = sole
	}
	return nil
}

func isAttachingOpeningRight(r rune) bool {
	switch r {
	case '.', ',', ';', ':', '!', '?', ')', ']', '}', '%', '\'', '"',
		'\u2019', '\u201d', '/', '-', '\u2013', '\u2014', '\u00b0', '\u2032',
		'\u2033', '\u00ae', '\u2122', '\u00a9':
		return true
	}
	return false
}

func isAttachingClosingLeft(r rune) bool {
	if unicode.Is(unicode.Sc, r) {
		return true
	}
	switch r {
	case '(', '[', '{', '\u201c', '\u2018', '\'', '"', '/', '-', '\u2013',
		'\u2014', '+', '#', '@', '.':
		return true
	}
	return false
}

func isClosingPunct(r rune) bool {
	switch r {
	case '.', ',', ';', ':', '!', '?', ')', ']', '}', '%':
		return true
	}
	return false
}

func isCJK(r rune) bool {
	return unicode.Is(unicode.Han, r) || unicode.Is(unicode.Hiragana, r) || unicode.Is(unicode.Katakana, r)
}

func normalizeInlineStyle(n *html.Node) string {
	if n == nil || n.Type != html.ElementNode {
		return ""
	}
	raw := nodeAttr(n, "style")
	if raw == "" {
		return ""
	}
	var b strings.Builder
	b.Grow(len(raw))
	for _, r := range raw {
		if !unicode.IsSpace(r) {
			b.WriteRune(unicode.ToLower(r))
		}
	}
	return b.String()
}

func hasFlexOrGridStyle(n *html.Node) bool {
	style := normalizeInlineStyle(n)
	return strings.Contains(style, "display:flex") ||
		strings.Contains(style, "display:inline-flex") ||
		strings.Contains(style, "display:grid") ||
		strings.Contains(style, "display:inline-grid")
}

func hasInlineBoxSpacingStyle(n *html.Node) bool {
	style := normalizeInlineStyle(n)
	if style == "" {
		return false
	}
	if strings.Contains(style, "display:inline-block") {
		return true
	}
	for _, decl := range strings.Split(style, ";") {
		if strings.HasPrefix(decl, "margin-left:") || strings.HasPrefix(decl, "margin-right:") {
			val := decl[strings.IndexByte(decl, ':')+1:]
			if val != "" && val != "0" && val != "0px" && val != "0em" && val != "0rem" && val != "0%" {
				return true
			}
		}
	}
	return false
}

func prevMeaningfulSibling(node *html.Node) *html.Node {
	for p := node.PrevSibling; p != nil; p = p.PrevSibling {
		if p.Type == html.CommentNode {
			continue
		}
		if p.Type == html.TextNode && strings.TrimSpace(p.Data) == "" {
			continue
		}
		if !nodeHasRenderableContent(p) {
			continue
		}
		return p
	}
	return nil
}

func nodeHasRenderableContent(n *html.Node) bool {
	if n == nil {
		return false
	}
	if n.Type == html.TextNode {
		return strings.TrimSpace(n.Data) != ""
	}
	if n.Type != html.ElementNode {
		return false
	}
	tag := strings.ToLower(n.Data)
	if _, removed := removedElementTags[tag]; removed {
		return false
	}
	if tag == "br" || tag == "hr" {
		return true
	}
	if tag == "img" || tag == "iframe" {
		return strings.TrimSpace(nodeAttr(n, "src")) != ""
	}
	if tag == "a" && linkHasFallbackLabel(n) {
		return true
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if nodeHasRenderableContent(c) {
			return true
		}
	}
	return false
}

func linkHasFallbackLabel(n *html.Node) bool {
	href := strings.TrimSpace(nodeAttr(n, "href"))
	if href == "" || href == "#" {
		return false
	}
	return strings.TrimSpace(nodeAttr(n, "title")) != "" ||
		strings.TrimSpace(nodeAttr(n, "aria-label")) != ""
}

func isUtilsTrimmedElement(n *html.Node) bool {
	if n == nil || n.Type != html.ElementNode {
		return false
	}
	switch strings.ToLower(n.Data) {
	case "a", "strong", "b", "i", "em", "del", "s", "strike", "code":
		return true
	}
	return false
}

func callsAddSpace(n *html.Node) bool {
	if n == nil || n.Type != html.ElementNode {
		return false
	}
	tag := strings.ToLower(n.Data)
	switch tag {
	case "strong", "b":
		return !(isElementTag(n.Parent, "strong") || isElementTag(n.Parent, "b"))
	case "i", "em":
		return !(isElementTag(n.Parent, "i") || isElementTag(n.Parent, "em"))
	case "del", "s", "strike", "kbd", "samp", "tt":
		return true
	case "a":
		href := strings.TrimSpace(nodeAttr(n, "href"))
		return href != "" && href != "#"
	case "h1", "h2", "h3", "h4", "h5", "h6":
		return hasAncestorTag(n, "a")
	}
	return false
}

func immediateNonCommentSibling(node *html.Node, forward bool) *html.Node {
	var cur *html.Node
	if forward {
		cur = node.NextSibling
	} else {
		cur = node.PrevSibling
	}
	for cur != nil {
		if cur.Type == html.CommentNode {
			if forward {
				cur = cur.NextSibling
			} else {
				cur = cur.PrevSibling
			}
			continue
		}
		return cur
	}
	return nil
}

func isIntrawordSiblingLeft(node *html.Node, firstRune rune) bool {
	if !unicode.IsLower(firstRune) {
		return false
	}
	prev := immediateNonCommentSibling(node, false)
	if prev == nil {
		return false
	}
	if prev.Type == html.TextNode {
		last, size := utf8.DecodeLastRuneInString(prev.Data)
		return size > 0 && unicode.IsLower(last)
	}
	if isElementTag(prev, "span") {
		last, ok := lastRuneOfNode(prev)
		return ok && unicode.IsLower(last)
	}
	return false
}

func isIntrawordSiblingRight(node *html.Node, lastRune rune) bool {
	if !unicode.IsLetter(lastRune) {
		return false
	}
	next := immediateNonCommentSibling(node, true)
	if next == nil {
		return false
	}
	if next.Type == html.TextNode {
		first, size := utf8.DecodeRuneInString(next.Data)
		return size > 0 && unicode.IsLower(first)
	}
	if isElementTag(next, "span") {
		first, ok := firstRuneOfNode(next)
		return ok && unicode.IsLower(first)
	}
	return false
}

func needsLeadingSpaceForFormatted(node *html.Node) bool {
	prev := prevMeaningfulSibling(node)
	if prev == nil || isBlockOrBreak(prev) {
		return false
	}
	if isUtilsTrimmedElement(prev) {
		return true
	}
	last, ok := lastRuneOfNode(prev)
	if !ok {
		return true
	}
	return !unicode.IsSpace(last)
}

func needsTrailingSpaceForFormatted(node *html.Node) bool {
	for nx := node.NextSibling; nx != nil; nx = nx.NextSibling {
		if nx.Type == html.CommentNode {
			continue
		}
		if nx.Type == html.TextNode && strings.TrimSpace(nx.Data) == "" {
			continue
		}
		if !nodeHasRenderableContent(nx) {
			continue
		}
		if isBlockOrBreak(nx) || isUtilsTrimmedElement(nx) {
			return false
		}
		first, ok := firstRuneOfNode(nx)
		if !ok {
			return true
		}
		return !unicode.IsSpace(first) && !unicode.IsPunct(first)
	}
	return false
}

func hasAncestorTag(n *html.Node, tag string) bool {
	for p := n.Parent; p != nil; p = p.Parent {
		if isElementTag(p, tag) {
			return true
		}
	}
	return false
}

func hasDescendantTag(n *html.Node, tag string) bool {
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if isElementTag(c, tag) || hasDescendantTag(c, tag) {
			return true
		}
	}
	return false
}

func hasFootnoteAnchorAncestor(sup *html.Node, supDigits string) bool {
	for p := sup.Parent; p != nil; p = p.Parent {
		if isElementTag(p, "a") {
			href := strings.TrimSpace(nodeAttr(p, "href"))
			if strings.HasPrefix(href, "#") || isFootnoteSup(p) {
				return true
			}
			if strings.TrimSpace(collectCollapsedText(p, 16)) == supDigits {
				return true
			}
		}
	}
	return false
}

func isFootnoteSup(n *html.Node) bool {
	if strings.EqualFold(nodeAttr(n, "role"), "doc-noteref") {
		return true
	}
	cls := strings.ToLower(nodeAttr(n, "class"))
	if strings.Contains(cls, "footnote") ||
		strings.Contains(cls, "noteref") ||
		strings.Contains(cls, "reference") ||
		strings.Contains(cls, "citation") {
		return true
	}
	id := strings.ToLower(nodeAttr(n, "id"))
	return strings.Contains(id, "fnref") ||
		strings.Contains(id, "footnote") ||
		strings.Contains(id, "cite_ref") ||
		strings.Contains(id, "noteref")
}

func nodeAttr(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if strings.EqualFold(a.Key, key) {
			return a.Val
		}
	}
	return ""
}

func isASCIIDigit(b byte) bool {
	return b >= '0' && b <= '9'
}
