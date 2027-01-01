package firecrawl

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/firecrawl/firecrawl/apps/go-sdk/option"
)

// pageServer answers /v2/crawl/<id> with a crawl status whose next cursor is
// whatever nextFor(step) returns, and answers those cursors with one document
// each. step counts the crawl requests, so a test can build a finite chain, a
// repeated cursor, or a cycle.
func pageServer(t *testing.T, nextFor func(step int, srvURL string) string) (*httptest.Server, *int32) {
	t.Helper()
	var hits int32
	mux := http.NewServeMux()
	var srv *httptest.Server

	page := func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		step := int(atomic.LoadInt32(&hits))
		next := nextFor(step, srv.URL)
		fmt.Fprintf(w, `{"success":true,"status":"completed","total":99,"completed":99,"next":%q,"data":[{"markdown":"page %d"}]}`, next, step)
	}

	srv = httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	mux.HandleFunc("/v2/crawl", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"success":true,"id":"job-1","url":%q}`, srv.URL+"/v2/crawl/job-1")
	})
	mux.HandleFunc("/v2/crawl/job-1", page)
	mux.HandleFunc("/page/", page)
	return srv, &hits
}

func newTestClient(t *testing.T, apiURL string) *Client {
	t.Helper()
	c, err := NewClient(option.WithAPIKey("fc-test"), option.WithAPIURL(apiURL))
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	return c
}

func TestPaginationRepeatedCursorErrors(t *testing.T) {
	// Every page points at itself: the pre-fix code looped forever here.
	srv, hits := pageServer(t, func(step int, srvURL string) string { return srvURL + "/page/same" })
	c := newTestClient(t, srv.URL)

	job, err := c.Crawl(context.Background(), "https://example.com", nil)
	if err == nil {
		t.Fatalf("expected an error, got job with %d documents", len(job.Data))
	}
	if !errors.Is(err, ErrPaginationRepeatedCursor) {
		t.Fatalf("error = %v, want ErrPaginationRepeatedCursor", err)
	}
	var repeated *PaginationRepeatedCursorError
	if !errors.As(err, &repeated) || !strings.HasSuffix(repeated.Cursor, "/page/same") {
		t.Fatalf("error should carry the offending cursor, got %#v", repeated)
	}
	if got := atomic.LoadInt32(hits); got > 3 {
		t.Fatalf("server hit %d times, pagination should stop at the first repeat", got)
	}
}

func TestPaginationCycleErrors(t *testing.T) {
	// A -> B -> A -> ... : a cycle, not a self-repeat.
	srv, _ := pageServer(t, func(step int, srvURL string) string {
		if step%2 == 1 {
			return srvURL + "/page/b"
		}
		return srvURL + "/page/a"
	})
	c := newTestClient(t, srv.URL)

	_, err := c.Crawl(context.Background(), "https://example.com", nil)
	if !errors.Is(err, ErrPaginationRepeatedCursor) {
		t.Fatalf("cycle should be reported as a repeated cursor, got %v", err)
	}
}

func TestPaginationMaxPagesStopsAndKeepsCursor(t *testing.T) {
	srv, hits := pageServer(t, func(step int, srvURL string) string {
		return fmt.Sprintf("%s/page/%d", srvURL, step+1)
	})
	c := newTestClient(t, srv.URL)

	job, err := c.Crawl(context.Background(), "https://example.com",
		&CrawlOptions{Pagination: &PaginationConfig{MaxPages: 2}})
	if err != nil {
		t.Fatalf("Crawl: %v", err)
	}
	// One status request plus MaxPages page requests.
	if got := atomic.LoadInt32(hits); got != 3 {
		t.Fatalf("requests = %d, want 3 (status + 2 pages)", got)
	}
	if len(job.Data) != 3 {
		t.Fatalf("documents = %d, want 3 (first page + 2)", len(job.Data))
	}
	if job.Next == "" {
		t.Fatal("Next should keep the cursor where pagination stopped so a caller can resume")
	}
}

func TestPaginationMaxResultsStops(t *testing.T) {
	srv, hits := pageServer(t, func(step int, srvURL string) string {
		return fmt.Sprintf("%s/page/%d", srvURL, step+1)
	})
	c := newTestClient(t, srv.URL)

	job, err := c.Crawl(context.Background(), "https://example.com",
		&CrawlOptions{Pagination: &PaginationConfig{MaxResults: 2}})
	if err != nil {
		t.Fatalf("Crawl: %v", err)
	}
	if len(job.Data) != 2 {
		t.Fatalf("documents = %d, want 2", len(job.Data))
	}
	if got := atomic.LoadInt32(hits); got > 3 {
		t.Fatalf("requests = %d, pagination should stop once the result budget is spent", got)
	}
}

func TestPaginationMaxWaitTimeStops(t *testing.T) {
	srv, _ := pageServer(t, func(step int, srvURL string) string {
		return fmt.Sprintf("%s/page/%d", srvURL, step+1)
	})
	c := newTestClient(t, srv.URL)

	start := time.Now()
	job, err := c.Crawl(context.Background(), "https://example.com",
		&CrawlOptions{Pagination: &PaginationConfig{MaxWaitTime: time.Nanosecond}})
	if err != nil {
		t.Fatalf("Crawl: %v", err)
	}
	if time.Since(start) > 5*time.Second {
		t.Fatal("MaxWaitTime did not stop pagination promptly")
	}
	if len(job.Data) == 0 {
		t.Fatal("the first page should still be returned")
	}
}

func TestPaginationUnboundedMultiPageUnchanged(t *testing.T) {
	// Three pages then no cursor: behaviour must match the pre-change SDK.
	srv, _ := pageServer(t, func(step int, srvURL string) string {
		if step >= 3 {
			return ""
		}
		return fmt.Sprintf("%s/page/%d", srvURL, step+1)
	})
	c := newTestClient(t, srv.URL)

	job, err := c.Crawl(context.Background(), "https://example.com", nil)
	if err != nil {
		t.Fatalf("Crawl: %v", err)
	}
	if len(job.Data) != 3 {
		t.Fatalf("documents = %d, want 3", len(job.Data))
	}
	if job.Next != "" {
		t.Fatalf("Next = %q, want empty for a complete result", job.Next)
	}
}

func TestBatchScrapePaginationRepeatedCursorErrors(t *testing.T) {
	var hits int32
	mux := http.NewServeMux()
	var srv *httptest.Server
	mux.HandleFunc("/v2/batch/scrape", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"success":true,"id":"job-1","url":%q}`, srv.URL+"/v2/batch/scrape/job-1")
	})
	mux.HandleFunc("/v2/batch/scrape/job-1/errors", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"errors":[],"robotsBlocked":[]}`)
	})
	mux.HandleFunc("/v2/batch/scrape/job-1", func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		fmt.Fprintf(w, `{"success":true,"status":"completed","total":2,"completed":2,"next":%q,"data":[{"markdown":"a"}]}`, srv.URL+"/page/same")
	})
	mux.HandleFunc("/page/same", func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		fmt.Fprintf(w, `{"success":true,"status":"completed","next":%q,"data":[{"markdown":"b"}]}`, srv.URL+"/page/same")
	})
	srv = httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	c := newTestClient(t, srv.URL)
	_, err := c.BatchScrape(context.Background(), []string{"https://example.com"}, nil)
	if !errors.Is(err, ErrPaginationRepeatedCursor) {
		t.Fatalf("batch scrape loop guard: got %v", err)
	}
}

func TestMonitorCheckPaginationRepeatedCursorErrors(t *testing.T) {
	var hits int32
	mux := http.NewServeMux()
	var srv *httptest.Server
	mux.HandleFunc("/v2/monitor/mon-1/checks/chk-1", func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		fmt.Fprintf(w, `{"success":true,"next":%q,"data":{"pages":[{"url":"https://example.com"}]}}`, srv.URL+"/page/same")
	})
	mux.HandleFunc("/page/same", func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		fmt.Fprintf(w, `{"success":true,"next":%q,"data":{"pages":[{"url":"https://example.com/2"}]}}`, srv.URL+"/page/same")
	})
	srv = httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	c := newTestClient(t, srv.URL)
	_, err := c.GetMonitorCheck(context.Background(), "mon-1", "chk-1", nil)
	if !errors.Is(err, ErrPaginationRepeatedCursor) {
		t.Fatalf("monitor check loop guard: got %v", err)
	}
}

func TestMonitorCheckPaginationMaxPagesStops(t *testing.T) {
	var hits int32
	mux := http.NewServeMux()
	var srv *httptest.Server
	page := func(w http.ResponseWriter, r *http.Request) {
		step := atomic.AddInt32(&hits, 1)
		fmt.Fprintf(w, `{"success":true,"next":%q,"data":{"pages":[{"url":"https://example.com/%d"}]}}`,
			fmt.Sprintf("%s/page/%d", srv.URL, step+1), step)
	}
	mux.HandleFunc("/v2/monitor/mon-1/checks/chk-1", page)
	mux.HandleFunc("/page/", page)
	srv = httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	c := newTestClient(t, srv.URL)
	detail, err := c.GetMonitorCheck(context.Background(), "mon-1", "chk-1",
		&GetMonitorCheckOptions{Pagination: &PaginationConfig{MaxPages: 1}})
	if err != nil {
		t.Fatalf("GetMonitorCheck: %v", err)
	}
	if len(detail.Pages) != 2 {
		t.Fatalf("pages = %d, want 2 (first page + 1)", len(detail.Pages))
	}
	if detail.Next == "" {
		t.Fatal("Next should keep the cursor where pagination stopped")
	}
}

func TestPaginationNegativeBoundsAreUnbounded(t *testing.T) {
	srv, _ := pageServer(t, func(step int, srvURL string) string {
		if step >= 3 {
			return ""
		}
		return fmt.Sprintf("%s/page/%d", srvURL, step+1)
	})
	c := newTestClient(t, srv.URL)

	job, err := c.Crawl(context.Background(), "https://example.com",
		&CrawlOptions{Pagination: &PaginationConfig{MaxPages: -1, MaxResults: -1, MaxWaitTime: -time.Second}})
	if err != nil {
		t.Fatalf("Crawl: %v", err)
	}
	// A malformed negative bound must not truncate: three pages, complete result.
	if len(job.Data) != 3 || job.Next != "" {
		t.Fatalf("docs=%d next=%q, want 3 documents and a complete result", len(job.Data), job.Next)
	}
}

func TestMonitorCheckInitialBudgetSpentStopsImmediately(t *testing.T) {
	var hits int32
	mux := http.NewServeMux()
	var srv *httptest.Server
	mux.HandleFunc("/v2/monitor/mon-1/checks/chk-1", func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		fmt.Fprintf(w, `{"success":true,"next":%q,"data":{"pages":[{"url":"https://a"},{"url":"https://b"}]}}`,
			srv.URL+"/page/2")
	})
	mux.HandleFunc("/page/", func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		fmt.Fprint(w, `{"success":true,"data":{"pages":[{"url":"https://c"}]}}`)
	})
	srv = httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	c := newTestClient(t, srv.URL)
	detail, err := c.GetMonitorCheck(context.Background(), "mon-1", "chk-1",
		&GetMonitorCheckOptions{Pagination: &PaginationConfig{MaxResults: 2}})
	if err != nil {
		t.Fatalf("GetMonitorCheck: %v", err)
	}
	if got := atomic.LoadInt32(&hits); got != 1 {
		t.Fatalf("requests = %d, want 1: the first response already met MaxResults", got)
	}
	if len(detail.Pages) != 2 {
		t.Fatalf("pages = %d, want 2", len(detail.Pages))
	}
}
