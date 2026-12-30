package main

import (
	"os"
	"strings"

	md "github.com/firecrawl/html-to-markdown"
	"github.com/firecrawl/html-to-markdown/plugin"
)

// Converter handles HTML to Markdown conversion
type Converter struct {
	base                 *md.Converter
	withSpacing          *md.Converter
	defaultLayoutSpacing bool
}

func newBaseConverter() *md.Converter {
	converter := md.NewConverter("", true, nil)
	converter.Use(plugin.GitHubFlavored())
	converter.Use(plugin.RobustCodeBlock())
	return converter
}

func defaultLayoutSpacingEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("HTML_TO_MARKDOWN_LAYOUT_SPACING"))) {
	case "true", "1", "yes", "y", "on", "enabled":
		return true
	}
	return false
}

// NewConverter creates a new Converter instance with pre-configured rules.
// Layout spacing stays off by default unless HTML_TO_MARKDOWN_LAYOUT_SPACING is enabled.
func NewConverter() *Converter {
	withSpacing := newBaseConverter()
	withSpacing.Use(layoutSpacingPlugin())

	return &Converter{
		base:                 newBaseConverter(),
		withSpacing:          withSpacing,
		defaultLayoutSpacing: defaultLayoutSpacingEnabled(),
	}
}

// ConvertHTMLToMarkdown converts HTML string to Markdown using the default toggle state.
func (c *Converter) ConvertHTMLToMarkdown(html string) (string, error) {
	return c.ConvertHTMLToMarkdownWithOptions(html, c.defaultLayoutSpacing)
}

// ConvertHTMLToMarkdownWithOptions converts HTML string to Markdown with explicit layout spacing toggle.
func (c *Converter) ConvertHTMLToMarkdownWithOptions(html string, layoutSpacing bool) (string, error) {
	if layoutSpacing {
		return c.withSpacing.ConvertString(html)
	}
	return c.base.ConvertString(html)
}
