package main

/*
#include <stdlib.h>
*/
import "C"
import (
	"regexp"
	"strings"
	"unsafe"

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

//export ConvertHTMLToMarkdown
func ConvertHTMLToMarkdown(html *C.char) *C.char {
	converter := md.NewConverter("", true, nil)
	converter.Use(plugin.GitHubFlavored())
	converter.Use(plugin.RobustCodeBlock())
	converter.AddRules(supRule())

	markdown, err := converter.ConvertString(C.GoString(html))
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
