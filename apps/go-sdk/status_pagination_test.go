package firecrawl

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/firecrawl/firecrawl/apps/go-sdk/option"
)

// pageServer answers each request path with a fixed body, where "{{URL}}"
// stands for the server's own address, and records the requests it gets.
type pageServer struct {
	*httptest.Server
	mu       sync.Mutex
	requests []string
}

func newPageServer(t *testing.T, pages map[string]string) *pageServer {
	t.Helper()
	ps := &pageServer{}
	ps.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ps.mu.Lock()
		ps.requests = append(ps.requests, r.URL.RequestURI())
		ps.mu.Unlock()
		body, ok := pages[r.URL.RequestURI()]
		if !ok {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(strings.ReplaceAll(body, "{{URL}}", ps.URL)))
	}))
	t.Cleanup(ps.Close)
	return ps
}

func (ps *pageServer) client(t *testing.T) *Client {
	t.Helper()
	client, err := NewClient(
		option.WithAPIKey("fc-test"),
		option.WithAPIURL(ps.URL),
		option.WithMaxRetries(0),
	)
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	return client
}

func (ps *pageServer) assertRequests(t *testing.T, want ...string) {
	t.Helper()
	ps.mu.Lock()
	defer ps.mu.Unlock()
	if strings.Join(ps.requests, " ") != strings.Join(want, " ") {
		t.Errorf("requests = %v, want %v", ps.requests, want)
	}
}

func markdowns(docs []Document) string {
	out := make([]string, len(docs))
	for i, d := range docs {
		out[i] = d.Markdown
	}
	return strings.Join(out, ",")
}

func TestGetCrawlStatusCompletedJobReturnsEveryPage(t *testing.T) {
	ps := newPageServer(t, map[string]string{
		"/v2/crawl/abc":        `{"status":"completed","completed":2,"total":2,"next":"{{URL}}/v2/crawl/abc?skip=1","data":[{"markdown":"one"}]}`,
		"/v2/crawl/abc?skip=1": `{"status":"completed","completed":2,"total":2,"data":[{"markdown":"two"}]}`,
	})

	job, err := ps.client(t).GetCrawlStatus(context.Background(), "abc")
	if err != nil {
		t.Fatalf("GetCrawlStatus: %v", err)
	}
	if got := markdowns(job.Data); got != "one,two" {
		t.Errorf("data = %q, want one,two", got)
	}
	if job.Next != "" {
		t.Errorf("next = %q, want empty", job.Next)
	}
	if job.ID != "abc" {
		t.Errorf("id = %q, want abc", job.ID)
	}
	ps.assertRequests(t, "/v2/crawl/abc", "/v2/crawl/abc?skip=1")
}

func TestGetCrawlStatusRunningJobReturnsOnlyTheFirstPage(t *testing.T) {
	ps := newPageServer(t, map[string]string{
		"/v2/crawl/abc": `{"status":"scraping","completed":1,"total":5,"next":"{{URL}}/v2/crawl/abc?skip=1","data":[{"markdown":"one"}]}`,
	})

	job, err := ps.client(t).GetCrawlStatus(context.Background(), "abc")
	if err != nil {
		t.Fatalf("GetCrawlStatus: %v", err)
	}
	if got := markdowns(job.Data); got != "one" {
		t.Errorf("data = %q, want one", got)
	}
	if job.Next != ps.URL+"/v2/crawl/abc?skip=1" {
		t.Errorf("next = %q, want the second page", job.Next)
	}
	ps.assertRequests(t, "/v2/crawl/abc")
}

func TestGetCrawlStatusFailedJobStopsAtTheFirstEmptyPage(t *testing.T) {
	// A failed or cancelled job keeps sending `next` past its last result,
	// so following it alone would never end.
	ps := newPageServer(t, map[string]string{
		"/v2/crawl/abc":        `{"status":"failed","next":"{{URL}}/v2/crawl/abc?skip=1","data":[{"markdown":"one"}]}`,
		"/v2/crawl/abc?skip=1": `{"status":"failed","next":"{{URL}}/v2/crawl/abc?skip=1","data":[]}`,
	})

	job, err := ps.client(t).GetCrawlStatus(context.Background(), "abc")
	if err != nil {
		t.Fatalf("GetCrawlStatus: %v", err)
	}
	if got := markdowns(job.Data); got != "one" {
		t.Errorf("data = %q, want one", got)
	}
	if job.Next != "" {
		t.Errorf("next = %q, want empty", job.Next)
	}
	ps.assertRequests(t, "/v2/crawl/abc", "/v2/crawl/abc?skip=1")
}

func TestGetBatchScrapeStatusCompletedJobReturnsEveryPage(t *testing.T) {
	ps := newPageServer(t, map[string]string{
		"/v2/batch/scrape/abc":        `{"status":"completed","next":"{{URL}}/v2/batch/scrape/abc?skip=1","data":[{"markdown":"one"}]}`,
		"/v2/batch/scrape/abc?skip=1": `{"status":"completed","data":[{"markdown":"two"}]}`,
	})

	job, err := ps.client(t).GetBatchScrapeStatus(context.Background(), "abc")
	if err != nil {
		t.Fatalf("GetBatchScrapeStatus: %v", err)
	}
	if got := markdowns(job.Data); got != "one,two" {
		t.Errorf("data = %q, want one,two", got)
	}
	if job.Next != "" {
		t.Errorf("next = %q, want empty", job.Next)
	}
	ps.assertRequests(t, "/v2/batch/scrape/abc", "/v2/batch/scrape/abc?skip=1")
}

func TestGetBatchScrapeStatusCancelledJobStopsAtTheFirstEmptyPage(t *testing.T) {
	ps := newPageServer(t, map[string]string{
		"/v2/batch/scrape/abc":        `{"status":"cancelled","next":"{{URL}}/v2/batch/scrape/abc?skip=1","data":[{"markdown":"one"}]}`,
		"/v2/batch/scrape/abc?skip=1": `{"status":"cancelled","next":"{{URL}}/v2/batch/scrape/abc?skip=1","data":[]}`,
	})

	job, err := ps.client(t).GetBatchScrapeStatus(context.Background(), "abc")
	if err != nil {
		t.Fatalf("GetBatchScrapeStatus: %v", err)
	}
	if got := markdowns(job.Data); got != "one" {
		t.Errorf("data = %q, want one", got)
	}
	if job.Next != "" {
		t.Errorf("next = %q, want empty", job.Next)
	}
	ps.assertRequests(t, "/v2/batch/scrape/abc", "/v2/batch/scrape/abc?skip=1")
}

func TestCrawlWithPollingFetchesEachPageOnce(t *testing.T) {
	ps := newPageServer(t, map[string]string{
		"/v2/crawl/abc":        `{"status":"completed","next":"{{URL}}/v2/crawl/abc?skip=1","data":[{"markdown":"one"}]}`,
		"/v2/crawl/abc?skip=1": `{"status":"completed","data":[{"markdown":"two"}]}`,
	})

	job, err := ps.client(t).pollCrawl(context.Background(), "abc", 1, 5)
	if err != nil {
		t.Fatalf("pollCrawl: %v", err)
	}
	if got := markdowns(job.Data); got != "one,two" {
		t.Errorf("data = %q, want one,two", got)
	}
	ps.assertRequests(t, "/v2/crawl/abc", "/v2/crawl/abc?skip=1")
}
