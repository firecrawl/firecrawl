package main

import (
	"strings"

	"github.com/PuerkitoBio/goquery"
	md "github.com/firecrawl/html-to-markdown"
	"github.com/firecrawl/html-to-markdown/plugin"
)

// Converter handles HTML to Markdown conversion
type Converter struct {
	converter *md.Converter
}

// NewConverter creates a new Converter instance with pre-configured rules
func NewConverter() *Converter {
	converter := md.NewConverter("", true, nil)
	converter.Use(plugin.GitHubFlavored())
	converter.Use(plugin.RobustCodeBlock())
	// Preserve <sup> tags but drop all of their attributes, so untrusted
	// attributes such as event handlers never reach the Markdown output.
	converter.AddRules(md.Rule{
		Filter: []string{"sup"},
		Replacement: func(content string, selec *goquery.Selection, options *md.Options) *string {
			if strings.TrimSpace(content) == "" {
				return md.String("")
			}
			return md.String("<sup>" + content + "</sup>")
		},
	})

	return &Converter{
		converter: converter,
	}
}

// ConvertHTMLToMarkdown converts HTML string to Markdown
func (c *Converter) ConvertHTMLToMarkdown(html string) (string, error) {
	return c.converter.ConvertString(html)
}

