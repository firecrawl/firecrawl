package markdown

import (
	md "github.com/firecrawl/html-to-markdown"
	"github.com/firecrawl/html-to-markdown/plugin"
)

func NewConverter() *md.Converter {
	converter := md.NewConverter("", true, nil)
	converter.Use(plugin.GitHubFlavored(), plugin.RobustCodeBlock())
	converter.Before(expandTableSpans)
	return converter
}
