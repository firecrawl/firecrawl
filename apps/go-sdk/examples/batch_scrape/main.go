// Batch scrape a short list of URLs and print the results.
//
// Run with:
//
//	go run ./examples/batch_scrape
package main

import (
	"context"
	"fmt"
	"os"
	"time"

	firecrawl "github.com/firecrawl/firecrawl/apps/go-sdk"
)

func main() {
	if os.Getenv("FIRECRAWL_API_KEY") == "" {
		fmt.Fprintln(os.Stderr, "FIRECRAWL_API_KEY is not set; skipping batch scrape example")
		return
	}

	client, err := firecrawl.NewClient()
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	job, err := client.BatchScrape(ctx, []string{
		"https://example.com",
		"https://firecrawl.dev",
		"https://docs.firecrawl.dev",
	}, &firecrawl.BatchScrapeOptions{
		ScrapeOptions: &firecrawl.ScrapeOptions{
			Formats: []string{"markdown"},
		},
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, "batch scrape failed:", err)
		os.Exit(1)
	}

	fmt.Printf("batch %s: status=%s completed=%d/%d\n", job.ID, job.Status, job.Completed, job.Total)
	for _, doc := range job.Data {
		source, _ := doc.Metadata["sourceURL"].(string)
		fmt.Printf("%s (%d bytes of markdown)\n", source, len(doc.Markdown))
	}
	for _, e := range job.Errors {
		fmt.Fprintf(os.Stderr, "failed: %s (%s)\n", e.URL, e.Error)
	}
	for _, u := range job.RobotsBlocked {
		fmt.Fprintf(os.Stderr, "blocked by robots.txt: %s\n", u)
	}
}
