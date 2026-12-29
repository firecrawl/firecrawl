// Start a crawl, poll its status, and print the results.
//
// Run with:
//
//	go run ./examples/crawl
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
		fmt.Fprintln(os.Stderr, "FIRECRAWL_API_KEY is not set; skipping crawl example")
		return
	}

	client, err := firecrawl.NewClient()
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	start, err := client.StartCrawl(ctx, "https://docs.firecrawl.dev", &firecrawl.CrawlOptions{
		Limit: firecrawl.Int(5),
		ScrapeOptions: &firecrawl.ScrapeOptions{
			Formats: []string{"markdown"},
		},
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, "start crawl failed:", err)
		os.Exit(1)
	}
	fmt.Printf("started crawl %s\n", start.ID)

	for {
		job, err := client.GetCrawlStatus(ctx, start.ID)
		if err != nil {
			fmt.Fprintln(os.Stderr, "crawl status failed:", err)
			os.Exit(1)
		}
		fmt.Printf("status=%s completed=%d/%d\n", job.Status, job.Completed, job.Total)
		if job.IsDone() {
			if job.Status != "completed" {
				fmt.Fprintf(os.Stderr, "crawl ended with status %s\n", job.Status)
				os.Exit(1)
			}
			for _, doc := range job.Data {
				source, _ := doc.Metadata["sourceURL"].(string)
				fmt.Printf("%s (%d bytes of markdown)\n", source, len(doc.Markdown))
			}
			return
		}

		select {
		case <-ctx.Done():
			fmt.Fprintln(os.Stderr, "crawl timed out:", ctx.Err())
			os.Exit(1)
		case <-time.After(2 * time.Second):
		}
	}
}
