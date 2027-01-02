// Scrape a single URL to Markdown.
//
// Run with:
//
//	go run ./examples/scrape
package main

import (
	"context"
	"fmt"
	"os"

	firecrawl "github.com/firecrawl/firecrawl/apps/go-sdk"
)

func main() {
	if os.Getenv("FIRECRAWL_API_KEY") == "" {
		fmt.Fprintln(os.Stderr, "FIRECRAWL_API_KEY is not set; skipping scrape example")
		return
	}

	client, err := firecrawl.NewClient()
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}

	doc, err := client.Scrape(context.Background(), "https://example.com", &firecrawl.ScrapeOptions{
		Formats: []string{"markdown"},
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, "scrape failed:", err)
		os.Exit(1)
	}

	fmt.Println(doc.Markdown)
}
