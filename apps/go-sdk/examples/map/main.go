// Map a site and print the discovered URLs.
//
// Run with:
//
//	go run ./examples/map
package main

import (
	"context"
	"fmt"
	"os"

	firecrawl "github.com/firecrawl/firecrawl/apps/go-sdk"
)

func main() {
	if os.Getenv("FIRECRAWL_API_KEY") == "" {
		fmt.Fprintln(os.Stderr, "FIRECRAWL_API_KEY is not set; skipping map example")
		return
	}

	client, err := firecrawl.NewClient()
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}

	data, err := client.Map(context.Background(), "https://firecrawl.dev", &firecrawl.MapOptions{
		Limit: firecrawl.Int(20),
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, "map failed:", err)
		os.Exit(1)
	}

	fmt.Printf("discovered %d URLs\n", len(data.Links))
	for _, link := range data.Links {
		fmt.Println(link.URL)
	}
}
