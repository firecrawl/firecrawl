package firecrawl

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/firecrawl/firecrawl/apps/go-sdk/option"
)

func TestGetQueueStatus(t *testing.T) {
	stamp := "2026-10-13T12:34:56.000Z"
	limit := 8
	for _, tc := range []struct {
		name  string
		max   *int
		stamp *string
	}{
		{"with limits and timestamp", &limit, &stamp},
		{"nullable fields", nil, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodGet || r.URL.Path != "/v2/team/queue-status" {
					t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
				}
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(map[string]any{
					"success": true, "jobsInQueue": 9, "activeJobsInQueue": 2,
					"waitingJobsInQueue": 7, "maxConcurrency": tc.max, "mostRecentSuccess": tc.stamp,
				})
			}))
			defer server.Close()
			c, err := NewClient(option.WithAPIURL(server.URL))
			if err != nil {
				t.Fatal(err)
			}
			status, err := c.GetQueueStatus(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			if status.JobsInQueue != 9 || status.ActiveJobsInQueue != 2 || status.WaitingJobsInQueue != 7 {
				t.Fatalf("unexpected queue counts: %+v", status)
			}
			if tc.max == nil {
				if status.MaxConcurrency != nil || status.MostRecentSuccess != nil {
					t.Fatalf("expected null fields: %+v", status)
				}
			} else if status.MaxConcurrency == nil || *status.MaxConcurrency != limit || status.MostRecentSuccess == nil || *status.MostRecentSuccess != stamp {
				t.Fatalf("unexpected limits or timestamp: %+v", status)
			}
		})
	}
}

func TestGetQueueStatusReturnsErrors(t *testing.T) {
	for _, tc := range []struct {
		name string
		code int
		body string
	}{
		{"http error", http.StatusForbidden, `{"success":false,"error":"forbidden"}`},
		{"invalid JSON", http.StatusOK, `{`},
		{"unsuccessful response", http.StatusOK, `{"success":false,"error":"unavailable"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tc.code)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer server.Close()
			c, err := NewClient(option.WithAPIURL(server.URL), option.WithMaxRetries(0))
			if err != nil {
				t.Fatal(err)
			}
			status, err := c.GetQueueStatus(context.Background())
			if err == nil || status != nil {
				t.Fatalf("got status=%+v, err=%v", status, err)
			}
		})
	}
}
