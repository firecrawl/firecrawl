package main

/*
#include <stdlib.h>
*/
import "C"
import (
	"strings"

	"github.com/PuerkitoBio/goquery"
	"unsafe"

	md "github.com/firecrawl/html-to-markdown"
	"github.com/firecrawl/html-to-markdown/plugin"
)

func convertHTMLToMarkdown(html string) (string, error) {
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

	return converter.ConvertString(html)
}

//export ConvertHTMLToMarkdown
func ConvertHTMLToMarkdown(html *C.char) *C.char {
	markdown, err := convertHTMLToMarkdown(C.GoString(html))
	if err != nil {
		// log.Fatal(err)
	}
	return C.CString(markdown)
}

//export FreeCString
func FreeCString(s *C.char) {
	C.free(unsafe.Pointer(s))
}

func main() {
	// This function is required for the main package
}
