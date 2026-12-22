package main

import (
	"github.com/firecrawl/firecrawl/apps/api/sharedLibs/go-html-to-md/markdown"
	md "github.com/firecrawl/html-to-markdown"
)

// Converter handles HTML to Markdown conversion
type Converter struct {
	converter *md.Converter
}

// NewConverter creates a new Converter instance with pre-configured rules
func NewConverter() *Converter {
	return &Converter{converter: markdown.NewConverter()}
}

// ConvertHTMLToMarkdown converts HTML string to Markdown
func (c *Converter) ConvertHTMLToMarkdown(html string) (string, error) {
	return c.converter.ConvertString(html)
}
