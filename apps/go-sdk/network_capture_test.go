package firecrawl

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"github.com/firecrawl/firecrawl/apps/go-sdk/option"
)

func TestScrapeNetworkCapture(t *testing.T) {
	cases := []struct {
		name     string
		capture  bool
		response string
		want     string
	}{
		{"matches", true, `{"success":true,"data":{"markdown":"# Products","network":[{"url":"https://api.example.com/v1/products?page=1","status":200,"contentType":"application/json; charset=utf-8","body":"{\"items\":[]}","encoding":"utf8"},{"url":"https://api.example.com/v1/products?page=2","status":404,"body":"AAEC/w==","encoding":"base64"},{"url":"https://api.example.com/v1/products?page=3","status":204,"body":"","encoding":"utf8"}]}}`, `[{"url":"https://api.example.com/v1/products?page=1","status":200,"contentType":"application/json; charset=utf-8","body":"{\"items\":[]}","encoding":"utf8"},{"url":"https://api.example.com/v1/products?page=2","status":404,"body":"AAEC/w==","encoding":"base64"},{"url":"https://api.example.com/v1/products?page=3","status":204,"body":"","encoding":"utf8"}]`},
		{"no matches", true, `{"success":true,"data":{"markdown":"# Products","network":[]}}`, ""},
		{"not requested", false, `{"success":true,"data":{"markdown":"# Products"}}`, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodPost || r.URL.Path != "/v2/scrape" {
					t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
				}
				var body struct {
					Formats []interface{} `json:"formats"`
				}
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Errorf("decode request: %v", err)
				}
				wantFormats := []interface{}{"markdown"}
				if tc.capture {
					wantFormats = append(wantFormats, map[string]interface{}{"type": "network", "urls": []interface{}{"https://api.example.com/v1/products*"}})
				}
				if !reflect.DeepEqual(body.Formats, wantFormats) {
					t.Errorf("formats = %#v, want %#v", body.Formats, wantFormats)
				}
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(tc.response))
			}))
			defer server.Close()
			client, err := NewClient(option.WithAPIKey("fc-test"), option.WithAPIURL(server.URL))
			if err != nil {
				t.Fatal(err)
			}
			opts := &ScrapeOptions{Formats: []string{"markdown"}}
			if tc.capture {
				opts.FormatOptions = []interface{}{"markdown", map[string]interface{}{"type": "network", "urls": []string{"https://api.example.com/v1/products*"}}}
			}
			doc, err := client.Scrape(context.Background(), "https://example.com/products", opts)
			if err != nil {
				t.Fatal(err)
			}
			if doc.Markdown != "# Products" {
				t.Errorf("markdown = %q", doc.Markdown)
			}
			if tc.capture && doc.Network == nil {
				t.Error("requested network result is nil")
			}
			if !tc.capture && doc.Network != nil {
				t.Error("unrequested network result is not nil")
			}
			encoded, err := json.Marshal(doc)
			if err != nil {
				t.Fatal(err)
			}
			var actual map[string]json.RawMessage
			if err = json.Unmarshal(encoded, &actual); err != nil {
				t.Fatal(err)
			}
			if tc.want == "" {
				if len(doc.Network) != 0 {
					t.Errorf("expected zero network entries, got %d", len(doc.Network))
				}
				if _, present := actual["network"]; present {
					t.Errorf("unexpected network field: %s", actual["network"])
				}
				return
			}
			var got, want interface{}
			if err = json.Unmarshal(actual["network"], &got); err != nil {
				t.Fatalf("network response field lost or invalid: %v", err)
			}
			if err = json.Unmarshal([]byte(tc.want), &want); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, want) {
				t.Errorf("network = %#v, want %#v", got, want)
			}
		})
	}
}
