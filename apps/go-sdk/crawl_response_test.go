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

func TestStartCrawlPreservesPromptOptions(t *testing.T) {
	t.Setenv("FIRECRAWL_API_KEY", "")
	for _, tc := range []struct {
		name     string
		opts     *CrawlOptions
		response string
	}{
		{
			name: "generated and effective limits differ",
			opts: &CrawlOptions{Prompt: String("Crawl up to 40 product pages"), Limit: Int(10)},
			response: `{
				"success":true,"id":"job","url":"https://example.com/v2/crawl/job",
				"promptGeneratedOptions":{"limit":40,"includePaths":["^/products/"]},
				"finalCrawlerOptions":{"limit":10,"includePaths":["^/products/"],"allowExternalLinks":false,"delay":0.5}
			}`,
		},
		{
			name:     "empty generated options",
			opts:     &CrawlOptions{Prompt: String("Crawl the site")},
			response: `{"success":true,"id":"job","promptGeneratedOptions":{},"finalCrawlerOptions":{"limit":100}}`,
		},
		{
			name:     "without a prompt",
			response: `{"success":true,"id":"job","url":"https://example.com/v2/crawl/job"}`,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodPost || r.URL.Path != "/v2/crawl" {
					t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
				}
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(tc.response))
			}))
			defer server.Close()

			client, err := NewClient(option.WithAPIURL(server.URL))
			if err != nil {
				t.Fatal(err)
			}
			result, err := client.StartCrawl(context.Background(), "https://example.com", tc.opts)
			if err != nil {
				t.Fatal(err)
			}

			if tc.opts == nil && (result.PromptGeneratedOptions != nil || result.FinalCrawlerOptions != nil) {
				t.Fatal("expected no crawl options without a prompt")
			}

			var want, got map[string]any
			if err := json.Unmarshal([]byte(tc.response), &want); err != nil {
				t.Fatal(err)
			}
			delete(want, "success")
			encoded, err := json.Marshal(result)
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(encoded, &got); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, want) {
				t.Errorf("StartCrawl returned %#v, want %#v", got, want)
			}
		})
	}
}
