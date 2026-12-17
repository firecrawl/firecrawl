package firecrawl

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/firecrawl/firecrawl/apps/go-sdk/option"
)

type paginationJob struct {
	statusPath string
	startPath  string
}

type paginationOutcome struct {
	next string
	docs []string
	// again re-runs aggregation on the returned job, as a caller reusing it would.
	again func(context.Context) (next string, docs []string, err error)
}

func docMarks(data []Document) []string {
	marks := make([]string, 0, len(data))
	for _, d := range data {
		marks = append(marks, d.Markdown)
	}
	return marks
}

func TestPaginationClearsNextCursor(t *testing.T) {
	cases := []struct {
		name string
		job  paginationJob
		run  func(context.Context, *Client) (paginationOutcome, error)
	}{
		{
			name: "crawl",
			job:  paginationJob{startPath: "/v2/crawl", statusPath: "/v2/crawl/abc"},
			run: func(ctx context.Context, c *Client) (paginationOutcome, error) {
				job, err := c.CrawlWithPolling(ctx, "https://example.com", nil, 1, 30)
				if err != nil {
					return paginationOutcome{}, err
				}
				return paginationOutcome{
					next: job.Next,
					docs: docMarks(job.Data),
					again: func(ctx context.Context) (string, []string, error) {
						j, err := c.paginateCrawl(ctx, job)
						if err != nil {
							return "", nil, err
						}
						return j.Next, docMarks(j.Data), nil
					},
				}, nil
			},
		},
		{
			name: "batch scrape",
			job:  paginationJob{startPath: "/v2/batch/scrape", statusPath: "/v2/batch/scrape/abc"},
			run: func(ctx context.Context, c *Client) (paginationOutcome, error) {
				job, err := c.BatchScrapeWithPolling(ctx, []string{"https://example.com"}, nil, 1, 30)
				if err != nil {
					return paginationOutcome{}, err
				}
				return paginationOutcome{
					next: job.Next,
					docs: docMarks(job.Data),
					again: func(ctx context.Context) (string, []string, error) {
						j, err := c.paginateBatchScrape(ctx, job)
						if err != nil {
							return "", nil, err
						}
						return j.Next, docMarks(j.Data), nil
					},
				}, nil
			},
		},
	}

	for _, tc := range cases {
		for _, pages := range []int{3, 1, 0} {
			name := tc.name + "/" + map[int]string{3: "multi page", 1: "single page", 0: "no pages"}[pages]
			t.Run(name, func(t *testing.T) {
				job := tc.job

				var mu sync.Mutex
				requests := map[string]int{}
				var pageBase string
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					w.Header().Set("Content-Type", "application/json")
					switch {
					case r.Method == http.MethodPost && r.URL.Path == job.startPath:
						_, _ = w.Write([]byte(`{"success":true,"id":"abc"}`))
					case r.URL.Path == job.statusPath+"/errors":
						_, _ = w.Write([]byte(`{"errors":[],"robotsBlocked":[]}`))
					case r.URL.Path == job.statusPath:
						key := r.URL.Path + "?" + r.URL.RawQuery
						mu.Lock()
						requests[key]++
						mu.Unlock()

						skip := r.URL.Query().Get("skip")
						idx := 0
						if skip != "" {
							_, _ = fmt.Sscanf(skip, "%d", &idx)
						}
						if skip != "" && idx >= pages {
							w.WriteHeader(http.StatusNotFound)
							_, _ = w.Write([]byte(`{"error":"unexpected page"}`))
							return
						}
						body := map[string]interface{}{"status": "completed"}
						if pages > 0 {
							body["data"] = []map[string]string{{"markdown": fmt.Sprintf("page-%d", idx+1)}}
						}
						if idx+1 < pages {
							body["next"] = fmt.Sprintf("%s%s?skip=%d", pageBase, job.statusPath, idx+1)
						}
						_ = json.NewEncoder(w).Encode(body)
					default:
						w.WriteHeader(http.StatusNotFound)
						_, _ = w.Write([]byte(`{"error":"unexpected request"}`))
					}
				}))
				defer server.Close()
				pageBase = server.URL

				client, err := NewClient(
					option.WithAPIKey("fc-test"),
					option.WithAPIURL(server.URL),
					option.WithMaxRetries(0),
				)
				if err != nil {
					t.Fatalf("NewClient: %v", err)
				}

				outcome, err := tc.run(context.Background(), client)
				if err != nil {
					t.Fatalf("%s: %v", tc.name, err)
				}
				wantDocs := make([]string, 0, pages)
				for i := 1; i <= pages; i++ {
					wantDocs = append(wantDocs, fmt.Sprintf("page-%d", i))
				}
				if got := fmt.Sprint(outcome.docs); got != fmt.Sprint(wantDocs) {
					t.Errorf("docs = %v, want %v", outcome.docs, wantDocs)
				}
				if outcome.next != "" {
					t.Errorf("Next = %q after aggregating all pages, want empty", outcome.next)
				}

				mu.Lock()
				beforeTotal := 0
				for _, n := range requests {
					beforeTotal += n
				}
				mu.Unlock()

				next, docs, err := outcome.again(context.Background())
				if err != nil {
					t.Fatalf("reuse returned error: %v", err)
				}
				if next != "" {
					t.Errorf("Next = %q after reuse, want empty", next)
				}
				if got := fmt.Sprint(docs); got != fmt.Sprint(wantDocs) {
					t.Errorf("docs after reuse = %v, want %v (no duplicates)", docs, wantDocs)
				}

				mu.Lock()
				defer mu.Unlock()
				afterTotal := 0
				for _, n := range requests {
					afterTotal += n
				}
				if afterTotal != beforeTotal {
					t.Errorf("reuse made %d extra requests, want 0", afterTotal-beforeTotal)
				}
				for key, n := range requests {
					if n != 1 {
						t.Errorf("request %s was made %d times, want 1", key, n)
					}
				}
			})
		}
	}
}
