package firecrawl

import (
	"context"
	"errors"
	"fmt"
	"time"
)

// PaginationConfig bounds auto-pagination for crawl, batch scrape and monitor
// check results. It mirrors PaginationConfig in the JS SDK (maxPages,
// maxResults, maxWaitTime).
//
// The zero value keeps the historical behaviour: follow every next cursor
// until the API stops returning one. Negative bounds are normalised to zero
// (unbounded) rather than silently switching a safeguard off by accident. A repeated or cyclic cursor always stops
// pagination with PaginationRepeatedCursorError, even when no bound is set,
// so a misbehaving cursor can never spin forever.
type PaginationConfig struct {
	// MaxPages caps how many *additional* page requests are made after the
	// first page (0 = unlimited). The returned job keeps the cursor where it
	// stopped.
	MaxPages int
	// MaxResults caps how many documents are collected (0 = unlimited):
	// pagination stops after a page brings the total to at least MaxResults,
	// and the page that crosses the line is still appended in full. A result
	// set that starts out larger than MaxResults is returned unchanged.
	MaxResults int
	// MaxWaitTime caps the wall-clock time spent paginating (0 = unlimited).
	// Each next-page request inherits the remaining budget as a context
	// deadline, so a slow cursor cannot outlive the configured limit.
	MaxWaitTime time.Duration
}

// isZero reports whether no bound is configured.
func (c *PaginationConfig) isZero() bool {
	return c == nil || (c.MaxPages <= 0 && c.MaxResults <= 0 && c.MaxWaitTime <= 0)
}

// ErrPaginationRepeatedCursor is returned (wrapped) when the API hands back a
// next cursor that was already visited. Without this guard the crawler loops
// forever and grows Data on every pass.
var ErrPaginationRepeatedCursor = errors.New(
	"firecrawl: pagination stopped: the API returned a next cursor that was already visited")

// PaginationRepeatedCursorError reports the cursor that repeated.
type PaginationRepeatedCursorError struct {
	// Cursor is the repeated next-page URL.
	Cursor string
}

func (e *PaginationRepeatedCursorError) Error() string {
	return fmt.Sprintf("%s: %s", ErrPaginationRepeatedCursor.Error(), e.Cursor)
}

// Unwrap lets callers use errors.Is(err, ErrPaginationRepeatedCursor).
func (e *PaginationRepeatedCursorError) Unwrap() error {
	return ErrPaginationRepeatedCursor
}

// paginationTracker holds the per-call pagination state: the bounds, the set of
// visited cursors, and the counters the bounds are checked against.
type paginationTracker struct {
	cfg      PaginationConfig
	visited  map[string]struct{}
	pages    int
	results  int
	deadline time.Time
}

func newPaginationTracker(cfg *PaginationConfig) *paginationTracker {
	t := &paginationTracker{visited: make(map[string]struct{})}
	if cfg != nil {
		t.cfg = *cfg
	}
	// Normalise: a malformed negative limit means "no bound", never a bound
	// that quietly never triggers.
	if t.cfg.MaxPages < 0 {
		t.cfg.MaxPages = 0
	}
	if t.cfg.MaxResults < 0 {
		t.cfg.MaxResults = 0
	}
	if t.cfg.MaxWaitTime < 0 {
		t.cfg.MaxWaitTime = 0
	}
	if t.cfg.MaxWaitTime > 0 {
		t.deadline = time.Now().Add(t.cfg.MaxWaitTime)
	}
	return t
}

// begin decides whether the page behind cursor should be fetched. It returns
// false - with no error - when a bound is reached, which means "stop and report
// what we have". A cursor seen before is an error, not a stop: it means the API
// is looping and the result would otherwise be silently truncated.
func (t *paginationTracker) begin(cursor string) (bool, error) {
	if cursor == "" {
		return false, nil
	}
	if _, seen := t.visited[cursor]; seen {
		return false, &PaginationRepeatedCursorError{Cursor: cursor}
	}
	if !t.deadline.IsZero() && time.Now().After(t.deadline) {
		return false, nil
	}
	if t.cfg.MaxPages > 0 && t.pages >= t.cfg.MaxPages {
		return false, nil
	}
	t.visited[cursor] = struct{}{}
	t.pages++
	return true, nil
}

// withDeadline derives a context that expires when the pagination budget does,
// so an in-flight page request is bounded too - not just the decision to start
// one. The cancel func is always non-nil.
func (t *paginationTracker) withDeadline(ctx context.Context) (context.Context, context.CancelFunc) {
	if t.deadline.IsZero() {
		return context.WithCancel(ctx)
	}
	return context.WithDeadline(ctx, t.deadline)
}

// addDocuments records a page's document count and reports whether the result
// budget is spent.
func (t *paginationTracker) addDocuments(n int) bool {
	t.results += n
	return t.cfg.MaxResults > 0 && t.results >= t.cfg.MaxResults
}

// crawlPagination pulls the pagination bounds out of the crawl options.
func crawlPagination(opts *CrawlOptions) *PaginationConfig {
	if opts == nil {
		return nil
	}
	return opts.Pagination
}

// batchScrapePagination pulls the pagination bounds out of the batch options.
func batchScrapePagination(opts *BatchScrapeOptions) *PaginationConfig {
	if opts == nil {
		return nil
	}
	return opts.Pagination
}
