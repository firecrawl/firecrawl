// Run a search query and print the web results.
//
// Run with:
//
//	go run ./examples/search
package main

import (
	"context"
	"fmt"
	"os"

	firecrawl "github.com/firecrawl/firecrawl/apps/go-sdk"
)

func main() {
	if os.Getenv("FIRECRAWL_API_KEY") == "" {
		fmt.Fprintln(os.Stderr, "FIRECRAWL_API_KEY is not set; skipping search example")
		return
	}

	client, err := firecrawl.NewClient()
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}

	results, err := client.Search(context.Background(), "firecrawl web scraping", &firecrawl.SearchOptions{
		Limit: firecrawl.Int(5),
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, "search failed:", err)
		os.Exit(1)
	}

	for _, item := range results.Web {
		url, _ := item["url"].(string)
		title, _ := item["title"].(string)
		fmt.Printf("%s\n%s\n", title, url)
	}
}
