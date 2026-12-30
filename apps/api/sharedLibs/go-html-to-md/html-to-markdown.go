package main

/*
#include <stdlib.h>
*/
import "C"
import (
	"unsafe"

	"github.com/firecrawl/firecrawl/apps/api/sharedLibs/go-html-to-md/markdown"
)

//export ConvertHTMLToMarkdown
func ConvertHTMLToMarkdown(html *C.char) *C.char {
	result, _ := markdown.NewConverter().ConvertString(C.GoString(html))
	return C.CString(result)
}

//export FreeCString
func FreeCString(s *C.char) {
	C.free(unsafe.Pointer(s))
}

func main() {
	// This function is required for the main package
}
