package firecrawl

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/firecrawl/firecrawl/apps/go-sdk/option"
)

func TestScrapePreservesImageDetails(t *testing.T) {
	const firstURL = "https://example.com/hero.png"
	const secondURL = "https://example.com/logo.png"
	const thirdURL = "https://example.com/decoration.png"
	detailedFormat := map[string]interface{}{
		"type": "images", "detailed": true,
		"enrich": []interface{}{"dimensions", "classification", "file"},
		"dedupe": "visual",
	}
	cases := []struct {
		name      string
		opts      *ScrapeOptions
		formats   []interface{}
		data      string
		wantError bool
	}{
		{
			name:    "enriched details and nullable alt text",
			opts:    &ScrapeOptions{FormatOptions: []interface{}{detailedFormat}},
			formats: []interface{}{detailedFormat},
			data:    `{"images":["` + firstURL + `","` + secondURL + `","` + thirdURL + `"],"imageDetails":[{"url":"` + firstURL + `","alt":"Hero","width":640,"height":480,"classification":"photography","fileUrl":"https://cdn.example.com/hero.png"},{"url":"` + secondURL + `","alt":null,"classification":"logo"},{"url":"` + thirdURL + `","alt":""}]}`,
		},
		{
			name:    "plain images unchanged",
			opts:    &ScrapeOptions{Formats: []string{"images"}},
			formats: []interface{}{"images"},
			data:    `{"images":["` + firstURL + `"]}`,
		},
		{
			name:      "detailed image with invalid width",
			opts:      &ScrapeOptions{FormatOptions: []interface{}{detailedFormat}},
			formats:   []interface{}{detailedFormat},
			data:      `{"images":["` + firstURL + `"],"imageDetails":[{"url":"` + firstURL + `","alt":null,"width":"not a number"}]}`,
			wantError: true,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			type requestResult struct {
				method, path        string
				formats             []interface{}
				decodeErr, writeErr error
			}
			captured := make(chan requestResult, 1)
			response := fmt.Sprintf(`{"success":true,"data":%s}`, tc.data)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var body struct {
					Formats []interface{} `json:"formats"`
				}
				decodeErr := json.NewDecoder(r.Body).Decode(&body)
				w.Header().Set("Content-Type", "application/json")
				_, writeErr := fmt.Fprint(w, response)
				// Keep the first request even if the client already consumed the response.
				// A duplicate request must not block the handler on a full channel.
				select {
				case captured <- requestResult{method: r.Method, path: r.URL.Path, formats: body.Formats, decodeErr: decodeErr, writeErr: writeErr}:
				default:
				}
			}))
			defer server.Close()
			client, err := NewClient(option.WithAPIKey("test"), option.WithAPIURL(server.URL), option.WithMaxRetries(0))
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			doc, err := client.Scrape(ctx, "https://example.com", tc.opts)
			select {
			case req := <-captured:
				if req.method != http.MethodPost || req.path != "/v2/scrape" {
					t.Fatalf("unexpected request: %s %s", req.method, req.path)
				}
				if req.decodeErr != nil || !reflect.DeepEqual(req.formats, tc.formats) {
					t.Fatalf("formats = %#v, want %#v (decode error: %v)", req.formats, tc.formats, req.decodeErr)
				}
				if req.writeErr != nil {
					t.Fatalf("writing fixture response: %v", req.writeErr)
				}
			case <-ctx.Done():
				t.Fatalf("no captured scrape request (scrape error: %v): %v", err, ctx.Err())
			}
			if tc.wantError {
				var decodeErr *FirecrawlError
				if doc != nil || !errors.As(err, &decodeErr) || decodeErr.StatusCode != 0 || !strings.Contains(decodeErr.Message, "failed to decode data:") || !strings.Contains(decodeErr.Message, "imageDetails.width") {
					t.Fatalf("expected malformed image width to return a decode error, got document=%+v error=%v", doc, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			encoded, err := json.Marshal(doc)
			if err != nil {
				t.Fatal(err)
			}
			var got, want map[string]interface{}
			if err := json.Unmarshal(encoded, &got); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal([]byte(tc.data), &want); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, want) {
				t.Errorf("document = %s, want %s", encoded, tc.data)
			}
		})
	}
}
