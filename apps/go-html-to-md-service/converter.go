package main

import (
	"regexp"
	"strings"

	"github.com/PuerkitoBio/goquery"
	md "github.com/firecrawl/html-to-markdown"
	"github.com/firecrawl/html-to-markdown/plugin"
)

var numericSupPattern = regexp.MustCompile(`^[+-]?\d+(?:[,\s-]+\d+)*$`)

func supRule() md.Rule {
	return md.Rule{
		Filter: []string{"sup"},
		Replacement: func(content string, selec *goquery.Selection, opt *md.Options) *string {
			trimmed := strings.TrimSpace(content)
			if trimmed == "" {
				return nil
			}
			if numericSupPattern.MatchString(trimmed) {
				out := "^" + trimmed
				return &out
			}
			return &content
		},
	}
}

// Converter handles HTML to Markdown conversion
type Converter struct {
	converter *md.Converter
}

// NewConverter creates a new Converter instance with pre-configured rules
func NewConverter() *Converter {
	converter := md.NewConverter("", true, nil)
	converter.Use(plugin.GitHubFlavored())
	converter.Use(plugin.RobustCodeBlock())
	converter.AddRules(supRule())

	return &Converter{
		converter: converter,
	}
}

// ConvertHTMLToMarkdown converts HTML string to Markdown
func (c *Converter) ConvertHTMLToMarkdown(html string) (string, error) {
	return c.converter.ConvertString(html)
}
