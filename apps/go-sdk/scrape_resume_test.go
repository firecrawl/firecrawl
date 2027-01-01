package firecrawl

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/firecrawl/firecrawl/apps/go-sdk/option"
)

const processingBody = `{"success":false,"error":"Scrape timed out while the document keeps processing.","code":"SCRAPE_TIMEOUT","details":{"state":"processing_continues","retryAfterSeconds":30}}`

// captureResumeSleep replaces the sleep so tests see the delays without waiting.
func captureResumeSleep(t *testing.T) *[]time.Duration {
	t.Helper()
	delays := &[]time.Duration{}
	orig := resumeSleep
	t.Cleanup(func() { resumeSleep = orig })
	resumeSleep = func(ctx context.Context, d time.Duration) error {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}
		*delays = append(*delays, d)
		return nil
	}
	return delays
}

func newResumeTestClient(t *testing.T, server *httptest.Server, extra ...option.RequestOption) *Client {
	t.Helper()
	opts := []option.RequestOption{
		option.WithAPIKey("fc-test"),
		option.WithAPIURL(server.URL),
		option.WithMaxRetries(0),
		option.WithBackoffFactor(0.001),
	}
	opts = append(opts, extra...)
	client, err := NewClient(opts...)
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	return client
}

func TestScrapeAutoResumesProcessingContinuesToSuccess(t *testing.T) {
	var calls atomic.Int32
	bodiesCh := make(chan map[string]interface{}, 4)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]interface{}
		_ = json.NewDecoder(r.Body).Decode(&body)
		bodiesCh <- body
		w.Header().Set("Content-Type", "application/json")
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusRequestTimeout)
			_, _ = w.Write([]byte(processingBody))
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"success":true,"data":{"markdown":"# Big PDF"}}`))
	}))
	defer server.Close()

	delays := captureResumeSleep(t)
	client := newResumeTestClient(t, server)

	doc, err := client.Scrape(context.Background(), "https://example.com/big.pdf", &ScrapeOptions{AutoResume: boolPtr(true)})
	if err != nil {
		t.Fatalf("Scrape: %v", err)
	}
	if doc.Markdown != "# Big PDF" {
		t.Errorf("Markdown = %q, want # Big PDF", doc.Markdown)
	}
	if got := calls.Load(); got != 2 {
		t.Errorf("requests = %d, want 2 (one 408, one resume)", got)
	}
	if len(*delays) != 1 || (*delays)[0] != 30*time.Second {
		t.Errorf("sleeps = %v, want [30s]", *delays)
	}
	bodies := make([]map[string]interface{}, 0, 2)
	for len(bodies) < 2 {
		select {
		case b := <-bodiesCh:
			bodies = append(bodies, b)
		case <-time.After(time.Second):
			t.Fatalf("recorded %d bodies, want 2", len(bodies))
		}
	}
	if bodies[0]["url"] != bodies[1]["url"] {
		t.Errorf("resume changed the url: %v vs %v", bodies[0]["url"], bodies[1]["url"])
	}
	if _, leaked := bodies[1]["autoResume"]; leaked {
		t.Errorf("autoResume leaked onto the wire payload: %v", bodies[1])
	}
}

func TestScrapeAutoResumeOptOutSurfacesErrorWithDetails(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusRequestTimeout)
		_, _ = w.Write([]byte(processingBody))
	}))
	defer server.Close()

	delays := captureResumeSleep(t)
	client := newResumeTestClient(t, server)

	doc, err := client.Scrape(context.Background(), "https://example.com/big.pdf", &ScrapeOptions{AutoResume: boolPtr(false)})
	if doc != nil {
		t.Fatalf("expected nil document, got %+v", doc)
	}
	if len(*delays) != 0 {
		t.Errorf("opt-out must not sleep, got %v", *delays)
	}
	if got := calls.Load(); got != 1 {
		t.Errorf("requests = %d, want 1 (no retry on opt-out)", got)
	}
	var fe *FirecrawlError
	if !errors.As(err, &fe) {
		t.Fatalf("expected *FirecrawlError, got %T: %v", err, err)
	}
	if fe.StatusCode != http.StatusRequestTimeout || fe.ErrorCode != "SCRAPE_TIMEOUT" {
		t.Errorf("StatusCode/ErrorCode = %d/%q, want 408/SCRAPE_TIMEOUT", fe.StatusCode, fe.ErrorCode)
	}
	if fe.Details == nil || fe.Details.State != "processing_continues" {
		t.Fatalf("Details = %+v, want state processing_continues", fe.Details)
	}
	if fe.Details.RetryAfterSeconds == nil || *fe.Details.RetryAfterSeconds != 30 {
		t.Errorf("RetryAfterSeconds = %v, want 30", fe.Details.RetryAfterSeconds)
	}
}

func TestScrapeAutoResumeStopsAfterMaxAttempts(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusRequestTimeout)
		_, _ = w.Write([]byte(processingBody))
	}))
	defer server.Close()

	delays := captureResumeSleep(t)
	client := newResumeTestClient(t, server)

	_, err := client.Scrape(context.Background(), "https://example.com/big.pdf", nil)
	var fe *FirecrawlError
	if !errors.As(err, &fe) {
		t.Fatalf("expected *FirecrawlError, got %T: %v", err, err)
	}
	if got := calls.Load(); got != resumeMaxAttempts+1 {
		t.Errorf("requests = %d, want %d (first call + %d resumes)", got, resumeMaxAttempts+1, resumeMaxAttempts)
	}
	if len(*delays) != resumeMaxAttempts {
		t.Errorf("resumes = %d, want %d", len(*delays), resumeMaxAttempts)
	}
	for _, d := range *delays {
		if d != 30*time.Second {
			t.Errorf("sleep = %v, want 30s", d)
		}
	}
	if fe.Details == nil || fe.Details.State != "processing_continues" {
		t.Errorf("final error should still carry details, got %+v", fe.Details)
	}
}

func TestScrapeAutoResumeRespectsTotalWaitBudget(t *testing.T) {
	// 300s per resume: 4 resumes (1200s = 20 min) fit, the 5th would exceed.
	body := `{"success":false,"error":"still processing","code":"SCRAPE_TIMEOUT","details":{"state":"processing_continues","retryAfterSeconds":300}}`
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusRequestTimeout)
		_, _ = w.Write([]byte(body))
	}))
	defer server.Close()

	delays := captureResumeSleep(t)
	client := newResumeTestClient(t, server)

	_, err := client.Scrape(context.Background(), "https://example.com/big.pdf", nil)
	var fe *FirecrawlError
	if !errors.As(err, &fe) {
		t.Fatalf("expected *FirecrawlError, got %T: %v", err, err)
	}
	if len(*delays) != 4 {
		t.Errorf("resumes = %d, want 4 (20 min budget at 300s each)", len(*delays))
	}
	if got := calls.Load(); got != 5 {
		t.Errorf("requests = %d, want 5", got)
	}
	var total time.Duration
	for _, d := range *delays {
		total += d
	}
	if total > resumeMaxTotalWait {
		t.Errorf("total wait = %v, exceeds %v", total, resumeMaxTotalWait)
	}
}

func TestProcessingContinuesDelay(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	tests := []struct {
		name string
		err  *FirecrawlError
		want time.Duration
		ok   bool
	}{
		{
			name: "body seconds",
			err:  &FirecrawlError{StatusCode: 408, ErrorCode: "SCRAPE_TIMEOUT", Details: &ErrorDetails{State: "processing_continues", RetryAfterSeconds: f(42)}},
			want: 42 * time.Second, ok: true,
		},
		{
			name: "header fallback when body has no seconds",
			err:  &FirecrawlError{StatusCode: 408, ErrorCode: "SCRAPE_TIMEOUT", Details: &ErrorDetails{State: "processing_continues"}, RetryAfter: "45"},
			want: 45 * time.Second, ok: true,
		},
		{
			name: "body seconds win over header",
			err:  &FirecrawlError{StatusCode: 408, ErrorCode: "SCRAPE_TIMEOUT", Details: &ErrorDetails{State: "processing_continues", RetryAfterSeconds: f(20)}, RetryAfter: "45"},
			want: 20 * time.Second, ok: true,
		},
		{
			name: "default 60s when neither is numeric",
			err:  &FirecrawlError{StatusCode: 408, ErrorCode: "SCRAPE_TIMEOUT", Details: &ErrorDetails{State: "processing_continues"}, RetryAfter: "Tue, 29 Dec 2026 00:00:00 GMT"},
			want: 60 * time.Second, ok: true,
		},
		{
			name: "low clamp",
			err:  &FirecrawlError{StatusCode: 408, ErrorCode: "SCRAPE_TIMEOUT", Details: &ErrorDetails{State: "processing_continues", RetryAfterSeconds: f(0.5)}},
			want: 5 * time.Second, ok: true,
		},
		{
			name: "negative clamps low",
			err:  &FirecrawlError{StatusCode: 408, ErrorCode: "SCRAPE_TIMEOUT", Details: &ErrorDetails{State: "processing_continues", RetryAfterSeconds: f(-10)}},
			want: 5 * time.Second, ok: true,
		},
		{
			name: "high clamp",
			err:  &FirecrawlError{StatusCode: 408, ErrorCode: "SCRAPE_TIMEOUT", Details: &ErrorDetails{State: "processing_continues", RetryAfterSeconds: f(1e9)}},
			want: 10 * time.Minute, ok: true,
		},
		{
			name: "other state is not a resume",
			err:  &FirecrawlError{StatusCode: 408, ErrorCode: "SCRAPE_TIMEOUT", Details: &ErrorDetails{State: "failed"}},
			ok:   false,
		},
		{
			name: "other code is not a resume",
			err:  &FirecrawlError{StatusCode: 408, ErrorCode: "RATE_LIMITED", Details: &ErrorDetails{State: "processing_continues"}},
			ok:   false,
		},
		{
			name: "other status is not a resume",
			err:  &FirecrawlError{StatusCode: 500, ErrorCode: "SCRAPE_TIMEOUT", Details: &ErrorDetails{State: "processing_continues"}},
			ok:   false,
		},
		{
			name: "no details is not a resume",
			err:  &FirecrawlError{StatusCode: 408, ErrorCode: "SCRAPE_TIMEOUT"},
			ok:   false,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := processingContinuesDelay(tc.err)
			if ok != tc.ok {
				t.Fatalf("ok = %v, want %v", ok, tc.ok)
			}
			if ok && got != tc.want {
				t.Errorf("delay = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestScrapeAutoResumeIgnoresNonSignal408(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusRequestTimeout)
		_, _ = w.Write([]byte(`{"success":false,"error":"plain timeout","code":"SCRAPE_TIMEOUT"}`))
	}))
	defer server.Close()

	delays := captureResumeSleep(t)
	client := newResumeTestClient(t, server)

	_, err := client.Scrape(context.Background(), "https://example.com", nil)
	var fe *FirecrawlError
	if !errors.As(err, &fe) || fe.StatusCode != 408 || fe.ErrorCode != "SCRAPE_TIMEOUT" {
		t.Fatalf("expected 408 SCRAPE_TIMEOUT error, got %v", err)
	}
	if len(*delays) != 0 {
		t.Errorf("non-signal 408 must not resume, slept %v", *delays)
	}
	if got := calls.Load(); got != 1 {
		t.Errorf("requests = %d, want 1", got)
	}
}

func TestScrapeAutoResumeStopsOnContextCancelDuringSleep(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusRequestTimeout)
		_, _ = w.Write([]byte(processingBody))
	}))
	defer server.Close()

	ctx, cancel := context.WithCancel(context.Background())
	orig := resumeSleep
	t.Cleanup(func() { resumeSleep = orig })
	resumeSleep = func(ctx context.Context, d time.Duration) error {
		cancel()
		return orig(ctx, d)
	}

	client := newResumeTestClient(t, server)
	_, err := client.Scrape(ctx, "https://example.com/big.pdf", nil)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %T: %v", err, err)
	}
}

func TestScrapeOptionsAutoResumeNeverSerializes(t *testing.T) {
	payload, err := json.Marshal(ScrapeOptions{AutoResume: boolPtr(false), OnlyMainContent: boolPtr(true)})
	if err != nil {
		t.Fatalf("Marshal ScrapeOptions: %v", err)
	}
	var decoded map[string]interface{}
	if err := json.Unmarshal(payload, &decoded); err != nil {
		t.Fatalf("Unmarshal: %v", err)
	}
	if _, leaked := decoded["AutoResume"]; leaked {
		t.Errorf("AutoResume leaked into payload: %s", payload)
	}
	if _, leaked := decoded["autoResume"]; leaked {
		t.Errorf("autoResume leaked into payload: %s", payload)
	}
	if decoded["onlyMainContent"] != true {
		t.Errorf("onlyMainContent = %v, want true", decoded["onlyMainContent"])
	}
}

func boolPtr(b bool) *bool { return &b }
