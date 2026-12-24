package firecrawl

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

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
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodPost || r.URL.Path != "/v2/scrape" {
					t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				var body struct {
					Formats []interface{} `json:"formats"`
				}
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil || !reflect.DeepEqual(body.Formats, tc.formats) {
					t.Errorf("formats = %#v, want %#v (decode error: %v)", body.Formats, tc.formats, err)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				w.Header().Set("Content-Type", "application/json")
				fmt.Fprintf(w, `{"success":true,"data":%s}`, tc.data)
			}))
			defer server.Close()
			client, err := NewClient(option.WithAPIKey("test"), option.WithAPIURL(server.URL))
			if err != nil {
				t.Fatal(err)
			}
			doc, err := client.Scrape(context.Background(), "https://example.com", tc.opts)
			if tc.wantError {
				if err == nil {
					t.Fatal("expected malformed image detail to return an error")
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
